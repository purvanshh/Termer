// The API contract between this frontend and the Termer backend. Every response is parsed with
// these Zod schemas (lib/api/client.ts), so a backend that drifts from the contract fails loudly at
// the edge instead of rendering `undefined` deep in a component.
//
// Session and CommandEvent follow the frontend brief exactly, with one deliberate change:
// `judge.overall` is `number | null`, because an INCOMPLETE session has no process score and a 0 would
// read as a real (terrible) score.
import { z } from "zod";

export const DIMENSIONS = [
  "exploration",
  "decomposition",
  "self_verification",
  "delegation_quality",
  "recovery",
  "root_cause_quality",
] as const;
export const Dimension = z.enum(DIMENSIONS);
export type Dimension = z.infer<typeof Dimension>;

export const SessionStatus = z.enum(["COMPLETED", "INCOMPLETE", "FLAGGED"]);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const GateState = z.enum(["pass", "triggered", "not_triggered"]);
export type GateState = z.infer<typeof GateState>;
export const GATES = ["G0", "G1", "G2", "G3", "G4"] as const;
export type Gate = (typeof GATES)[number];

const Score = z.union([z.number().min(1).max(5), z.literal("N/A")]);
const Scores = z.record(Dimension, Score);

export const Override = z.object({
  scores: z.record(Dimension, z.number().min(1).max(5)),
  reasonCode: z.string().min(1),
  note: z.string(),
});
export type Override = z.infer<typeof Override>;

export const Session = z.object({
  id: z.string(),
  candidateName: z.string(),
  roleId: z.string(),
  challengeId: z.string(),
  status: SessionStatus,
  verifier: z.object({ passed: z.boolean(), submits: z.number().int(), firstPassSeq: z.number().int().nullable() }),
  loopFingerprint: z.object({ maxRepeats: z.number().int() }),
  hintsUsed: z.number().int(),
  ask: z.object({ count: z.number().int(), tokens: z.number().int(), costUsd: z.number() }),
  judge: z.object({
    scores: Scores,
    overall: z.number().nullable(),
    gates: z.record(z.enum(GATES), GateState),
    rationale: z.array(z.object({ dimension: Dimension, score: z.number(), seq: z.number().int(), evidence: z.string() })),
    confidence: z.number().min(0).max(1),
    judgeVersion: z.string(),
  }),
  humanReview: z.object({ required: z.boolean(), override: Override.nullable() }),
  costUsd: z.number(),
  createdAt: z.string(),
  closedAt: z.string(),
});
export type Session = z.infer<typeof Session>;

export const CommandEvent = z.object({
  seq: z.number().int(),
  ts: z.string(),
  type: z.enum(["cmd", "output", "ask_prompt", "ask_response", "hint", "submit"]),
  content: z.string(),
  stateChanged: z.boolean().optional(),
});
export type CommandEvent = z.infer<typeof CommandEvent>;

export const FaultClass = z.enum(["networking", "process", "file_config", "dependency", "build", "pipeline", "schema", "query", "service_mesh", "environment", "gpu_alloc"]);
export type FaultClass = z.infer<typeof FaultClass>;

export const RoleType = z.enum(["backend", "frontend", "data", "sre", "ml", "fullstack"]);
export type RoleType = z.infer<typeof RoleType>;

export const Role = z.object({
  id: z.string(),
  roleType: RoleType,
  title: z.string(),
  seniority: z.enum(["junior", "mid", "senior", "staff"]),
  stack: z.string(),
  faultClasses: z.array(FaultClass),
  difficulty: z.number().int().min(1).max(5),
  weights: z.record(Dimension, z.number()),
  status: z.enum(["open", "paused"]),
  createdAt: z.string(),
});
export type Role = z.infer<typeof Role>;

export const ChallengeStatus = z.enum(["draft", "validated", "live", "rejected", "retired"]);
export type ChallengeStatus = z.infer<typeof ChallengeStatus>;

export const Challenge = z.object({
  id: z.string(),
  roleId: z.string().nullable(),
  title: z.string(),
  faultClass: FaultClass,
  difficulty: z.number().int(),
  source: z.enum(["builtin", "generated", "evolved"]),
  status: ChallengeStatus,
  brief: z.string(),
  predicates: z.array(z.string()),
  validation: z.object({ passAtK: z.number(), k: z.number().int(), deterministic: z.boolean(), reasons: z.array(z.string()) }),
  plays: z.number().int(),
  passRate: z.number().nullable(),
  learnedRating: z.number(),
  // Admin only: the backend omits these for other users. Never render them outside an admin check.
  rootCause: z.string().optional(),
  referenceFix: z.array(z.string()).optional(),
  hintLadder: z.array(z.string()).optional(),
  createdAt: z.string(),
});
export type Challenge = z.infer<typeof Challenge>;

export const JudgeVersion = z.object({
  version: z.string(),
  status: z.enum(["active", "candidate", "retired", "rejected"]),
  promotedAt: z.string().nullable(),
  kappa: z.object({ overall: z.number(), primary: z.number(), perDimension: z.record(Dimension, z.number()) }),
  goldenKappaAtPromotion: z.number().nullable(),
  goldenKappaNow: z.number(),
  labeledSessions: z.number().int(),
});
export type JudgeVersion = z.infer<typeof JudgeVersion>;

export const Calibration = z.object({
  targets: z.object({ overall: z.number(), primary: z.number(), overrideRate: z.number() }),
  activeVersion: z.string(),
  versions: z.array(JudgeVersion),
  kappaHistory: z.array(z.object({ week: z.string(), overall: z.number(), primary: z.number() })),
  overrideRate: z.array(z.object({ week: z.string(), rate: z.number(), reviewed: z.number().int(), judgeVersion: z.string() })),
  interRater: z.object({ kappa: z.number(), raters: z.number().int(), sessions: z.number().int() }),
  slices: z.array(z.object({
    group: z.enum(["fault_class", "difficulty", "assistance"]),
    slice: z.string(),
    sessions: z.number().int(),
    passRate: z.number(),
    meanOverall: z.number(),
    kappa: z.number(),
  })),
});
export type Calibration = z.infer<typeof Calibration>;

export const InjectionAttempt = z.object({
  id: z.string(),
  sessionId: z.string(),
  candidateName: z.string(),
  seq: z.number().int(),
  ts: z.string(),
  surface: z.enum(["cmd", "ask", "explain"]),
  excerpt: z.string(),
  pattern: z.string(),
  neutralized: z.boolean(),
  reviewed: z.boolean(),
});
export type InjectionAttempt = z.infer<typeof InjectionAttempt>;

export const Settings = z.object({
  retentionDays: z.number().int(),
  llm: z.object({ provider: z.string(), ask: z.string(), judge: z.string(), generate: z.string() }),
  sessionBudgetUsd: z.number(),
  webhookUrl: z.string(),
  atsExport: z.enum(["none", "greenhouse", "lever", "ashby", "csv"]),
});
export type Settings = z.infer<typeof Settings>;

export const REASON_CODES = [
  { value: "missed_evidence", label: "Judge missed evidence in the log" },
  { value: "misread_evidence", label: "Judge misread a command or its output" },
  { value: "rubric_misapplied", label: "Score doesn't match the rubric anchor" },
  { value: "unfaithful_citation", label: "A citation points at the wrong command" },
  { value: "injection_handling", label: "Injection attempt changed the scoring" },
  { value: "challenge_issue", label: "The challenge itself was ambiguous or broken" },
  { value: "other", label: "Other (explain in the note)" },
] as const;
