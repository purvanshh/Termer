// The improver: Termer's self-improvement loop. Runs daily (cron) or on demand from the dashboard.
//
//   1. calibrate   κ between the active judge and human labels (overrides + golden labels)
//   2. evaluate    replay labeled sessions through candidate judge versions; apply the CI gate
//                  (no dimension may drop > 0.05, overall must gain ≥ 0.02) → promotable or rejected
//   3. propose     where agreement is weak, an agent studies the disagreements and proposes rubric
//                  clause edits → a new candidate judge version (shadow-scored on live traffic)
//   4. health      per-challenge pass/hint rates and learned Elo difficulty → too easy / too hard
//   5. generate    fill coverage gaps and evolve too-easy challenges with the generator agent;
//                  everything passes pass@k validation before it can go live
//   6. retention   purge sessions past the retention window
//
// Guard rails: dimension anchors are human-owned and never edited; promotion of judge versions
// and challenges needs a human unless auto-promotion is explicitly enabled; every run has a cost
// budget; every action is logged in improvement_runs and shown on the dashboard.

import { kappaReport, compareReports } from "./kappa.js";
import { judgeSession } from "./judge.js";
import { generateChallenge } from "./generator.js";
import { makeLLM } from "./llm.js";
import { DIMENSIONS, LABELS, rubricHash } from "./rubric.js";
import { activeJudgeVersion, judgeVersions, sessionEvents, cachedJudgeResult, insertChallenge, rows, row, now, J } from "./db.js";
import { summaryOf } from "./pipeline.js";
import { uuid, round, clip } from "./util.js";

const PROPOSAL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["rationale", "addendum", "changes"],
  properties: {
    rationale: { type: "string" },
    addendum: { type: "string" },
    changes: { type: "array", items: { type: "object", additionalProperties: false, required: ["op", "clause_id", "dims", "text", "tags"],
      properties: { op: { type: "string", enum: ["add", "edit", "retire"] }, clause_id: { type: ["string", "null"] },
        dims: { type: "array", items: { type: "string", enum: DIMENSIONS } }, text: { type: ["string", "null"] }, tags: { type: "array", items: { type: "string" } } } } },
  },
};

// ── labeled data ──
// Latest human label per session, paired with the judge result the human was looking at.
export async function labeledSessions(env, { limit = 200 } = {}) {
  const labels = rows(await env.DB.prepare(`SELECT l.* FROM calibration_labels l
    JOIN (SELECT session_id, MAX(created_at) m FROM calibration_labels GROUP BY session_id) x ON x.session_id = l.session_id AND x.m = l.created_at
    ORDER BY l.created_at DESC LIMIT ?`).bind(limit).all());
  return labels;
}

async function sessionContext(env, sid) {
  const stub = env.ARENA.get(env.ARENA.idFromName(sid));
  const res = await stub.fetch("https://do/state");
  if (!res.ok) return null;
  const snap = await res.json();
  const events = await sessionEvents(env, sid);
  return { spec: snap.spec, summary: snap.summary, events, info: snap.info };
}

export async function scoreWithVersion(env, llm, version, labels, { maxReplays = 40 } = {}) {
  const out = [];
  let cost = 0, replays = 0;
  for (const l of labels) {
    const existing = row(await env.DB.prepare(`SELECT * FROM judge_results WHERE session_id = ? AND judge_version = ? ORDER BY created_at DESC LIMIT 1`).bind(l.session_id, version.id).first());
    if (existing?.scores) { out.push({ session_id: l.session_id, judge: existing.scores, human: l.scores }); continue; }
    if (replays >= maxReplays) continue;
    const ctx = await sessionContext(env, l.session_id);
    if (!ctx?.spec) continue;
    replays++;
    const r = await judgeSession({ llm, env, spec: ctx.spec, events: ctx.events, summary: ctx.summary, version, cached: (h) => cachedJudgeResult(env, h) });
    cost += r.cost_usd || 0;
    if (r.scores) out.push({ session_id: l.session_id, judge: r.scores, human: l.scores });
  }
  return { rows: out, cost, replays };
}

export async function promoteJudgeVersion(env, id, by = "human") {
  const t = now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE judge_versions SET status = 'retired' WHERE status = 'active'`),
    env.DB.prepare(`UPDATE judge_versions SET status = 'active', promoted_at = ?, rationale = COALESCE(rationale, '') || ? WHERE id = ?`).bind(t, `\n[promoted by ${by} at ${t}]`, id),
  ]);
}

function nextVersionId(versions) {
  const nums = versions.map((v) => v.id.match(/^judge-(\d+)\.(\d+)\.(\d+)$/)).filter(Boolean).map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  const [a, b] = nums.sort((x, y) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2])[0] || [1, 0, 0];
  return `judge-${a}.${b + 1}.0`;
}

export function applyChanges(clauses, changes) {
  let out = clauses.map((c) => ({ ...c }));
  const applied = [];
  for (const ch of changes.slice(0, 5)) {
    if (ch.op === "add" && ch.text) {
      const id = `c-auto-${uuid().slice(0, 6)}`;
      out.push({ id, dims: ch.dims?.length ? ch.dims : ["exploration"], tags: (ch.tags || []).slice(0, 6), text: clip(ch.text, 400), origin: "improver" });
      applied.push(`add ${id}`);
    } else if (ch.op === "edit" && ch.clause_id && ch.text) {
      const c = out.find((x) => x.id === ch.clause_id);
      if (c) { c.text = clip(ch.text, 400); if (ch.dims?.length) c.dims = ch.dims; c.origin = "improver"; applied.push(`edit ${c.id}`); }
    } else if (ch.op === "retire" && ch.clause_id) {
      const c = out.find((x) => x.id === ch.clause_id && x.dims.length !== DIMENSIONS.length);
      if (c) { c.retired = true; applied.push(`retire ${c.id}`); }
    }
  }
  return { clauses: out, applied };
}

// Deterministic proposal used in mock mode, and as a sanity baseline: correct the judge's
// measured bias on the weakest dimension.
export function biasProposal(report) {
  const weak = DIMENSIONS.filter((d) => report.per_dimension[d].n >= 5)
    .sort((a, b) => Math.abs(report.per_dimension[b].bias || 0) - Math.abs(report.per_dimension[a].bias || 0))[0];
  if (!weak) return null;
  const { bias, n } = report.per_dimension[weak];
  if (!bias || Math.abs(bias) < 0.3) return null;
  const dir = bias > 0 ? "lower" : "higher";
  return {
    rationale: `On ${n} labeled sessions the judge scored ${LABELS[weak]} ${Math.abs(bias)} points ${bias > 0 ? "above" : "below"} human reviewers on average.`,
    addendum: "",
    changes: [{ op: "add", clause_id: null, dims: [weak], tags: ["calibration", weak.replace(/_/g, " ")],
      text: `Calibration (from ${n} human-reviewed sessions): reviewers score ${LABELS[weak]} ${dir} than this judge has been. When the evidence sits between two anchors, choose the ${dir} one, and require a cited command for anything above 3.` }],
  };
}
