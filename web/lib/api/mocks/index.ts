// Mock backend. Sessions, command logs, challenges and injection attempts come from sessions.json,
// produced by the real Termer engine (scripts/fixtures/export.mjs); roles, calibration and settings are
// written here. State lives in memory, so an override or an approval sticks until the page reloads.
import data from "./sessions.json";
import { ROLES } from "@/lib/roles";
import type { Calibration, Challenge, CommandEvent, InjectionAttempt, Override, Role, Session, Settings } from "@/lib/api/types";

type Fixture = typeof data;

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

const roles: Role[] = [
  { id: "role_backend", roleType: "backend", title: "Senior backend engineer, payments", seniority: "senior", stack: "Go, Postgres, nginx, Kubernetes", faultClasses: ["networking", "process", "file_config"], difficulty: 3, weights: ROLES.backend.weights, status: "open", createdAt: "2026-11-18T10:12:00Z" },
  { id: "role_sre", roleType: "sre", title: "Site reliability engineer", seniority: "mid", stack: "Linux, Terraform, nginx, Prometheus", faultClasses: ["networking", "process"], difficulty: 2, weights: ROLES.sre.weights, status: "open", createdAt: "2026-11-20T14:40:00Z" },
  { id: "role_fullstack", roleType: "fullstack", title: "Full-stack engineer, growth", seniority: "mid", stack: "TypeScript, Node, React, Postgres", faultClasses: ["networking", "file_config"], difficulty: 2, weights: ROLES.fullstack.weights, status: "open", createdAt: "2026-11-21T09:05:00Z" },
  { id: "role_frontend", roleType: "frontend", title: "Frontend engineer, design systems", seniority: "senior", stack: "TypeScript, React, Vite", faultClasses: ["file_config"], difficulty: 2, weights: ROLES.frontend.weights, status: "paused", createdAt: "2026-11-27T16:30:00Z" },
];

const builtin = (data as Fixture).challenges.map((c, i): Challenge => {
  const plays = (data as Fixture).sessions.filter((s) => s.challengeId === c.id);
  const passed = plays.filter((s) => s.verifier.passed).length;
  return {
    id: c.id, roleId: null, title: c.title, faultClass: c.faultClass as Challenge["faultClass"], difficulty: c.difficulty, source: "builtin", status: "live",
    brief: c.brief, predicates: c.predicates, validation: { passAtK: 1, k: 5, deterministic: true, reasons: [] },
    plays: plays.length * 9 + i * 4, passRate: plays.length ? Math.round(((passed + plays.length * 5) / (plays.length * 9 + i * 4 || 1)) * 100) / 100 : null,
    learnedRating: 1000 + (c.difficulty - 2) * 150 + [12, -38, 41, -9, 22][i % 5]!,
    rootCause: c.rootCause, referenceFix: c.referenceFix, hintLadder: c.hintLadder, createdAt: "2026-11-15T08:00:00Z",
  };
});

const generated: Challenge[] = [
  {
    id: "ch_gen_dns-cutover", roleId: "role_backend", title: "Healthy pods, failing checkout", faultClass: "networking", difficulty: 3, source: "generated", status: "validated",
    brief: "Checkout has returned 503 since this morning's DNS cutover. The app process is up and its logs are quiet. Make http://shop.internal/checkout answer 200 again.",
    predicates: ["HTTP 200 from http://shop.internal/checkout", "HTTP 200 from http://shop.internal/health containing \"ok\""],
    validation: { passAtK: 1, k: 5, deterministic: true, reasons: [] }, plays: 0, passRate: null, learnedRating: 1150,
    rootCause: "The cutover changed the payments gateway's internal name; checkout's GATEWAY_ADDR still points at the old host, so every checkout call fails with connection refused.",
    referenceFix: ["set checkout.gateway 127.0.0.1:7443", "run checkout"],
    hintLadder: ["Checkout's logs only show the failure when you call /checkout. Where does checkout send payments?", "GATEWAY_ADDR still names the pre-cutover address; the gateway now listens on 7443."],
    createdAt: "2026-12-03T03:00:00Z",
  },
  {
    id: "ch_gen_stale-lock", roleId: "role_sre", title: "A cron job that never lets go", faultClass: "process", difficulty: 2, source: "generated", status: "validated",
    brief: "The nightly export didn't run and the worker refuses to start. The on-call note says nothing changed. Get the worker running and the export queued.",
    predicates: ["HTTP 200 from http://localhost:9100/health containing \"ready\""],
    validation: { passAtK: 1, k: 5, deterministic: true, reasons: [] }, plays: 0, passRate: null, learnedRating: 1000,
    rootCause: "A crashed export run left /var/run/export.lock behind; the worker checks for it at startup and exits.",
    referenceFix: ["write /var/run/export.lock", "run worker"],
    hintLadder: ["The worker's logs name a file it checks before starting.", "The lock file is left over from last night's crashed run; the worker can't start while it exists."],
    createdAt: "2026-12-04T03:00:00Z",
  },
  {
    id: "ch_gen_env-shadow", roleId: "role_fullstack", title: "The setting that won't take", faultClass: "file_config", difficulty: 2, source: "generated", status: "rejected",
    brief: "Marketing changed the API base URL in the app's config, but the site still calls the old one after a restart.",
    predicates: ["HTTP 200 from http://shop.internal/api/ping"],
    validation: { passAtK: 0.6, k: 5, deterministic: false, reasons: ["unsolvable: the reference fix passed 3/5 times", "flaky: replaying the same fix gave different states"] },
    plays: 0, passRate: null, learnedRating: 1000, createdAt: "2026-12-04T03:00:00Z",
  },
];

const calibration: Calibration = {
  targets: { overall: 0.7, primary: 0.8, overrideRate: 0.15 },
  activeVersion: "judge-1.1.0",
  versions: [
    { version: "judge-1.0.0", status: "retired", promotedAt: "2026-11-10T09:00:00Z",
      kappa: { overall: 0.68, primary: 0.71, perDimension: { exploration: 0.74, decomposition: 0.69, self_verification: 0.77, delegation_quality: 0.58, recovery: 0.55, root_cause_quality: 0.71 } },
      goldenKappaAtPromotion: 0.7, goldenKappaNow: 0.69, labeledSessions: 31 },
    { version: "judge-1.1.0", status: "active", promotedAt: "2026-11-29T11:20:00Z",
      kappa: { overall: 0.76, primary: 0.79, perDimension: { exploration: 0.81, decomposition: 0.74, self_verification: 0.83, delegation_quality: 0.66, recovery: 0.62, root_cause_quality: 0.79 } },
      goldenKappaAtPromotion: 0.78, goldenKappaNow: 0.71, labeledSessions: 58 },
    { version: "judge-1.2.0", status: "candidate", promotedAt: null,
      kappa: { overall: 0.79, primary: 0.8, perDimension: { exploration: 0.82, decomposition: 0.75, self_verification: 0.84, delegation_quality: 0.71, recovery: 0.7, root_cause_quality: 0.8 } },
      goldenKappaAtPromotion: null, goldenKappaNow: 0.79, labeledSessions: 58 },
  ],
  kappaHistory: [
    { week: "2026-10-19", overall: 0.61, primary: 0.64 }, { week: "2026-10-26", overall: 0.64, primary: 0.66 },
    { week: "2026-11-02", overall: 0.66, primary: 0.69 }, { week: "2026-11-09", overall: 0.68, primary: 0.71 },
    { week: "2026-11-16", overall: 0.71, primary: 0.74 }, { week: "2026-11-23", overall: 0.73, primary: 0.76 },
    { week: "2026-11-30", overall: 0.77, primary: 0.8 }, { week: "2026-12-07", overall: 0.76, primary: 0.79 },
  ],
  overrideRate: [
    { week: "2026-10-19", rate: 0.29, reviewed: 14, judgeVersion: "judge-0.9.2" }, { week: "2026-10-26", rate: 0.25, reviewed: 16, judgeVersion: "judge-0.9.2" },
    { week: "2026-11-02", rate: 0.22, reviewed: 18, judgeVersion: "judge-0.9.2" }, { week: "2026-11-09", rate: 0.19, reviewed: 21, judgeVersion: "judge-1.0.0" },
    { week: "2026-11-16", rate: 0.17, reviewed: 19, judgeVersion: "judge-1.0.0" }, { week: "2026-11-23", rate: 0.16, reviewed: 24, judgeVersion: "judge-1.0.0" },
    { week: "2026-11-30", rate: 0.11, reviewed: 26, judgeVersion: "judge-1.1.0" }, { week: "2026-12-07", rate: 0.12, reviewed: 23, judgeVersion: "judge-1.1.0" },
  ],
  interRater: { kappa: 0.81, raters: 2, sessions: 30 },
  slices: [
    { group: "fault_class", slice: "networking", sessions: 41, passRate: 0.63, meanOverall: 3.41, kappa: 0.79 },
    { group: "fault_class", slice: "process", sessions: 27, passRate: 0.7, meanOverall: 3.55, kappa: 0.77 },
    { group: "fault_class", slice: "file_config", sessions: 33, passRate: 0.52, meanOverall: 3.18, kappa: 0.71 },
    { group: "difficulty", slice: "Difficulty 2", sessions: 58, passRate: 0.69, meanOverall: 3.49, kappa: 0.78 },
    { group: "difficulty", slice: "Difficulty 3", sessions: 43, passRate: 0.51, meanOverall: 3.22, kappa: 0.73 },
    { group: "assistance", slice: "Solo", sessions: 62, passRate: 0.6, meanOverall: 3.37, kappa: 0.78 },
    { group: "assistance", slice: "ask-assisted", sessions: 39, passRate: 0.62, meanOverall: 3.33, kappa: 0.72 },
  ],
};

const settings: Settings = {
  retentionDays: 90,
  llm: { provider: "Anthropic", ask: "claude-haiku-5-5", judge: "claude-opus-5-5", generate: "claude-sonnet-5-5" },
  sessionBudgetUsd: 0.5,
  webhookUrl: "",
  atsExport: "csv",
};

// The mutable store.
const db = {
  sessions: clone((data as Fixture).sessions) as Session[],
  logs: clone((data as Fixture).logs) as Record<string, CommandEvent[]>,
  roles: clone(roles),
  challenges: [...builtin, ...generated],
  injections: clone((data as Fixture).injections) as InjectionAttempt[],
  calibration: clone(calibration),
  settings: clone(settings),
};

export const heroLog = (data as Fixture).heroLog as CommandEvent[];

export class MockError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const notFound = (what: string) => { throw new MockError(404, `${what} not found`); };

// The mock router: the same paths and verbs the real backend will serve.
export async function mockRequest(path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  const method = (init.method || "GET").toUpperCase();
  const [pathname] = path.split("?");
  const parts = (pathname ?? "").split("/").filter(Boolean);
  await new Promise((r) => setTimeout(r, 120)); // keeps loading states honest in development

  const [res, id, sub] = parts;
  if (res === "sessions") {
    if (!id) return db.sessions;
    const s = db.sessions.find((x) => x.id === id) ?? notFound("session");
    if (sub === "events") return db.logs[id] ?? [];
    if (sub === "override" && method === "POST") {
      const o = init.body as Override;
      s!.humanReview = { required: false, override: o };
      return s;
    }
    if (sub === "flag" && method === "POST") { s!.humanReview.required = true; return s; }
    return s;
  }
  if (res === "roles") {
    if (!id && method === "POST") {
      const r = init.body as Role;
      db.roles.unshift(r);
      return r;
    }
    if (!id) return db.roles;
    return db.roles.find((x) => x.id === id) ?? notFound("role");
  }
  if (res === "challenges") {
    if (!id) return db.challenges;
    const c = db.challenges.find((x) => x.id === id) ?? notFound("challenge");
    if (sub === "status" && method === "POST") { c!.status = (init.body as { status: Challenge["status"] }).status; }
    return c;
  }
  if (res === "calibration") return db.calibration;
  if (res === "injections") {
    if (id && sub === "review" && method === "POST") {
      const i = db.injections.find((x) => x.id === id) ?? notFound("injection attempt");
      i!.reviewed = true;
      return i;
    }
    return db.injections;
  }
  if (res === "settings") {
    if (method === "PUT") db.settings = { ...db.settings, ...(init.body as Partial<Settings>) };
    return db.settings;
  }
  throw new MockError(404, `no mock for ${method} ${path}`);
}
