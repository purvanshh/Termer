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

export async function runImprover(env, { trigger = "cron", settings }) {
  const runId = uuid();
  const started = now();
  await env.DB.prepare(`INSERT INTO improvement_runs (id, trigger, started_at, status) VALUES (?, ?, ?, 'running')`).bind(runId, trigger, started).run();
  const actions = [];
  const metrics = {};
  let cost = 0;
  const llm = makeLLM(env);
  const budgetLeft = () => settings.improverBudgetUsd - cost;
  const act = (kind, detail, extra = {}) => actions.push({ kind, detail, ...extra, at: now() });

  try {
    // 1. calibrate
    const active = await activeJudgeVersion(env);
    const labels = await labeledSessions(env);
    metrics.labels = labels.length;
    const activeScored = await scoreWithVersion(env, llm, active, labels, { maxReplays: Math.min(40, Math.floor(budgetLeft() / 0.15)) });
    cost += activeScored.cost;
    const activeReport = kappaReport(activeScored.rows);
    metrics.kappa = activeReport;
    await env.DB.prepare(`UPDATE judge_versions SET kappa = ? WHERE id = ?`).bind(J(activeReport), active.id).run();
    act("calibrate", activeReport.overall === null
      ? `Not enough human labels yet to measure agreement (${labels.length} labeled session${labels.length === 1 ? "" : "s"}; κ needs at least 5). Review sessions in the queue to teach the judge.`
      : `Active judge ${active.id}: κ ${activeReport.overall} overall on ${activeReport.n_sessions} human-labeled sessions (primary min ${activeReport.primary_min}).`);

    const since = new Date(Date.now() - 30 * 86400_000).toISOString();
    const reviewed = (await env.DB.prepare(`SELECT COUNT(*) n FROM sessions WHERE review_status = 'reviewed' AND created_at > ?`).bind(since).first())?.n || 0;
    const overridden = (await env.DB.prepare(`SELECT COUNT(DISTINCT session_id) n FROM overrides WHERE reason_code != 'agree' AND created_at > ?`).bind(since).first())?.n || 0;
    metrics.override_rate = reviewed ? round(overridden / reviewed, 3) : null;
    if (metrics.override_rate !== null && metrics.override_rate > 0.15) act("alert", `Override rate is ${Math.round(metrics.override_rate * 100)}% over 30 days (target < 15%). The judge needs attention.`);

    // 2. evaluate candidate versions
    for (const v of await judgeVersions(env, ["candidate"])) {
      if (budgetLeft() <= 0) { act("budget", "Improver budget exhausted before evaluating all candidates."); break; }
      const scored = await scoreWithVersion(env, llm, v, labels, { maxReplays: Math.min(40, Math.floor(budgetLeft() / 0.15)) });
      cost += scored.cost;
      const rep = kappaReport(scored.rows);
      const cmp = compareReports(rep, activeReport);
      const status = cmp.promotable ? "promotable" : rep.overall === null ? "candidate" : "rejected";
      await env.DB.prepare(`UPDATE judge_versions SET kappa = ?, comparison = ?, status = ? WHERE id = ?`).bind(J(rep), J(cmp), status, v.id).run();
      const why = cmp.problems.length ? cmp.problems.join("; ") : !cmp.promotable && cmp.gain !== null ? `gain ${cmp.gain} is below the 0.02 bar` : "";
      act("evaluate", `${v.id}: κ ${rep.overall ?? "n/a"} vs active ${activeReport.overall ?? "n/a"} → ${status}${why ? ` (${why})` : ""}${llm.mode === "mock" ? ". Mock mode: the heuristic judge ignores rubric clauses, so proposals can't change scores until ANTHROPIC_API_KEY is set" : ""}`, { version: v.id });
      if (status === "promotable" && settings.autoPromoteJudge) {
        await promoteJudgeVersion(env, v.id, "improver (auto-promote)");
        act("promote", `Auto-promoted ${v.id}: κ gain ${cmp.gain}.`, { version: v.id });
      }
    }

    // 3. propose
    const pending = await judgeVersions(env, ["candidate", "promotable"]);
    const weakDims = DIMENSIONS.filter((d) => {
      const p = activeReport.per_dimension[d];
      return p.n >= 5 && ((p.kappa !== null && p.kappa < settings.kappaTarget) || Math.abs(p.bias || 0) >= 0.5);
    });
    metrics.weak_dimensions = weakDims;
    // Back off after a rejection: only propose again once enough new human labels have arrived.
    const lastOwn = (await judgeVersions(env)).find((v) => v.created_by === "improver");
    const freshLabels = lastOwn ? labels.filter((l) => l.created_at > lastOwn.created_at).length : labels.length;
    const backingOff = lastOwn?.status === "rejected" && freshLabels < settings.minLabelsForProposal;
    if (backingOff && weakDims.length) {
      act("propose", `Holding off: ${lastOwn.id} was rejected, and a new proposal needs ${settings.minLabelsForProposal - freshLabels} more human review(s) to learn from first.`);
    } else if (labels.length >= settings.minLabelsForProposal && weakDims.length && !pending.length && budgetLeft() > 0.3) {
      const disagreements = await disagreementSamples(env, activeScored.rows, weakDims);
      let proposal = null;
      try {
        const r = await llm.call({
          tier: "improve",
          system: `You improve the rubric guidance of an LLM judge that scores engineers' debugging sessions. The six dimension
anchors are fixed and owned by humans; you may only add, edit or retire supplementary clauses (max 5 changes), and
optionally write a short addendum. Changes must generalise: describe behaviours, not specific sessions or people.
Never encode bias toward speed, tool usage, or anything outside observable process. Explain the evidence.`,
          messages: [{ role: "user", content: `Agreement with human reviewers (quadratic-weighted κ, bias = judge − human):\n${JSON.stringify(activeReport.per_dimension, null, 1)}\n\nWeak dimensions: ${weakDims.join(", ")}\n\nCurrent clauses:\n${active.clauses.filter((c) => !c.retired).map((c) => `[${c.id}] (${c.dims.join(",")}) ${c.text}`).join("\n")}\n\nCurrent addendum: ${active.addendum || "(none)"}\n\nDisagreements (judge vs human, with the reviewer's note):\n${JSON.stringify(disagreements, null, 1)}` }],
          schema: PROPOSAL_SCHEMA, maxTokens: 16000,
          mock: () => ({ json: biasProposal(activeReport) || { rationale: "No clear bias to correct.", addendum: "", changes: [] } }),
        });
        cost += r.cost_usd;
        proposal = r.json;
      } catch (e) {
        act("error", `Proposal failed: ${e.code || e.message}`);
      }
      if (proposal?.changes?.length) {
        const { clauses, applied } = applyChanges(active.clauses, proposal.changes);
        const all = await judgeVersions(env);
        const id = nextVersionId(all);
        const addendum = clip([active.addendum, proposal.addendum].filter(Boolean).join("\n"), 1500);
        const hash = await rubricHash({ clauses, addendum, weights: active.weights });
        await env.DB.prepare(`INSERT INTO judge_versions (id, parent_id, status, clauses, addendum, weights, rubric_hash, rationale, created_by, created_at)
          VALUES (?, ?, 'candidate', ?, ?, ?, ?, ?, 'improver', ?)`).bind(id, active.id, J(clauses), addendum, J(active.weights), hash, clip(proposal.rationale, 2000), now()).run();
        act("propose", `Proposed ${id} (${applied.join(", ")}): ${clip(proposal.rationale, 300).replace(/\.$/, "")}. It will shadow-score ${settings.shadowPercent}% of live sessions and be evaluated against human labels.`, { version: id });
      } else if (proposal) {
        act("propose", "Studied the disagreements; no rubric change justified yet.");
      }
    } else if (!weakDims.length && activeReport.overall !== null) {
      act("propose", "Agreement is at target on every dimension with enough labels. No rubric change proposed.");
    }

    // 4. challenge health
    const challenges = rows(await env.DB.prepare(`SELECT id, source, title, fault_class, difficulty, status, rating, plays, passes, hinted FROM challenges WHERE status = 'live'`).all());
    const evolve = [];
    for (const c of challenges) {
      if (c.plays < 5) continue;
      const pass = c.passes / c.plays, hint = c.hinted / c.plays;
      const health = { pass_rate: round(pass, 2), hint_rate: round(hint, 2), rating: c.rating, label: "healthy", checked_at: now() };
      if (pass > 0.9 && hint < 0.1) health.label = "too_easy";
      else if (pass < 0.1) health.label = "too_hard";
      await env.DB.prepare(`UPDATE challenges SET health = ? WHERE id = ?`).bind(J(health), c.id).run();
      if (health.label === "too_hard" && c.plays >= 10 && c.source !== "builtin") {
        await env.DB.prepare(`UPDATE challenges SET status = 'retired', reason = ? WHERE id = ?`).bind(`retired by improver: ${Math.round(pass * 100)}% pass rate over ${c.plays} plays`, c.id).run();
        act("retire", `Retired "${c.title}": ${Math.round(pass * 100)}% pass rate over ${c.plays} plays.`, { challenge: c.id });
      } else if (health.label !== "healthy") {
        act("health", `"${c.title}" looks ${health.label.replace("_", " ")} (pass ${Math.round(pass * 100)}%, hints ${Math.round(hint * 100)}%, learned rating ${Math.round(c.rating)}).`, { challenge: c.id });
        if (health.label === "too_easy") evolve.push(c);
      }
    }

    // 5. generate: coverage gaps first, then evolve one too-easy challenge
    const roles = rows(await env.DB.prepare(`SELECT * FROM roles WHERE active = 1`).all());
    const live = rows(await env.DB.prepare(`SELECT fault_class, difficulty FROM challenges WHERE status IN ('live', 'validated')`).all());
    const jobs = [];
    for (const r of roles) {
      for (const fc of r.fault_classes || []) {
        const n = live.filter((c) => c.fault_class === fc && Math.abs(c.difficulty - r.difficulty) <= 1).length;
        if (n < 2 && !jobs.some((j) => j.fault_class === fc)) jobs.push({ role: r, fault_class: fc, difficulty: r.difficulty, why: `coverage: only ${n} live ${fc} challenge(s) near difficulty ${r.difficulty}` });
      }
    }
    for (const c of evolve.slice(0, 1)) {
      const full = row(await env.DB.prepare(`SELECT * FROM challenges WHERE id = ?`).bind(c.id).first());
      if (full.spec) jobs.push({ role: roles[0], fault_class: c.fault_class, difficulty: Math.min(5, c.difficulty + 1), parent: { id: c.id, spec: full.spec, reason: "too easy: add a second interacting fault" }, why: `evolve "${c.title}" (too easy)` });
    }
    metrics.generation_jobs = jobs.length;
    for (const job of jobs.slice(0, 2)) {
      if (budgetLeft() < 0.2) { act("budget", "Skipped generation: improver budget exhausted."); break; }
      const g = await generateChallenge({ llm, role: job.role, fault_class: job.fault_class, difficulty: job.difficulty, parent: job.parent, seed: Math.floor(Math.random() * 1e9) });
      cost += g.cost_usd;
      const status = !g.validation.ok ? "rejected" : settings.autoPromoteChallenges && g.source !== "canned_fallback" ? "live" : "validated";
      const id = await insertChallenge(env, { source: g.source, parent_id: job.parent?.id, spec: g.spec, status, validation: { ...g.validation, attempts: g.attempts }, reason: job.why });
      act("generate", `${job.why} → "${g.spec.title}" (${g.source}, pass@5 ${g.validation.pass_at_k}, ${status === "validated" ? "awaiting approval" : status}).`, { challenge: id });
    }

    // 6. retention
    const cutoff = new Date(Date.now() - settings.retentionDays * 86400_000).toISOString();
    const old = rows(await env.DB.prepare(`SELECT id FROM sessions WHERE created_at < ? LIMIT 200`).bind(cutoff).all());
    for (const s of old) await purgeSession(env, s.id);
    if (old.length) act("retention", `Purged ${old.length} session(s) older than ${settings.retentionDays} days.`);
    await env.DB.prepare(`DELETE FROM rate_limits WHERE window_start < ?`).bind(Math.floor(Date.now() / 1000) - 86400).run();

    const summary = actions.map((a) => a.detail).join("\n") || "Nothing to do.";
    await env.DB.prepare(`UPDATE improvement_runs SET finished_at = ?, status = 'done', summary = ?, actions = ?, metrics = ?, cost_usd = ? WHERE id = ?`)
      .bind(now(), summary, J(actions), J(metrics), round(cost, 4), runId).run();
    return { id: runId, actions, metrics, cost_usd: cost };
  } catch (e) {
    await env.DB.prepare(`UPDATE improvement_runs SET finished_at = ?, status = 'failed', summary = ?, actions = ?, metrics = ?, cost_usd = ? WHERE id = ?`)
      .bind(now(), `failed: ${String(e?.message || e).slice(0, 300)}`, J(actions), J(metrics), round(cost, 4), runId).run();
    throw e;
  }
}

async function disagreementSamples(env, scoredRows, dims) {
  const out = [];
  for (const r of scoredRows) {
    const diffs = dims.filter((d) => Number.isFinite(r.judge?.[d]) && Number.isFinite(r.human?.[d]) && Math.abs(r.judge[d] - r.human[d]) >= 1);
    if (!diffs.length) continue;
    const jr = row(await env.DB.prepare(`SELECT rationale, features FROM judge_results WHERE session_id = ? AND shadow = 0 ORDER BY created_at DESC LIMIT 1`).bind(r.session_id).first());
    const note = (await env.DB.prepare(`SELECT note FROM calibration_labels WHERE session_id = ? ORDER BY created_at DESC LIMIT 1`).bind(r.session_id).first())?.note;
    out.push({
      dims: Object.fromEntries(diffs.map((d) => [d, { judge: r.judge[d], human: r.human[d] }])),
      judge_rationale: (jr?.rationale || []).filter((x) => diffs.includes(x.dimension)).map((x) => x.evidence).slice(0, 4),
      reviewer_note: clip(note || "", 300),
      features: jr?.features ? { inspections: jr.features.inspect_before_change, asks: jr.features.asks?.length, failures: jr.features.failures?.length, explanation: !!jr.features.explanation } : null,
    });
    if (out.length >= 8) break;
  }
  return out;
}

export async function purgeSession(env, sid) {
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM command_events WHERE session_id = ?`).bind(sid),
    env.DB.prepare(`DELETE FROM judge_results WHERE session_id = ?`).bind(sid),
    env.DB.prepare(`DELETE FROM calibration_labels WHERE session_id = ?`).bind(sid),
    env.DB.prepare(`DELETE FROM overrides WHERE session_id = ?`).bind(sid),
    env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(sid),
  ]);
  try { await env.ARENA.get(env.ARENA.idFromName(sid)).fetch("https://do/purge", { method: "POST" }); } catch { /* best effort */ }
}
