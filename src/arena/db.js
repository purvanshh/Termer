// D1 access. Small, explicit helpers: SQL stays readable and every JSON column is parsed in one place.

import { TEMPLATES } from "./challenges.js";
import { SEED_VERSION, rubricHash, DEFAULT_WEIGHTS } from "./rubric.js";
import { initialChallengeRating } from "./elo.js";
import { uuid } from "./util.js";

const now = () => new Date().toISOString();
const J = (v) => (v === undefined ? null : JSON.stringify(v));
export const parse = (v, fallback = null) => {
  if (v === null || v === undefined || v === "") return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
};

const JSON_COLS = ["fault_classes", "weights", "spec", "validation", "health", "skill", "flags", "review_reasons", "scores", "raw_scores",
  "gates", "caps", "rationale", "review", "features", "clauses", "kappa", "comparison", "actions", "metrics", "before", "after", "meta", "intake", "front"];
export function row(r) {
  if (!r) return r;
  const out = { ...r };
  for (const k of JSON_COLS) if (k in out && typeof out[k] === "string") out[k] = parse(out[k], out[k]);
  return out;
}
export const rows = (res) => (res?.results || []).map(row);

let seeded = false;
// Idempotent bootstrap: built-in challenge templates, the configured roles, the seed judge version.
export async function ensureSeeded(env, arena) {
  if (seeded || !env.DB) return;
  const t = now();
  const stmts = [];
  for (const tpl of TEMPLATES) {
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO challenges (id, source, template_id, fault_class, difficulty, title, status, rating, created_at, updated_at)
      VALUES (?, 'builtin', ?, ?, ?, ?, 'live', ?, ?, ?)`).bind(`builtin:${tpl.id}`, tpl.id, tpl.fault_class, tpl.difficulty, tpl.title, initialChallengeRating(tpl.difficulty), t, t));
  }
  for (const r of arena?.roles || []) {
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO roles (id, name, stack, seniority, fault_classes, difficulty, weights, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(r.id, r.name, r.stack || "", r.seniority || "", J(r.faultClasses || []), r.difficulty || 2, J(r.weights || DEFAULT_WEIGHTS), t));
  }
  const hash = await rubricHash(SEED_VERSION);
  stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO judge_versions (id, parent_id, status, clauses, addendum, weights, rubric_hash, created_by, created_at, promoted_at)
    SELECT ?, NULL, 'active', ?, '', ?, ?, 'seed', ?, ? WHERE NOT EXISTS (SELECT 1 FROM judge_versions WHERE status = 'active')`)
    .bind(SEED_VERSION.id, J(SEED_VERSION.clauses), J(DEFAULT_WEIGHTS), hash, t, t));
  await env.DB.batch(stmts);
  seeded = true;
}

export function versionFromRow(r) {
  if (!r) return { ...SEED_VERSION };
  return { id: r.id, parent_id: r.parent_id, status: r.status, clauses: r.clauses, addendum: r.addendum || "", weights: r.weights || DEFAULT_WEIGHTS,
    rubric_hash: r.rubric_hash, kappa: r.kappa, comparison: r.comparison, rationale: r.rationale, created_by: r.created_by, created_at: r.created_at, promoted_at: r.promoted_at };
}

export async function activeJudgeVersion(env) {
  if (!env.DB) return { ...SEED_VERSION };
  return versionFromRow(row(await env.DB.prepare(`SELECT * FROM judge_versions WHERE status = 'active' ORDER BY promoted_at DESC LIMIT 1`).first()));
}

export async function judgeVersions(env, statuses) {
  const q = statuses ? `SELECT * FROM judge_versions WHERE status IN (${statuses.map(() => "?").join(",")}) ORDER BY created_at DESC` : `SELECT * FROM judge_versions ORDER BY created_at DESC`;
  return rows(await env.DB.prepare(q).bind(...(statuses || [])).all()).map(versionFromRow);
}

export async function liveChallenges(env) {
  return rows(await env.DB.prepare(`SELECT id, source, template_id, fault_class, difficulty, title, rating, plays, passes FROM challenges WHERE status = 'live'`).all());
}

export async function getChallenge(env, id) {
  return row(await env.DB.prepare(`SELECT * FROM challenges WHERE id = ?`).bind(id).first());
}

export async function insertChallenge(env, c) {
  const t = now();
  const id = c.id || `gen:${uuid().slice(0, 8)}`;
  await env.DB.prepare(`INSERT INTO challenges (id, source, template_id, parent_id, fault_class, difficulty, title, spec, status, validation, rating, reason, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, c.source, c.template_id || null, c.parent_id || null, c.spec.fault_class, c.spec.difficulty, c.spec.title, J(c.spec), c.status, J(c.validation),
      initialChallengeRating(c.spec.difficulty), c.reason || null, t, t).run();
  return id;
}

export async function setChallengeStatus(env, id, status, reason) {
  await env.DB.prepare(`UPDATE challenges SET status = ?, reason = COALESCE(?, reason), updated_at = ? WHERE id = ?`).bind(status, reason || null, now(), id).run();
}

export async function getRole(env, id) {
  return row(await env.DB.prepare(`SELECT * FROM roles WHERE id = ?`).bind(id).first());
}

export async function getCandidate(env, id) {
  return row(await env.DB.prepare(`SELECT * FROM candidates WHERE id = ?`).bind(id).first());
}

export async function upsertCandidate(env, { id, email, name }) {
  await env.DB.prepare(`INSERT INTO candidates (id, email, name, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = COALESCE(excluded.name, candidates.name)`).bind(id, email || null, name || null, now()).run();
}

export async function insertEvents(env, sessionId, events) {
  if (!events.length) return;
  const stmts = events.map((e) => env.DB.prepare(`INSERT OR IGNORE INTO command_events (session_id, seq, ts, type, content, output, state_changed, loop_hash, meta)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(sessionId, e.seq, e.ts, e.type, e.content, e.output ?? "", e.state_changed ? 1 : 0, e.loop_hash, J(e.meta || {})));
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
}

export async function sessionEvents(env, sessionId) {
  return rows(await env.DB.prepare(`SELECT * FROM command_events WHERE session_id = ? ORDER BY seq`).bind(sessionId).all())
    .map((e) => ({ ...e, state_changed: !!e.state_changed }));
}

export async function insertJudgeResult(env, sessionId, r, { shadow = false } = {}) {
  const id = uuid();
  await env.DB.prepare(`INSERT INTO judge_results (id, session_id, judge_version, rubric_hash, input_hash, shadow, judge, status, scores, raw_scores, overall, gates, caps,
    rationale, flags, review, features, confidence, faithfulness, summary, cost_usd, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, sessionId, r.judge_version, r.rubric_hash, r.input_hash, shadow ? 1 : 0, r.judge, r.status, J(r.scores), J(r.raw_scores), r.overall, J(r.gates), J(r.caps || []),
      J(r.rationale || []), J(r.flags || []), J(r.review), J(r.features), r.confidence ?? null, r.faithfulness ?? null, r.summary || null, r.cost_usd || 0, r.model, now()).run();
  return id;
}

export async function cachedJudgeResult(env, inputHash) {
  if (!inputHash) return null;
  return row(await env.DB.prepare(`SELECT * FROM judge_results WHERE input_hash = ? ORDER BY created_at DESC LIMIT 1`).bind(inputHash).first());
}

export async function latestJudgeResult(env, sessionId, { shadow = false } = {}) {
  return row(await env.DB.prepare(`SELECT * FROM judge_results WHERE session_id = ? AND shadow = ? ORDER BY created_at DESC LIMIT 1`).bind(sessionId, shadow ? 1 : 0).first());
}

export { now, J };
