// Admin API for the dashboard (Bearer ADMIN_TOKEN). JSON in, JSON out.
//
//   GET  /api/overview                       KPIs, agreement, slices, cost, improver status
//   GET  /api/sessions?status=&review=&mode= list
//   GET  /api/sessions/:id                   session + full command log + judge results + reviews
//   POST /api/sessions/:id/review            human review: scores, decision, reason → override + calibration label
//   POST /api/sessions/:id/label             golden-set label without changing the decision
//   POST /api/sessions/:id/rejudge           replay the stored log through the active judge
//   GET  /api/sessions/:id/export            everything about one session (candidate transparency)
//   GET  /api/challenges | /api/challenges/:id
//   POST /api/challenges/generate            {fault_class, difficulty, role_id}
//   POST /api/challenges/:id/status          {status: live | retired | rejected}
//   GET  /api/judge                          judge versions with κ and comparisons
//   POST /api/judge/:id/promote | /reject
//   POST /api/improve                        run the improver now
//   GET  /api/improve/runs
//   GET  /api/roles  POST /api/roles
//   GET  /api/export.csv                     one row per session

import config from "../../termer.config.js";
import { arenaSettings } from "../arena/settings.js";
import { ensureSeeded, rows, row, sessionEvents, getChallenge, setChallengeStatus, insertChallenge, judgeVersions, activeJudgeVersion, getRole, now, J } from "../arena/db.js";
import { generateChallenge } from "../arena/generator.js";
import { runImprover, promoteJudgeVersion, labeledSessions } from "../arena/improver.js";
import { instantiate } from "../arena/challenges.js";
import { makeLLM, breakerState } from "../arena/llm.js";
import { DIMENSIONS, LABELS, ANCHORS, DEFAULT_WEIGHTS } from "../arena/rubric.js";
import { overallScore } from "../arena/gates.js";
import { FAULT_CLASSES } from "../arena/spec.js";
import { uuid, round, clip } from "../arena/util.js";

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const bad = (msg, status = 400) => json({ error: msg }, status);

function authorized(request, env) {
  const token = env.ADMIN_TOKEN || "";
  if (!token) return false;
  const got = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (got.length !== token.length) return false;
  let d = 0;
  for (let i = 0; i < got.length; i++) d |= got.charCodeAt(i) ^ token.charCodeAt(i);
  return d === 0;
}

const REASONS = ["agree", "judge_too_harsh", "judge_too_lenient", "missed_evidence", "hallucinated_evidence", "injection_handled", "gaming_confirmed", "gaming_false_positive", "other"];
const DECISIONS = ["advance", "hold", "reject"];

export async function handleAdmin(request, env, ctx, url) {
  if (!env.ADMIN_TOKEN) return bad("ADMIN_TOKEN isn't set on this deployment.", 503);
  if (!authorized(request, env)) return bad("unauthorized", 401);
  if (!env.DB) return bad("D1 database binding missing", 503);
  const settings = arenaSettings(config, env);
  await ensureSeeded(env, settings);
  const p = url.pathname.replace(/^\/api/, "");
  const method = request.method;
  const body = method === "POST" ? await request.json().catch(() => ({})) : {};
  const reviewer = clip(body.reviewer || "reviewer", 60);
  let m;

  try {
    if (method === "GET" && p === "/overview") return json(await overview(env, settings));
    if (method === "GET" && p === "/sessions") return json(await listSessions(env, url.searchParams));
    if ((m = p.match(/^\/sessions\/([0-9a-f-]{36})$/)) && method === "GET") return json(await sessionDetail(env, m[1]));
    if ((m = p.match(/^\/sessions\/([0-9a-f-]{36})\/review$/)) && method === "POST") return json(await review(env, m[1], body, reviewer));
    if ((m = p.match(/^\/sessions\/([0-9a-f-]{36})\/label$/)) && method === "POST") return json(await label(env, m[1], body, reviewer));
    if ((m = p.match(/^\/sessions\/([0-9a-f-]{36})\/rejudge$/)) && method === "POST") {
      const r = await env.ARENA.get(env.ARENA.idFromName(m[1])).fetch("https://do/rejudge", { method: "POST", body: JSON.stringify({ heuristic: !!body.heuristic }) });
      return json(await r.json(), r.status);
    }
    if ((m = p.match(/^\/sessions\/([0-9a-f-]{36})\/export$/)) && method === "GET") return json(await sessionDetail(env, m[1], { full: true }));
    if (method === "GET" && p === "/challenges") return json(await listChallenges(env));
    if ((m = p.match(/^\/challenges\/([\w:-]+)$/)) && method === "GET") return json(await challengeDetail(env, m[1]));
    if (method === "POST" && p === "/challenges/generate") return json(await generate(env, body, settings));
    if ((m = p.match(/^\/challenges\/([\w:-]+)\/status$/)) && method === "POST") {
      if (!["live", "retired", "rejected"].includes(body.status)) return bad("status must be live, retired or rejected");
      const c = await getChallenge(env, m[1]);
      if (!c) return bad("no such challenge", 404);
      if (body.status === "live" && c.validation && c.validation.ok === false) return bad("this challenge failed validation and can't go live");
      await setChallengeStatus(env, m[1], body.status, `${body.status} by ${reviewer}${body.reason ? `: ${clip(body.reason, 200)}` : ""}`);
      return json({ ok: true });
    }
    if (method === "GET" && p === "/judge") return json(await judgeOverview(env));
    if ((m = p.match(/^\/judge\/([\w.-]+)\/promote$/)) && method === "POST") {
      const v = row(await env.DB.prepare(`SELECT status FROM judge_versions WHERE id = ?`).bind(m[1]).first());
      if (!v) return bad("no such judge version", 404);
      if (!["promotable", "candidate"].includes(v.status)) return bad(`a ${v.status} version can't be promoted`);
      await promoteJudgeVersion(env, m[1], reviewer);
      return json({ ok: true });
    }
    if ((m = p.match(/^\/judge\/([\w.-]+)\/reject$/)) && method === "POST") {
      await env.DB.prepare(`UPDATE judge_versions SET status = 'rejected' WHERE id = ? AND status IN ('candidate', 'promotable')`).bind(m[1]).run();
      return json({ ok: true });
    }
    if (method === "POST" && p === "/improve") return json(await runImprover(env, { trigger: "manual", settings }));
    if (method === "GET" && p === "/improve/runs") return json(rows(await env.DB.prepare(`SELECT * FROM improvement_runs ORDER BY started_at DESC LIMIT 30`).all()));
    if (method === "GET" && p === "/roles") return json(rows(await env.DB.prepare(`SELECT * FROM roles ORDER BY created_at`).all()));
    if (method === "POST" && p === "/roles") return json(await saveRole(env, body));
    if (method === "GET" && p === "/export.csv") return exportCsv(env);
    if (method === "GET" && p === "/golden.json") return json(await goldenExport(env));
    if (method === "GET" && p === "/rubric") return json({ dimensions: DIMENSIONS, labels: LABELS, anchors: ANCHORS, reasons: REASONS, decisions: DECISIONS, fault_classes: FAULT_CLASSES });
    return bad("not found", 404);
  } catch (e) {
    console.log(JSON.stringify({ evt: "admin_error", path: p, error: String(e?.stack || e).slice(0, 500) }));
    return bad(String(e?.message || e), 500);
  }
}

async function overview(env, settings) {
  const s = (await env.DB.prepare(`SELECT
      COUNT(*) total,
      SUM(status = 'ACTIVE') active,
      SUM(status IN ('COMPLETED','FLAGGED')) completed,
      SUM(status = 'INCOMPLETE') incomplete,
      SUM(status = 'FLAGGED') flagged,
      SUM(review_status = 'required') review_queue,
      SUM(review_status = 'reviewed') reviewed,
      AVG(CASE WHEN status != 'ACTIVE' THEN cost_usd END) avg_cost,
      SUM(cost_usd) total_cost,
      AVG(overall) avg_overall,
      SUM(mode = 'practice') practice
    FROM sessions`).first()) || {};
  const closed = (s.completed || 0) + (s.incomplete || 0);
  const overrides = (await env.DB.prepare(`SELECT COUNT(DISTINCT session_id) n FROM overrides WHERE reason_code != 'agree'`).first())?.n || 0;
  const slices = rows(await env.DB.prepare(`SELECT fault_class, COUNT(*) n, AVG(passed) pass_rate, AVG(overall) avg_overall,
      AVG(CASE WHEN ask_count > 0 THEN overall END) assisted_overall, AVG(CASE WHEN ask_count = 0 THEN overall END) solo_overall,
      SUM(ask_count > 0) assisted_n, AVG(elapsed_minutes) avg_minutes
    FROM sessions WHERE status != 'ACTIVE' GROUP BY fault_class`).all());
  const daily = rows(await env.DB.prepare(`SELECT substr(created_at, 1, 10) day, COUNT(*) n, SUM(passed) passed, SUM(cost_usd) cost
    FROM sessions WHERE created_at > ? GROUP BY day ORDER BY day`).bind(new Date(Date.now() - 14 * 86400_000).toISOString()).all());
  const active = await activeJudgeVersion(env);
  const ch = (await env.DB.prepare(`SELECT SUM(status = 'live') live, SUM(status = 'validated') awaiting, SUM(status = 'rejected') rejected, SUM(status = 'retired') retired,
      SUM(source != 'builtin') generated FROM challenges`).first()) || {};
  const pendingJudge = rows(await env.DB.prepare(`SELECT id, status FROM judge_versions WHERE status IN ('candidate', 'promotable')`).all());
  const lastRun = row(await env.DB.prepare(`SELECT * FROM improvement_runs ORDER BY started_at DESC LIMIT 1`).first());
  const labels = (await env.DB.prepare(`SELECT COUNT(DISTINCT session_id) n FROM calibration_labels`).first())?.n || 0;
  return {
    sessions: { ...s, completion_rate: closed ? round((s.completed || 0) / closed, 3) : null },
    override_rate: s.reviewed ? round(overrides / s.reviewed, 3) : null,
    labels,
    judge: { active: active.id, kappa: active.kappa || null, pending: pendingJudge },
    challenges: ch,
    slices, daily,
    improver: lastRun,
    llm: { mode: makeLLM(env).mode, models: { ask: makeLLM(env).model("ask"), generate: makeLLM(env).model("generate"), judge: makeLLM(env).model("judge"), improve: makeLLM(env).model("improve") }, breakers: breakerState() },
    settings: { kappaTarget: settings.kappaTarget, primaryKappaTarget: settings.primaryKappaTarget, sessionBudgetUsd: settings.sessionBudgetUsd, retentionDays: settings.retentionDays,
      autoPromoteJudge: settings.autoPromoteJudge, autoPromoteChallenges: settings.autoPromoteChallenges, shadowPercent: settings.shadowPercent },
  };
}

async function listSessions(env, qs) {
  const where = [];
  const args = [];
  if (qs.get("status")) { where.push("s.status = ?"); args.push(qs.get("status")); }
  if (qs.get("review")) { where.push("s.review_status = ?"); args.push(qs.get("review")); }
  if (qs.get("mode")) { where.push("s.mode = ?"); args.push(qs.get("mode")); }
  if (qs.get("q")) {
    const raw = qs.get("q").trim();
    const receipt = raw.match(/^[A-Z0-9]{1,8}-([0-9A-F]{8})$/i); // a candidate's receipt, e.g. TRM-7K2M9QXD
    where.push("(s.id LIKE ? OR s.intake LIKE ?)");
    args.push(`${(receipt ? receipt[1] : raw).toLowerCase()}%`, `%${raw}%`);
  }
  const limit = Math.min(Number(qs.get("limit")) || 100, 500);
  const list = rows(await env.DB.prepare(`SELECT s.id, s.mode, s.status, s.review_status, s.review_reasons, s.overall, s.passed, s.submits, s.hints_used, s.ask_count,
      s.cost_usd, s.fault_class, s.difficulty, s.challenge_id, s.role_id, s.judge_status, s.elapsed_minutes, s.created_at, s.closed_at, s.intake, s.flags, c.title challenge_title
    FROM sessions s LEFT JOIN challenges c ON c.id = s.challenge_id ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY s.created_at DESC LIMIT ?`).bind(...args, limit).all());
  return list.map((s) => ({ ...s, intake: s.intake ? { name: s.intake.name || null, email: s.intake.email || null } : null }));
}

async function sessionDetail(env, sid, { full = false } = {}) {
  const s = row(await env.DB.prepare(`SELECT * FROM sessions WHERE id = ?`).bind(sid).first());
  if (!s) throw new Error("no such session");
  const events = await sessionEvents(env, sid);
  const judge = rows(await env.DB.prepare(`SELECT * FROM judge_results WHERE session_id = ? ORDER BY created_at DESC`).bind(sid).all());
  const overrides = rows(await env.DB.prepare(`SELECT * FROM overrides WHERE session_id = ? ORDER BY created_at DESC`).bind(sid).all());
  const labels = rows(await env.DB.prepare(`SELECT * FROM calibration_labels WHERE session_id = ? ORDER BY created_at DESC`).bind(sid).all());
  const challenge = await getChallenge(env, s.challenge_id);
  let spec = null;
  try {
    const snap = await (await env.ARENA.get(env.ARENA.idFromName(sid)).fetch("https://do/state")).json();
    spec = snap.spec ? { title: snap.spec.title, brief: snap.spec.brief, root_cause: snap.spec.root_cause, fault_class: snap.spec.fault_class,
      difficulty: snap.spec.difficulty, expected_state: snap.spec.expected_state, ...(full ? { world: snap.spec.world, reference_fix: snap.spec.reference_fix } : {}) } : null;
    if (s.status === "ACTIVE") s.live = { seq: snap.state?.seq, passed: snap.state?.passed, deadline: snap.info?.deadline, saga: snap.saga };
    else s.saga = snap.saga;
  } catch { /* the DO may have been purged */ }
  return { session: s, challenge: challenge ? { id: challenge.id, title: challenge.title, source: challenge.source, rating: challenge.rating } : null, spec, events,
    judge: judge.filter((j) => !j.shadow), shadow: judge.filter((j) => j.shadow), overrides, labels };
}

function cleanScores(input) {
  const out = {};
  for (const d of DIMENSIONS) {
    const v = input?.[d];
    out[d] = v === null || v === undefined || v === "" ? null : Math.max(1, Math.min(5, Math.round(Number(v))));
    if (Number.isNaN(out[d])) out[d] = null;
  }
  return out;
}

async function review(env, sid, body, reviewer) {
  const s = row(await env.DB.prepare(`SELECT * FROM sessions WHERE id = ?`).bind(sid).first());
  if (!s) throw new Error("no such session");
  if (s.status === "ACTIVE") throw new Error("the session is still running");
  const reason = REASONS.includes(body.reason_code) ? body.reason_code : "other";
  const decision = DECISIONS.includes(body.decision) ? body.decision : null;
  const latest = row(await env.DB.prepare(`SELECT * FROM judge_results WHERE session_id = ? AND shadow = 0 ORDER BY created_at DESC LIMIT 1`).bind(sid).first());
  const before = latest?.scores || null;
  const after = s.status === "INCOMPLETE" ? null : cleanScores(body.scores || before);
  const changed = before && after && DIMENSIONS.some((d) => before[d] !== after[d]);
  const code = !changed && reason === "other" ? "agree" : reason;
  const t = now();
  const role = s.role_id ? await getRole(env, s.role_id) : null;
  const overall = after ? overallScore(after, role?.weights || DEFAULT_WEIGHTS) : null;
  const stmts = [
    env.DB.prepare(`INSERT INTO overrides (id, session_id, reviewer, before, after, decision, reason_code, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(uuid(), sid, reviewer, J(before), J(after), decision, code, clip(body.note || "", 1000), t),
    env.DB.prepare(`UPDATE sessions SET review_status = 'reviewed', overall = COALESCE(?, overall) WHERE id = ?`).bind(overall, sid),
  ];
  // Every human review is calibration data: it's how the judge learns.
  if (after) stmts.push(env.DB.prepare(`INSERT INTO calibration_labels (id, session_id, rater, source, scores, note, created_at) VALUES (?, ?, ?, 'override', ?, ?, ?)`)
    .bind(uuid(), sid, reviewer, J(after), clip(body.note || "", 1000), t));
  await env.DB.batch(stmts);
  return { ok: true, reason_code: code, overall };
}

async function label(env, sid, body, reviewer) {
  const scores = cleanScores(body.scores);
  if (!DIMENSIONS.some((d) => scores[d] !== null)) throw new Error("give at least one score");
  await env.DB.prepare(`INSERT INTO calibration_labels (id, session_id, rater, source, scores, note, created_at) VALUES (?, ?, ?, 'golden', ?, ?, ?)`)
    .bind(uuid(), sid, reviewer, J(scores), clip(body.note || "", 1000), now()).run();
  return { ok: true };
}

async function listChallenges(env) {
  return rows(await env.DB.prepare(`SELECT id, source, template_id, parent_id, fault_class, difficulty, title, status, validation, rating, plays, passes, hinted, health, reason, created_at, updated_at
    FROM challenges ORDER BY CASE status WHEN 'validated' THEN 0 WHEN 'live' THEN 1 WHEN 'draft' THEN 2 ELSE 3 END, created_at DESC`).all());
}

async function challengeDetail(env, id) {
  const c = await getChallenge(env, id);
  if (!c) throw new Error("no such challenge");
  const spec = c.spec || (c.template_id ? instantiate(c.template_id, 1) : null);
  return { ...c, spec, example_seed: c.spec ? null : 1 };
}

async function generate(env, body, settings) {
  const role = (await getRole(env, body.role_id || settings.defaultRole)) || null;
  const fc = FAULT_CLASSES.includes(body.fault_class) ? body.fault_class : role?.fault_classes?.[0] || "networking";
  const g = await generateChallenge({ llm: makeLLM(env), role, fault_class: fc, difficulty: Number(body.difficulty) || role?.difficulty || 2, seed: Math.floor(Math.random() * 1e9) });
  const status = !g.validation.ok ? "rejected" : settings.autoPromoteChallenges && g.source !== "canned_fallback" ? "live" : "validated";
  const id = await insertChallenge(env, { source: g.source, spec: g.spec, status, validation: { ...g.validation, attempts: g.attempts }, reason: "generated from the dashboard" });
  return { id, status, source: g.source, validation: g.validation, attempts: g.attempts, cost_usd: g.cost_usd, title: g.spec.title };
}

async function judgeOverview(env) {
  const versions = await judgeVersions(env);
  const results = rows(await env.DB.prepare(`SELECT judge_version, shadow, COUNT(*) n, AVG(overall) avg_overall, AVG(confidence) avg_confidence, AVG(faithfulness) faithfulness, SUM(cost_usd) cost
    FROM judge_results GROUP BY judge_version, shadow`).all());
  return { versions: versions.map((v) => ({ ...v, clause_count: (v.clauses || []).filter((c) => !c.retired).length })), results };
}

async function saveRole(env, b) {
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(b.id || "")) throw new Error("id must be lowercase letters, digits or -");
  if (!b.name) throw new Error("name is required");
  const fcs = (b.fault_classes || []).filter((f) => FAULT_CLASSES.includes(f));
  if (!fcs.length) throw new Error(`pick at least one fault class (${FAULT_CLASSES.join(", ")})`);
  const weights = { ...DEFAULT_WEIGHTS };
  for (const d of DIMENSIONS) if (Number.isFinite(Number(b.weights?.[d]))) weights[d] = Math.max(0, Math.min(5, Number(b.weights[d])));
  await env.DB.prepare(`INSERT INTO roles (id, name, stack, seniority, fault_classes, difficulty, weights, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, stack = excluded.stack, seniority = excluded.seniority, fault_classes = excluded.fault_classes,
      difficulty = excluded.difficulty, weights = excluded.weights, active = 1`)
    .bind(b.id, clip(b.name, 80), clip(b.stack || "", 120), clip(b.seniority || "", 30), J(fcs), Math.max(1, Math.min(5, Number(b.difficulty) || 2)), J(weights), now()).run();
  return { ok: true };
}

function csvCell(v) {
  let s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // formula-safe in spreadsheets
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function exportCsv(env) {
  const list = rows(await env.DB.prepare(`SELECT s.*, c.title challenge_title FROM sessions s LEFT JOIN challenges c ON c.id = s.challenge_id ORDER BY s.created_at`).all());
  const latest = rows(await env.DB.prepare(`SELECT j.session_id, j.scores FROM judge_results j JOIN (SELECT session_id, MAX(created_at) m FROM judge_results WHERE shadow = 0 GROUP BY session_id) x
    ON x.session_id = j.session_id AND x.m = j.created_at`).all());
  const scoreBy = Object.fromEntries(latest.map((r) => [r.session_id, r.scores || {}]));
  const decisions = rows(await env.DB.prepare(`SELECT o.session_id, o.decision, o.reviewer FROM overrides o JOIN (SELECT session_id, MAX(created_at) m FROM overrides GROUP BY session_id) x
    ON x.session_id = o.session_id AND x.m = o.created_at`).all());
  const decBy = Object.fromEntries(decisions.map((d) => [d.session_id, d]));
  const cols = ["id", "created_at", "mode", "role_id", "name", "email", "status", "passed", "overall", ...DIMENSIONS, "review_status", "decision", "reviewer",
    "challenge_title", "fault_class", "difficulty", "submits", "hints_used", "ask_count", "elapsed_minutes", "cost_usd", "flags"];
  const out = [cols.join(",")];
  for (const s of list) {
    const sc = scoreBy[s.id] || {};
    const r = { ...s, name: s.intake?.name, email: s.intake?.email, ...Object.fromEntries(DIMENSIONS.map((d) => [d, sc[d]])), decision: decBy[s.id]?.decision, reviewer: decBy[s.id]?.reviewer,
      flags: (s.flags || []).map((f) => f.type).join(" ") };
    out.push(cols.map((c) => csvCell(r[c])).join(","));
  }
  return new Response(out.join("\r\n") + "\r\n", { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="termer-sessions.csv"` } });
}

// Human-labeled sessions in the format `npm run calibrate` reads (calibration/golden.json).
async function goldenExport(env) {
  const out = [];
  for (const l of await labeledSessions(env, { limit: 500 })) {
    try {
      const snap = await (await env.ARENA.get(env.ARENA.idFromName(l.session_id)).fetch("https://do/state")).json();
      if (!snap.spec) continue;
      out.push({ session_id: l.session_id, spec: snap.spec, summary: snap.summary, events: await sessionEvents(env, l.session_id), human: l.scores, rater: l.rater, note: l.note });
    } catch { /* purged */ }
  }
  return out;
}
