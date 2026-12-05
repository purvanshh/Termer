// What happens after a session closes: a small saga, run from the Durable Object's alarm so it
// survives crashes and retries with backoff. Every step is idempotent.
//
//   flush    copy the command log from DO storage into D1 (INSERT OR IGNORE)
//   judge    score with the active judge version (memoised by input hash), apply gates
//   publish  write the judge result, update the session row, route to the review queue
//   learn    shadow-score with candidate judge versions; update Elo ratings
//
// If the judge keeps failing past the retry budget, the session is published with heuristic
// scores, status JUDGE_UNAVAILABLE, and a required human review. The candidate is never blocked.

import { judgeSession } from "./judge.js";
import { makeLLM } from "./llm.js";
import { finalCheck } from "./session.js";
import { activeJudgeVersion, judgeVersions, insertEvents, insertJudgeResult, cachedJudgeResult, getRole, getCandidate, getChallenge, now, J } from "./db.js";
import { update, outcomeOf, BASE, initialChallengeRating } from "./elo.js";
import { fnv } from "./util.js";

export function summaryOf(state, spec) {
  return {
    loop_events: state.loop.events,
    hints_used: state.hints.used,
    flags: state.flags,
    explanation: state.explanation,
    final_pass: state.passed ? finalCheck(state, spec) : false,
  };
}

// ai: { env, isolated } for the session's own model calls (a candidate's key, src/arena/byok.js); shadow
// scoring passes none, so it always runs on the operator's settings and never spends a candidate's key.
export async function judgeAndStore(env, { sid, info, spec, state, events, settings, forceHeuristic = false, shadow = null, ai = null }) {
  const role = info.role_id ? await getRole(env, info.role_id) : null;
  const version = shadow || (await activeJudgeVersion(env));
  const overBudget = (state.ask.cost_usd || 0) >= settings.sessionBudgetUsd;
  const llm = makeLLM(forceHeuristic || overBudget ? { LLM_MODE: "mock" } : ai?.env || env, { isolated: !!ai?.isolated });
  const r = await judgeSession({
    llm, env, spec, events, summary: summaryOf(state, spec), version, weights: role?.weights || version.weights,
    cached: (h) => cachedJudgeResult(env, h),
  });
  if (overBudget && r.status !== "INCOMPLETE") {
    r.flags.push("JUDGE_DEFERRED: session cost budget exhausted");
    r.review = { required: true, reasons: [...(r.review?.reasons || []), "JUDGE_DEFERRED: cost budget hit, heuristic scores only"] };
  }
  await insertJudgeResult(env, sid, r, { shadow: !!shadow });
  return { result: r, deferred: overBudget };
}

export async function publish(env, { sid, info, state, result, deferred, judgeFailed }) {
  const r = result;
  const judgeStatus = r.status === "INCOMPLETE" ? "skipped" : deferred ? "deferred" : judgeFailed || r.flags.some((f) => f.startsWith("JUDGE_UNAVAILABLE")) ? "unavailable" : "done";
  const reviewRequired = r.review?.required || judgeStatus === "unavailable";
  const costJudge = r.cost_usd || 0;
  await env.DB.prepare(`UPDATE sessions SET status = ?, passed = ?, submits = ?, first_pass_seq = ?, hints_used = ?, ask_count = ?, ask_tokens = ?, cost_ask = ?,
    cost_judge = cost_judge + ?, cost_usd = ? + cost_judge + ?, flags = ?, judge_status = ?, review_status = CASE WHEN review_status = 'reviewed' THEN 'reviewed' ELSE ? END,
    review_reasons = ?, overall = ?, rubric_hash = ?, judge_version = ?, close_reason = ?, elapsed_minutes = ?, closed_at = COALESCE(closed_at, ?) WHERE id = ?`)
    .bind(r.status, state.passed ? 1 : 0, state.submits.length, state.first_pass_seq, state.hints.used, state.ask.count, state.ask.tokens, state.ask.cost_usd,
      costJudge, state.ask.cost_usd, costJudge, J(state.flags), judgeStatus, reviewRequired ? "required" : "none", J(r.review?.reasons || []), r.overall,
      r.rubric_hash, r.judge_version, state.close_reason, r.features?.elapsed_minutes ?? null, now(), sid).run();
  if (env.RESULTS_WEBHOOK_URL) {
    try {
      await fetch(env.RESULTS_WEBHOOK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        event: "session.scored", session_id: sid, mode: info.mode, role_id: info.role_id, status: r.status, passed: state.passed, overall: r.overall,
        scores: r.scores, review_required: reviewRequired, review_reasons: r.review?.reasons || [], judge_version: r.judge_version, rubric_hash: r.rubric_hash,
      }) });
    } catch (e) { console.log(JSON.stringify({ evt: "webhook_failed", error: String(e).slice(0, 200) })); }
  }
  console.log(JSON.stringify({ evt: "session_published", session_id: sid, status: r.status, overall: r.overall, judge: r.judge, review: reviewRequired, cost_usd: costJudge + state.ask.cost_usd }));
}

export async function shadowScore(env, ctx) {
  if (ctx.result.status === "INCOMPLETE") return [];
  const pct = ctx.settings.shadowPercent ?? 10;
  if (parseInt(fnv(ctx.sid), 16) % 100 >= pct) return [];
  const candidates = await judgeVersions(env, ["candidate", "promotable"]);
  const out = [];
  for (const v of candidates.slice(0, 2)) {
    try { out.push((await judgeAndStore(env, { ...ctx, shadow: v, ai: null })).result.judge_version); }
    catch (e) { console.log(JSON.stringify({ evt: "shadow_failed", version: v.id, error: String(e).slice(0, 200) })); }
  }
  return out;
}

export async function learn(env, { info, state }) {
  const ch = await getChallenge(env, info.challenge_id);
  const outcome = outcomeOf({ passed: state.passed, hints_used: state.hints.used });
  const chRating = ch?.rating ?? initialChallengeRating(info.difficulty);
  let candRating = BASE;
  let skill = {};
  if (info.candidate_id) {
    const c = await getCandidate(env, info.candidate_id);
    skill = c?.skill || {};
    candRating = skill[info.fault_class]?.rating ?? BASE;
  }
  const u = update(candRating, chRating, outcome);
  const stmts = [
    env.DB.prepare(`UPDATE challenges SET rating = ?, plays = plays + 1, passes = passes + ?, hinted = hinted + ?, updated_at = ? WHERE id = ?`)
      .bind(u.challenge, state.passed ? 1 : 0, state.hints.used ? 1 : 0, now(), info.challenge_id),
  ];
  if (info.candidate_id) {
    skill[info.fault_class] = { rating: u.candidate, plays: (skill[info.fault_class]?.plays || 0) + 1, last_outcome: outcome };
    stmts.push(env.DB.prepare(`UPDATE candidates SET skill = ?, sessions = sessions + 1 WHERE id = ?`).bind(J(skill), info.candidate_id));
  }
  await env.DB.batch(stmts);
  return u;
}

export async function flush(env, sid, events) {
  await insertEvents(env, sid, events);
}
