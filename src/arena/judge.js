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
