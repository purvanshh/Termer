// Arena settings: termer.config.js `arena` section merged over these defaults, plus env overrides.

import { DEFAULT_WEIGHTS } from "./rubric.js";

export const ARENA_DEFAULTS = {
  enabled: true,
  defaultRole: "backend",
  roles: [
    { id: "backend", name: "Backend / SRE engineer", stack: "nginx, linux services, config files", seniority: "mid",
      faultClasses: ["networking", "process", "file_config"], difficulty: 2, weights: DEFAULT_WEIGHTS },
  ],
  practice: true,
  byok: true, // candidates may bring their own Anthropic key when the deployment has none (src/arena/byok.js)
  timeLimitMinutes: 45,
  askCalls: 20,
  askTokens: 20000,
  sessionBudgetUsd: 0.5,
  judgeReserveUsd: 0.2,
  hintAfterFailedSubmits: 3,
  retentionDays: 90,
  sessionsPerHourPerIp: 6,
  powDigits: 2,
  shadowPercent: 10,
  autoPromoteChallenges: false,
  autoPromoteJudge: false,
  improverBudgetUsd: 2,
  minLabelsForProposal: 8,
  kappaTarget: 0.7,
  primaryKappaTarget: 0.8,
  consent: [
    "This challenge runs in a SIMULATED terminal: a consistent, deterministic model of a few",
    "services, not a real machine. Every command, output and ask exchange is recorded, and a",
    "human reviews it. Don't paste real credentials or personal data. Recordings are kept for",
    "{retention} days, are seen only by the hiring team for this role, and you can ask for a copy.",
  ],
};

const num = (v, d) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
const bool = (v, d) => (v === undefined || v === "" ? d : v === "1" || v === "true");

export function arenaSettings(config, env = {}) {
  const a = { ...ARENA_DEFAULTS, ...(config?.arena || {}) };
  a.sessionBudgetUsd = num(env.SESSION_BUDGET_USD, a.sessionBudgetUsd);
  a.powDigits = num(env.ARENA_POW_DIGITS, a.powDigits);
  a.sessionsPerHourPerIp = num(env.ARENA_SESSIONS_PER_HOUR, a.sessionsPerHourPerIp);
  a.retentionDays = num(env.RETENTION_DAYS, a.retentionDays);
  a.shadowPercent = num(env.SHADOW_PERCENT, a.shadowPercent);
  a.autoPromoteChallenges = bool(env.AUTO_PROMOTE_CHALLENGES, a.autoPromoteChallenges);
  a.autoPromoteJudge = bool(env.AUTO_PROMOTE_JUDGE, a.autoPromoteJudge);
  a.improverBudgetUsd = num(env.IMPROVER_BUDGET_USD, a.improverBudgetUsd);
  a.timeLimitMinutes = num(env.ARENA_TIME_LIMIT_MINUTES, a.timeLimitMinutes);
  a.byok = bool(env.BYOK, a.byok);
  return a;
}

export function sessionLimits(a) {
  return {
    askCalls: a.askCalls,
    askTokens: a.askTokens,
    askBudgetUsd: Math.max(0, a.sessionBudgetUsd - a.judgeReserveUsd),
    hintAfterFailedSubmits: a.hintAfterFailedSubmits,
  };
}
