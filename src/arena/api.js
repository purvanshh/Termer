// Candidate-facing arena API.
//
//   GET  /arena/pow              → "<nonce> <digits>"  proof-of-work puzzle (stateless, HMAC-signed)
//   POST /arena/session          → "SESSION <id> <token>\n<welcome>"  creates (or resumes, by idempotency key) a session
//   POST /arena/s/:id/cmd        → command output (200), or the receipt when the session ends (410)
//   GET  /arena/report/:id?t=    → a practice session's personal report (plain text)

import config from "../../termer.config.js";
import { rules, checks } from "../render.js";
import { makeValidator } from "../validate.js";
import { arenaSettings } from "./settings.js";
import { ensureSeeded, liveChallenges, getChallenge, getRole, getCandidate, upsertCandidate, latestJudgeResult, row, now, J } from "./db.js";
import { instantiate } from "./challenges.js";
import { pickForPractice, pickForRole } from "./elo.js";
import { DIMENSIONS, LABELS } from "./rubric.js";
import { sha256, uuid, clip } from "./util.js";
import { byokAllowed, checkKey, looksLikeKey } from "./byok.js";

const RULES = rules(config);
const EMAIL_KEY = Object.keys(RULES).find((k) => RULES[k].kind === "email");
const validate = makeValidator(RULES, checks(config));

export function text(body, status = 200, headers = {}) {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...headers } });
}

export async function hmac(env, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`${env.TERMER_SECRET}:termer`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const sessionToken = async (env, sid) => (await hmac(env, `session:${sid}`)).slice(0, 40);
export const reportToken = async (env, sid) => (await hmac(env, `report:${sid}`)).slice(0, 24);

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function rateLimit(env, key, limit, windowSec) {
  const t = Math.floor(Date.now() / 1000);
  const r = await env.DB.prepare(`INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN rate_limits.window_start < ? THEN 1 ELSE rate_limits.count + 1 END,
      window_start = CASE WHEN rate_limits.window_start < ? THEN ? ELSE rate_limits.window_start END
    RETURNING count`).bind(key, t, t - windowSec, t - windowSec, t).first();
  return (r?.count ?? 1) <= limit;
}

async function powPuzzle(env, settings) {
  const ts = Math.floor(Date.now() / 1000).toString(36);
  return `${ts}.${(await hmac(env, `pow:${ts}`)).slice(0, 16)} ${settings.powDigits}`;
}

async function powValid(env, settings, pow) {
  if (!settings.powDigits) return true;
  const m = String(pow || "").match(/^([0-9a-z]+)\.([0-9a-f]{16}):(\d{1,7})$/);
  if (!m) return false;
  const [, ts, sig, n] = m;
  if (!safeEqual((await hmac(env, `pow:${ts}`)).slice(0, 16), sig)) return false;
  const age = Date.now() / 1000 - parseInt(ts, 36);
  if (age < 0 || age > 600) return false;
  return (await sha256(`${ts}.${sig}:${n}`)).startsWith("0".repeat(settings.powDigits));
}

const stubFor = (env, sid) => env.ARENA.get(env.ARENA.idFromName(sid));

export async function handleArena(request, env, ctx, url) {
  const settings = arenaSettings(config, env);
  if (!env.TERMER_SECRET || !env.DB || !env.ARENA) {
    return text("Termer isn't fully set up yet (TERMER_SECRET, the D1 database and the Durable Object binding are required).\n", 503);
  }
  await ensureSeeded(env, settings);
  const p = url.pathname;

  if (request.method === "GET" && p === "/arena/pow") return text(await powPuzzle(env, settings));
  if (request.method === "POST" && p === "/arena/session") return createSession(request, env, url, settings);

  let m = p.match(/^\/arena\/s\/([0-9a-f-]{36})\/cmd$/);
  if (m && request.method === "POST") return command(request, env, m[1]);

  m = p.match(/^\/arena\/report\/([0-9a-f-]{36})$/);
  if (m && request.method === "GET") return report(env, m[1], url.searchParams.get("t") || "", settings);

  return text("Not found.\n", 404);
}

async function createSession(request, env, url, settings) {
  let form;
  try { form = await request.formData(); } catch { return text("That request wasn't in the format we expect.\n", 400); }
  const get = (k) => String(form.get(k) ?? "").trim();
  const mode = get("mode") === "practice" ? "practice" : "hiring";
  if (mode === "practice" && !settings.practice) return text("Practice mode is off on this deployment.\n", 403);
  if (get("consent") !== "1") return text("A session needs your consent first.\n", 400);

  const idem = clip(get("idem"), 80);
  if (idem) {
    const existing = await env.DB.prepare(`SELECT id FROM sessions WHERE idempotency_key = ?`).bind(idem).first();
    if (existing) {
      const r = await stubFor(env, existing.id).fetch("https://do/init", { method: "POST", body: JSON.stringify({}) });
      const j = await r.json();
      return text(`SESSION ${existing.id} ${await sessionToken(env, existing.id)}\n${j.welcome || ""}\n`);
    }
  }

  if (!(await powValid(env, settings, get("pow")))) return text("The session check didn't pass. Run the command again to get a fresh one.\n", 403);
  const ip = request.headers.get("cf-connecting-ip") || "local";
  const ipHash = (await sha256(`${ip}:${env.TERMER_SECRET}`)).slice(0, 24);
  if (!(await rateLimit(env, `sess:${ipHash}`, settings.sessionsPerHourPerIp, 3600))) {
    return text(`There have been ${settings.sessionsPerHourPerIp} sessions from your network in the last hour, which is our limit. Try again later.\n`, 429);
  }

  const answers = {};
  for (const k of Object.keys(RULES)) answers[k] = get(k);
  if (mode === "hiring") {
    const problem = validate(answers);
    if (problem) return text(problem + "\n", 422);
  } else if (answers[EMAIL_KEY] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answers[EMAIL_KEY])) {
    return text("That email doesn't look valid. Leave it empty to stay anonymous.\n", 422);
  }

  const roleId = /^[a-z][a-z0-9-]{0,30}$/.test(get("role")) ? get("role") : settings.defaultRole;
  const role = (await getRole(env, roleId)) || (await getRole(env, settings.defaultRole));
  if (!role) return text(`No such role: ${roleId}.\n`, 404);

  const email = (answers[EMAIL_KEY] || "").toLowerCase();
  const candidateId = email ? (await sha256(`candidate:${email}`)).slice(0, 32) : null;
  if (candidateId) {
    if (mode === "hiring") {
      const prior = await env.DB.prepare(`SELECT id, status FROM sessions WHERE candidate_id = ? AND role_id = ? AND mode = 'hiring' ORDER BY created_at DESC LIMIT 1`).bind(candidateId, role.id).first();
      if (prior?.status === "ACTIVE") {
        // Resume: a dropped terminal shouldn't cost anyone their attempt.
        const r = await stubFor(env, prior.id).fetch("https://do/init", { method: "POST", body: JSON.stringify({}) });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.resumed) {
          return text(`SESSION ${prior.id} ${await sessionToken(env, prior.id)}\nWelcome back: this is the session you started earlier, exactly as you left it (type history to see your commands).\n\n${j.welcome}\n`);
        }
      }
      if (prior) return text("You've already taken the challenge for this role, and we accept one attempt per person. A human reviews every session; we'll be in touch.\n", 409);
    }
    await upsertCandidate(env, { id: candidateId, email, name: answers.name || null });
  }

  const live = (await liveChallenges(env)).filter((c) => (role.fault_classes || []).includes(c.fault_class));
  let pick;
  if (mode === "practice") {
    const cand = candidateId ? await getCandidate(env, candidateId) : null;
    pick = pickForPractice(live, cand?.skill || {});
  } else pick = pickForRole(live, role);
  if (!pick) pick = (await liveChallenges(env))[0];
  if (!pick) return text("No challenges are live right now. Please try again later.\n", 503);

  const seed = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000_000;
  let spec;
  if (pick.template_id) spec = instantiate(pick.template_id, seed);
  else spec = (await getChallenge(env, pick.id)).spec;

  // Bring your own key: only the Durable Object ever sees it; D1 and the logs get where the AI came from
  let byok = null, ai = env.LLM_MODE !== "mock" && env.ANTHROPIC_API_KEY ? "operator" : "deterministic", aiNote = "";
  const offered = String(form.get("api_key") ?? "").trim();
  if (offered && byokAllowed(env, settings)) {
    if (!looksLikeKey(offered)) aiNote = "shape";
    else if ((await checkKey(offered)) === "rejected") aiNote = "rejected";
    else { byok = offered; ai = "byok"; }
  }

  const sid = uuid();
  const front = { ai, commands: clip(get("commands"), 1500), eggs: clip(get("eggs"), 200), os: clip(get("os"), 40), term: clip(get("term"), 60),
    cols: Number(get("cols")) || null, seconds_before_start: Number(get("total")) || null, country: request.cf?.country || "" };
  const intake = mode === "hiring" ? answers : email ? { [EMAIL_KEY]: email } : {};
  await env.DB.prepare(`INSERT INTO sessions (id, idempotency_key, mode, candidate_id, role_id, challenge_id, challenge_seed, fault_class, difficulty, status, intake, front, ip_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)`)
    .bind(sid, idem || null, mode, candidateId, role.id, pick.id, seed, spec.fault_class, spec.difficulty, J(intake), J(front), ipHash, now()).run();

  const info = { sid, mode, role_id: role.id, challenge_id: pick.id, candidate_id: candidateId, fault_class: spec.fault_class, difficulty: spec.difficulty,
    origin: url.origin, report_token: await reportToken(env, sid), ai, ai_note: aiNote };
  const r = await stubFor(env, sid).fetch("https://do/init", { method: "POST", body: JSON.stringify({ info, spec, byok }) });
  if (!r.ok) {
    await env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(sid).run(); // compensating action
    return text("Couldn't start a session just now. Please try again in a minute.\n", 503);
  }
  const j = await r.json();
  console.log(JSON.stringify({ evt: "session_created", session_id: sid, mode, role: role.id, challenge: pick.id, fault_class: spec.fault_class, ai }));
  return text(`SESSION ${sid} ${await sessionToken(env, sid)}\n${j.welcome}\n`);
}

async function command(request, env, sid) {
  const auth = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!safeEqual(auth, await sessionToken(env, sid))) return text("This session token isn't valid.\n", 401);
  let form;
  try { form = await request.formData(); } catch { return text("Bad request.\n", 400); }
  const input = String(form.get("input") ?? "").slice(0, 9000);
  const cseq = Number(form.get("cseq")) || null;
  const res = await stubFor(env, sid).fetch("https://do/cmd", { method: "POST", body: JSON.stringify({ input, cseq }) });
  const replayed = res.headers.get("x-termer-replayed");
  return text(await res.text(), res.status, replayed ? { "x-termer-replayed": replayed } : {});
}

async function report(env, sid, token, settings) {
  if (!safeEqual(token, await reportToken(env, sid))) return text("This report link isn't valid.\n", 403);
  const s = row(await env.DB.prepare(`SELECT * FROM sessions WHERE id = ?`).bind(sid).first());
  if (!s) return text("No such session (it may be past the retention window).\n", 404);
  if (s.mode !== "practice") return text("Hiring sessions are reviewed by a human; no automated report is shown.\n", 403);
  if (s.status === "ACTIVE" || s.judge_status === "pending") return text("Still scoring your session. Try again in a minute.\n", 202);
  const j = await latestJudgeResult(env, sid);
  const ch = await getChallenge(env, s.challenge_id);
  const out = [`Termer practice report · ${ch?.title || s.fault_class}`, ""];
  out.push(`Result: ${s.passed ? `PASSED (${s.submits} submit${s.submits === 1 ? "" : "s"}${s.hints_used ? `, ${s.hints_used} hint${s.hints_used === 1 ? "" : "s"}` : ""})` : "not passed"}`);
  if (s.elapsed_minutes) out.push(`Time: ${s.elapsed_minutes} min (context only, never scored)`);
  if (j?.scores) {
    out.push("", "How you worked (1–5):");
    for (const d of DIMENSIONS) {
      const v = j.scores[d];
      const ev = (j.rationale || []).find((r) => r.dimension === d);
      out.push(`  ${LABELS[d].padEnd(20)} ${v === null || v === undefined ? "n/a" : "●".repeat(v) + "○".repeat(5 - v)}  ${ev ? clip(ev.evidence, 90) : ""}`);
    }
    if (j.overall !== null) out.push("", `Overall: ${j.overall} / 5`);
    if (j.summary) out.push("", clip(j.summary, 500));
  } else if (!s.passed) {
    out.push("", "Process scores are only computed once the verifier passes. Diagnosis is the skill: try again.");
  }
  if (s.candidate_id) {
    const c = await getCandidate(env, s.candidate_id);
    const skill = c?.skill || {};
    if (Object.keys(skill).length) {
      out.push("", "Your fault-repair profile (Elo, starts at 1000):");
      for (const [fc, v] of Object.entries(skill)) out.push(`  ${fc.padEnd(12)} ${v.rating}  (${v.plays} session${v.plays === 1 ? "" : "s"})`);
    }
  }
  out.push("", "Next: run the command again and type practice. Difficulty adapts to your results.", "");
  return text(out.join("\n"));
}
