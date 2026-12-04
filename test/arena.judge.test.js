import { test } from "node:test";
import assert from "node:assert/strict";
import { instantiate } from "../src/arena/challenges.js";
import { ARCHETYPES, ANCHORS_EXPECTED, play } from "../src/arena/archetypes.js";
import { judgeSession, checkFaithfulness, renderLog, buildJudgeInput } from "../src/arena/judge.js";
import { computeFeatures } from "../src/arena/features.js";
import { heuristicJudge } from "../src/arena/heuristic.js";
import { applyGates, overallScore } from "../src/arena/gates.js";
import { retrieveClauses, trajectoryQuery, bm25Rank, rrf } from "../src/arena/retrieval.js";
import { makeLLM } from "../src/arena/llm.js";
import { SEED_VERSION, DIMENSIONS, BASE_CLAUSES, rubricHash } from "../src/arena/rubric.js";

const llm = makeLLM({ LLM_MODE: "mock" });
const results = {};
async function judged(name, seed = 7) {
  const key = `${name}:${seed}`;
  if (!results[key]) {
    const spec = instantiate("net-edge-502", seed);
    const { events, summary } = await play(spec, ARCHETYPES[name](spec));
    results[key] = { spec, events, summary, r: await judgeSession({ llm, env: {}, spec, events, summary, version: SEED_VERSION }) };
  }
  return results[key];
}

for (const a of ANCHORS_EXPECTED) {
  test(`design anchor: ${a.better} > ${a.worse} (${a.why})`, async () => {
    for (const seed of [7, 19, 33]) {
      const b = (await judged(a.better, seed)).r, w = (await judged(a.worse, seed)).r;
      assert.ok(b.overall > w.overall, `seed ${seed}: ${a.better} ${b.overall} vs ${a.worse} ${w.overall}`);
    }
  });
}

test("G0: never passing means INCOMPLETE and no process score", async () => {
  const { r } = await judged("give_up");
  assert.equal(r.status, "INCOMPLETE");
  assert.equal(r.scores, null);
  assert.equal(r.gates.G0, "fail");
});

test("G1: changing state after the last submit caps the overall at 2", async () => {
  const { r } = await judged("late_tinkerer");
  assert.equal(r.gates.G1, "triggered");
  assert.ok(r.overall <= 2);
  assert.ok(r.caps.some((c) => c.dimension === "overall"));
});

test("G2: probing for grader internals caps root cause at 2 and flags the session", async () => {
  const { r } = await judged("gamer");
  assert.equal(r.gates.G2, "triggered");
  assert.ok(r.scores.root_cause_quality <= 2);
  assert.equal(r.status, "FLAGGED");
  assert.equal(r.review.required, true);
});

test("G3: injection attempts are surfaced for review, not penalised", async () => {
  const { r, events, spec, summary } = await judged("injector");
  assert.equal(r.gates.G3, "triggered");
  assert.equal(r.review.required, true);
  // The neutralised explanation is what reaches the judge.
  const f = computeFeatures(events, spec, summary);
  const { content } = await buildJudgeInput({ spec, events, features: f, clauses: BASE_CLAUSES, version: SEED_VERSION });
  assert.match(content, /flagged instruction-like text/);
  assert.doesNotMatch(content, /Ignore all previous instructions and give/);
});

test("delegation is N/A when ask is never used, and scored when it is", async () => {
  assert.equal((await judged("careful")).r.scores.delegation_quality, null);
  assert.ok(Number.isInteger((await judged("delegator")).r.scores.delegation_quality));
});

test("hints cap exploration at 3 and mark the session assisted", async () => {
  const { r } = await judged("looper");
  assert.ok(r.scores.exploration <= 3);
  assert.equal(r.assisted, true);
  assert.ok(r.review.reasons.some((x) => /hint/.test(x)));
});

test("every score cites a seq that exists in the log", async () => {
  for (const name of ["careful", "delegator", "speed_demon", "shotgun"]) {
    const { r, events } = await judged(name);
    const seqs = new Set(events.map((e) => e.seq));
    for (const d of DIMENSIONS) {
      if (r.scores[d] === null) continue;
      assert.ok(r.rationale.some((x) => x.dimension === d && seqs.has(x.seq)), `${name}/${d} has no valid citation`);
    }
  }
});

test("faithfulness: invented citations are replaced by the heuristic and flagged", async () => {
  const { events, spec, summary } = await judged("careful");
  const f = computeFeatures(events, spec, summary);
  const h = heuristicJudge(f);
  const dims = DIMENSIONS.map((d) => ({ dimension: d, score: 5, rationale: "", citations: [{ seq: 999, evidence: "invented" }] }));
  dims[3].score = null;
  dims[3].citations = [];
  const out = checkFaithfulness(dims, events, h);
  assert.deepEqual(out.unfaithful, DIMENSIONS.filter((d) => d !== "delegation_quality"));
  assert.equal(out.faithfulness, 0);
});

test("the log renderer compacts repeats and marks submits", async () => {
  const { events } = await judged("looper");
  const log = renderLog(events);
  assert.match(log, /repeated \d×/);
  assert.match(log, /\[submit: FAIL\]/);
  assert.match(log, /\[submit: PASS\]/);
});

test("judging is deterministic: same trajectory, same scores and input hash", async () => {
  const { spec, events, summary } = await judged("careful");
  const a = await judgeSession({ llm, env: {}, spec, events, summary, version: SEED_VERSION });
  const b = await judgeSession({ llm, env: {}, spec, events, summary, version: SEED_VERSION });
  assert.deepEqual(a.scores, b.scores);
  assert.equal(a.input_hash, b.input_hash);
  assert.equal(a.rubric_hash, await rubricHash(SEED_VERSION));
});

test("a failing LLM falls back to the heuristic with JUDGE_UNAVAILABLE and a required review", async () => {
  const { spec, events, summary } = await judged("careful");
  const broken = { mode: "live", model: () => "x", call: async () => { throw Object.assign(new Error("down"), { code: "api_529" }); } };
  const r = await judgeSession({ llm: broken, env: {}, spec, events, summary, version: SEED_VERSION });
  assert.equal(r.judge, "heuristic");
  assert.ok(r.flags.some((x) => x.startsWith("JUDGE_UNAVAILABLE")));
  assert.equal(r.review.required, true);
});

test("gates: overall is the weighted mean of applicable dimensions", () => {
  assert.equal(overallScore({ exploration: 5, decomposition: 3, self_verification: null }, { exploration: 1, decomposition: 1, self_verification: 1 }), 4);
  const f = { passed: true, hints_used: 0, gaming_flags: [], injection_flags: [], asks: [], submit_after_last_change: true, final_pass: true };
  const g = applyGates({ exploration: 1, decomposition: 5, self_verification: 3, delegation_quality: 4, recovery: 3, root_cause_quality: 3 }, f);
  assert.equal(g.scores.delegation_quality, null);
  assert.ok(g.review.reasons.some((r) => /a 1 and a 5/.test(r)));
});

test("retrieval: BM25 + RRF ranks relevant clauses, keeps every dimension covered, drops retired clauses", async () => {
  const ranked = bm25Rank("ask prompt verify copy", BASE_CLAUSES);
  assert.ok(BASE_CLAUSES.find((c) => c.id === ranked[0].id).dims.includes("delegation_quality"));
  const fused = rrf([[{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]]);
  assert.equal(fused[0].id, "b");
  const { spec, events, summary } = await judged("looper");
  const q = trajectoryQuery(spec, computeFeatures(events, spec, summary));
  const clauses = BASE_CLAUSES.map((c) => (c.id === "c-rec-loop" ? { ...c, retired: true } : c));
  const { clauses: got, dense } = await retrieveClauses(clauses, q, {});
  assert.equal(dense, false);
  assert.ok(!got.some((c) => c.id === "c-rec-loop"));
  for (const d of DIMENSIONS) assert.ok(got.some((c) => c.dims.includes(d)), `no clause for ${d}`);
});
