import { test } from "node:test";
import assert from "node:assert/strict";
import { weightedKappa, kappaReport, compareReports } from "../src/arena/kappa.js";
import { applyChanges, biasProposal } from "../src/arena/improver.js";
import { update, expected, outcomeOf, pickForPractice, pickForRole, initialChallengeRating } from "../src/arena/elo.js";
import { BASE_CLAUSES, DIMENSIONS } from "../src/arena/rubric.js";
import { costOf, makeLLM } from "../src/arena/llm.js";

test("quadratic-weighted kappa: perfect, chance, known value", () => {
  assert.equal(weightedKappa([1, 2, 3, 4, 5], [1, 2, 3, 4, 5]), 1);
  assert.ok(weightedKappa([1, 2, 3, 4, 5], [5, 4, 3, 2, 1]) < 0);
  // Hand-checked example: one rater is one point off on two of six items.
  const k = weightedKappa([1, 2, 3, 3, 4, 5], [1, 2, 3, 4, 4, 4]);
  assert.ok(k > 0.85 && k < 0.95, String(k));
  assert.equal(weightedKappa([3], [3]), null, "too few pairs");
  assert.equal(weightedKappa([3, null, 4], [3, 2, undefined]), null);
});

test("kappa report: per dimension, bias sign, primary minimum", () => {
  const rows = Array.from({ length: 8 }, (_, i) => {
    const v = (i % 5) + 1;
    const judge = Object.fromEntries(DIMENSIONS.map((d) => [d, d === "recovery" ? Math.min(5, v + 1) : v]));
    return { judge, human: Object.fromEntries(DIMENSIONS.map((d) => [d, v])) };
  });
  const r = kappaReport(rows);
  assert.equal(r.per_dimension.exploration.kappa, 1);
  assert.ok(r.per_dimension.recovery.bias > 0, "judge scores recovery higher than humans");
  assert.equal(r.primary_min, 1);
  assert.equal(r.n_sessions, 8);
});

test("the CI gate: regressions block, gains promote", () => {
  const mk = (overall, per) => ({ overall, per_dimension: Object.fromEntries(DIMENSIONS.map((d) => [d, { kappa: per[d] ?? overall }])) });
  const base = mk(0.72, {});
  assert.equal(compareReports(mk(0.76, {}), base).promotable, true);
  const reg = compareReports(mk(0.76, { recovery: 0.6 }), base);
  assert.equal(reg.regression, true);
  assert.equal(reg.promotable, false);
  assert.equal(compareReports(mk(0.73, {}), base).promotable, false, "a +0.01 gain isn't enough");
});

test("improver: applies at most 5 clause changes and never edits the always-on clauses' retirement", () => {
  const changes = [
    { op: "add", clause_id: null, dims: ["recovery"], text: "New guidance", tags: ["x"] },
    { op: "edit", clause_id: "c-exp-logs", dims: [], text: "Edited text", tags: [] },
    { op: "retire", clause_id: "c-exp-ls-only", dims: [], text: null, tags: [] },
    { op: "retire", clause_id: "c-gen-evidence", dims: [], text: null, tags: [] },
    { op: "add", clause_id: null, dims: [], text: "Fifth", tags: [] },
    { op: "add", clause_id: null, dims: [], text: "Sixth is dropped", tags: [] },
  ];
  const { clauses, applied } = applyChanges(BASE_CLAUSES, changes);
  assert.equal(applied.length, 4);
  assert.equal(clauses.find((c) => c.id === "c-exp-logs").text, "Edited text");
  assert.equal(clauses.find((c) => c.id === "c-exp-ls-only").retired, true);
  assert.ok(!clauses.find((c) => c.id === "c-gen-evidence").retired);
  assert.ok(!clauses.some((c) => c.text === "Sixth is dropped"));
  assert.equal(BASE_CLAUSES.find((c) => c.id === "c-exp-logs").text !== "Edited text", true, "the original is untouched");
});

test("improver: bias proposal targets the most biased dimension", () => {
  const per = Object.fromEntries(DIMENSIONS.map((d) => [d, { kappa: 0.8, n: 10, bias: 0 }]));
  per.recovery = { kappa: 0.4, n: 10, bias: 1.2 };
  const p = biasProposal({ per_dimension: per });
  assert.deepEqual(p.changes[0].dims, ["recovery"]);
  assert.match(p.changes[0].text, /lower/);
  assert.equal(biasProposal({ per_dimension: Object.fromEntries(DIMENSIONS.map((d) => [d, { n: 10, bias: 0.1 }])) }), null);
});

test("elo: ratings move toward outcomes and stay zero-sum", () => {
  assert.equal(expected(1000, 1000), 0.5);
  const u = update(1000, 1000, 1);
  assert.ok(u.candidate > 1000 && u.challenge < 1000);
  assert.equal(u.candidate - 1000, 1000 - u.challenge);
  assert.equal(outcomeOf({ passed: true, hints_used: 1 }), 0.6);
  assert.equal(outcomeOf({ passed: false }), 0);
  assert.equal(initialChallengeRating(3), 1150);
});

test("elo: practice picks the weakest class near a stretch rating; roles rotate least-played", () => {
  const ch = [
    { id: "a", fault_class: "networking", rating: 1000, plays: 3 },
    { id: "b", fault_class: "networking", rating: 1200, plays: 0 },
    { id: "c", fault_class: "process", rating: 1050, plays: 9 },
  ];
  assert.equal(pickForPractice(ch, { networking: { rating: 1150 }, process: { rating: 900 } }).id, "c");
  assert.equal(pickForPractice(ch, { networking: { rating: 1150 } }).id, "c", "untried class first");
  assert.equal(pickForPractice(ch, { process: { rating: 1300 }, networking: { rating: 1160 } }).id, "b");
  assert.equal(pickForRole(ch, { fault_classes: ["networking"], difficulty: 2 }).id, "a");
});

test("llm: cost accounting and mock mode", async () => {
  assert.equal(costOf("claude-opus-5-5", { input_tokens: 1_000_000, output_tokens: 0 }), 4);
  assert.equal(costOf("claude-haiku-5-5", { input_tokens: 0, output_tokens: 1_000_000 }), 0.5);
  const llm = makeLLM({});
  assert.equal(llm.mode, "mock");
  assert.equal(llm.model("judge"), "claude-opus-5-5");
  assert.equal(makeLLM({ MODEL_JUDGE: "claude-sonnet-5-5" }).model("judge"), "claude-sonnet-5-5");
  const r = await llm.call({ tier: "ask", mock: () => ({ text: "hi" }) });
  assert.equal(r.text, "hi");
  assert.equal(r.cost_usd, 0);
});
