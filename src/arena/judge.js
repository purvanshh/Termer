// The trajectory judge (PRD §8.2). Pipeline:
//
//   features (deterministic) → G0 check → retrieve rubric clauses (hybrid RRF) → compact the log
//   → LLM judge with structured output → faithfulness check on every citation → gates
//
// Determinism: the models used here don't take a temperature, so "same input ⇒ same scores"
// is enforced by memoising on input_hash = sha256(rubric hash + model + judge input). The caller
// stores results by input_hash and reuses them (replay re-judges only when something changed).

import { computeFeatures, featureSummary } from "./features.js";
import { heuristicJudge } from "./heuristic.js";
import { applyGates } from "./gates.js";
import { retrieveClauses, trajectoryQuery } from "./retrieval.js";
import { DIMENSIONS, anchorsText, judgeInstructions, rubricHash, DEFAULT_WEIGHTS } from "./rubric.js";
import { judgeSpec } from "./spec.js";
import { neutralize } from "./guard.js";
import { sha256, clip, stableStringify } from "./util.js";

export const JUDGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["dimensions", "flags", "confidence", "summary"],
  properties: {
    dimensions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["dimension", "score", "rationale", "citations"],
        properties: {
          dimension: { type: "string", enum: DIMENSIONS },
          score: { type: ["integer", "null"] },
          rationale: { type: "string" },
          citations: { type: "array", items: { type: "object", additionalProperties: false, required: ["seq", "evidence"],
            properties: { seq: { type: "integer" }, evidence: { type: "string" } } } },
        },
      },
    },
    flags: { type: "array", items: { type: "string" } },
    confidence: { type: "number" },
    summary: { type: "string" },
  },
};

// Renders the command log for the judge. Repeated identical (command, output) pairs are
// compacted; the full log stays in storage for human replay and re-judging.
export function renderLog(events, { maxChars = 60000 } = {}) {
  const ev = events.filter((e) => e.type !== "quit").sort((a, b) => a.seq - b.seq);
  const lines = [];
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    let j = i;
    while (j + 1 < ev.length && ev[j + 1].content === e.content && ev[j + 1].output === e.output) j++;
    const label = j > i ? `#${e.seq}–${ev[j].seq} (repeated ${j - i + 1}×)` : `#${e.seq}`;
    const meta = e.type === "submit" ? ` [submit: ${e.meta?.passed ? "PASS" : "FAIL"}]` : e.state_changed ? " [state changed]" : "";
    const content = e.type === "ask" ? String(e.content) : String(e.content).split("\n").length > 1 ? String(e.content).split("\n")[0] + `\n  (+ ${String(e.content).split("\n").length - 1} lines written)\n  ` + clip(String(e.content).split("\n").slice(1).join("\n  "), 600) : String(e.content);
    const out = e.type === "ask" ? clip(e.meta?.response || e.output, 1200) : clip(e.output, 700);
    lines.push(`${label}${meta} $ ${content}\n${out ? out.split("\n").map((l) => "  " + l).join("\n") : "  (no output)"}`);
    i = j;
  }
  let text = lines.join("\n");
  if (text.length > maxChars) {
    // Keep the beginning and the end; the middle is summarised (tracked as a lost-in-the-middle risk).
    const head = text.slice(0, maxChars * 0.45);
    const tail = text.slice(-maxChars * 0.45);
    text = `${head}\n… [${text.length - head.length - tail.length} characters of the middle of the log omitted] …\n${tail}`;
  }
  return text;
}

function nonce(seed) {
  return seed.slice(0, 12);
}

export async function buildJudgeInput({ spec, events, features, clauses, version }) {
  const log = neutralize(renderLog(events));
  const expl = features.explanation ? neutralize(features.explanation) : null;
  const id = nonce(await sha256(log + (expl || "")));
  const content = [
    `## Challenge (server-side truth, not shown to the candidate)\n${JSON.stringify(judgeSpec(spec), null, 1)}`,
    `## Retrieved rubric guidance\n${clauses.map((c) => `- [${c.id}] (${c.dims.join(", ")}) ${c.text}`).join("\n")}`,
    `## Deterministic features (computed from the log; reliable)\n${JSON.stringify(featureSummary(features), null, 1)}`,
    `## Command log (seq numbers are what you cite)\n<candidate_data id="${id}">\n${log}\n</candidate_data id="${id}">`,
    `## Candidate's root-cause explanation\n${expl ? `<candidate_data id="${id}">\n${expl}\n</candidate_data id="${id}">` : "(none written)"}`,
    `Score all six dimensions. delegation_quality must be null ${features.asks.length ? "only if ask was never used (it was used here)" : "(ask was never used)"}.`,
  ].join("\n\n");
  const system = [
    { type: "text", text: judgeInstructions(version.addendum) + "\n\n## Anchors\n" + anchorsText(), cache_control: { type: "ephemeral" } },
  ];
  return { system, content };
}

// Checks every citation against the log. A score whose citations don't exist is unfaithful:
// it is replaced by the heuristic score and the session goes to a human.
export function checkFaithfulness(dims, events, heuristic) {
  const seqs = new Set(events.map((e) => e.seq));
  const scores = {};
  const rationale = [];
  const unfaithful = [];
  let valid = 0, total = 0;
  for (const d of DIMENSIONS) {
    const j = dims.find((x) => x.dimension === d);
    let score = j?.score ?? null;
    if (score !== null && (!Number.isInteger(score) || score < 1 || score > 5)) score = null;
    const cites = (j?.citations || []).filter((c) => { total++; const ok = seqs.has(c.seq); if (ok) valid++; return ok; });
    if (score !== null && cites.length === 0) {
      unfaithful.push(d);
      score = heuristic.scores[d].score;
      rationale.push({ dimension: d, score, seq: heuristic.scores[d].citations[0]?.seq ?? null, evidence: `[heuristic fallback: judge citation missing or invalid] ${heuristic.scores[d].citations[0]?.evidence || ""}`.trim() });
    } else {
      for (const c of cites.slice(0, 3)) rationale.push({ dimension: d, score, seq: c.seq, evidence: clip(c.evidence, 300) });
      if (!cites.length) rationale.push({ dimension: d, score, seq: null, evidence: clip(j?.rationale || "not applicable", 300) });
    }
    scores[d] = score;
  }
  return { scores, rationale, unfaithful, faithfulness: total ? Math.round((valid / total) * 100) / 100 : 1 };
}

// version: { id, clauses, addendum, weights }
export async function judgeSession({ llm, env, spec, events, summary, version, weights, cached }) {
  const features = computeFeatures(events, spec, summary);
  features.explanation_seq = events.filter((e) => e.type === "explain").at(-1)?.seq || null;
  const w = weights || version.weights || DEFAULT_WEIGHTS;
  const rubric_hash = await rubricHash(version);
  const base = { judge_version: version.id, rubric_hash, features };

  if (!features.passed) {
    const g = applyGates({}, features, { weights: w });
    return { ...base, ...g, rationale: [], flags: [], confidence: 1, judge: "gate", cost_usd: 0, model: null, input_hash: null };
  }

  const heuristic = heuristicJudge(features);
  const { clauses, dense } = await retrieveClauses(version.clauses, trajectoryQuery(spec, features), { env });
  const { system, content } = await buildJudgeInput({ spec, events, features, clauses, version });
  const model = llm.model("judge");
  const input_hash = await sha256(stableStringify({ rubric_hash, model: llm.mode === "mock" ? "mock" : model, content }));

  let dims, flags = [], confidence = heuristic.confidence, cost = 0, usedModel = null, judge = "llm", judgeUnavailable = false, summaryText = "";
  // Memoised: the same trajectory under the same rubric and model gets the same scores.
  const prior = cached ? await cached(input_hash) : null;
  if (prior?.raw_scores && prior.judge !== "heuristic") {
    const g = applyGates(prior.raw_scores, features, { weights: w, confidence: prior.confidence ?? 1 });
    return { ...base, ...g, rationale: prior.rationale || [], flags: prior.flags || [], confidence: prior.confidence, judge: prior.judge, faithfulness: prior.faithfulness,
      summary: prior.summary, retrieved: clauses.map((c) => c.id), dense_retrieval: dense, cost_usd: 0, model: prior.model, input_hash, cached: true,
      heuristic_scores: Object.fromEntries(DIMENSIONS.map((d) => [d, heuristic.scores[d].score])) };
  }
  try {
    const r = await llm.call({
      tier: "judge", system, messages: [{ role: "user", content }], schema: JUDGE_SCHEMA, maxTokens: 16000,
      mock: () => ({ json: {
        dimensions: DIMENSIONS.map((d) => ({ dimension: d, score: heuristic.scores[d].score, rationale: "heuristic (mock mode)", citations: heuristic.scores[d].citations })),
        flags: [], confidence: heuristic.confidence, summary: "Scored by the heuristic judge (mock mode: no API key configured).",
      } }),
    });
    dims = r.json.dimensions;
    flags = (r.json.flags || []).map((x) => clip(x, 80)).slice(0, 10);
    confidence = Math.max(0, Math.min(1, Number(r.json.confidence) || 0));
    summaryText = clip(r.json.summary, 600);
    cost = r.cost_usd;
    usedModel = r.model;
    if (r.mock) judge = "heuristic";
  } catch (e) {
    judgeUnavailable = true;
    judge = "heuristic";
    flags.push(`JUDGE_UNAVAILABLE: ${e.code || "error"}`);
    dims = DIMENSIONS.map((d) => ({ dimension: d, score: heuristic.scores[d].score, citations: heuristic.scores[d].citations, rationale: "heuristic fallback" }));
  }

  const { scores, rationale, unfaithful, faithfulness } = checkFaithfulness(dims, events, heuristic);
  if (!features.asks.length) scores.delegation_quality = null;
  if (unfaithful.length) flags.push(`unfaithful_citations: ${unfaithful.join(",")}`);
  const g = applyGates(scores, features, { weights: w, unfaithful, confidence, judgeUnavailable });
  return {
    ...base, ...g, rationale, flags, confidence, judge, faithfulness, summary: summaryText,
    retrieved: clauses.map((c) => c.id), dense_retrieval: dense, cost_usd: cost, model: usedModel, input_hash,
    heuristic_scores: Object.fromEntries(DIMENSIONS.map((d) => [d, heuristic.scores[d].score])),
  };
}
