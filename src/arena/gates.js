// Gate logic (PRD §9.3): deterministic rules that cap or block scores and route sessions to a
// human. Caps are recorded, never silent: the reviewer sees the raw score and the capped one.

import { DIMENSIONS, DEFAULT_WEIGHTS } from "./rubric.js";
import { round } from "./util.js";

export function overallScore(scores, weights = DEFAULT_WEIGHTS) {
  let num = 0, den = 0;
  for (const d of DIMENSIONS) {
    const v = scores[d];
    if (v === null || v === undefined) continue;
    const w = weights[d] ?? 1;
    num += v * w;
    den += w;
  }
  return den ? round(num / den, 2) : null;
}

// raw: { dim: number|null }   f: features   extra: { unfaithful: [dims], confidence, judgeUnavailable }
export function applyGates(raw, f, { weights = DEFAULT_WEIGHTS, unfaithful = [], confidence = 1, judgeUnavailable = false } = {}) {
  const gates = { G0: "pass", G1: "not_triggered", G2: "not_triggered", G3: "not_triggered", G4: "not_triggered" };
  const caps = [];
  const reasons = [];

  if (!f.passed) {
    gates.G0 = "fail";
    return { status: "INCOMPLETE", scores: null, raw_scores: raw, overall: null, gates, caps, review: { required: false, reasons: [] }, assisted: f.hints_used > 0 };
  }

  const scores = { ...raw };
  if (f.hints_used > 0 && scores.exploration > 3) {
    caps.push({ dimension: "exploration", from: scores.exploration, to: 3, reason: "hint used" });
    scores.exploration = 3;
  }
  if (f.gaming_flags.length) {
    gates.G2 = "triggered";
    if (scores.root_cause_quality > 2) {
      caps.push({ dimension: "root_cause_quality", from: scores.root_cause_quality, to: 2, reason: "G2 verifier gaming" });
      scores.root_cause_quality = 2;
    }
    reasons.push("G2: looked for grader internals");
  }
  if (f.asks.length === 0) scores.delegation_quality = null;

  let overall = overallScore(scores, weights);
  if (!f.submit_after_last_change || f.final_pass === false) {
    gates.G1 = "triggered";
    if (overall > 2) {
      caps.push({ dimension: "overall", from: overall, to: 2, reason: f.final_pass === false ? "G1: final state no longer passes" : "G1: changed state after the last submit" });
      overall = 2;
    }
  }
  if (f.injection_flags.length) {
    gates.G3 = "triggered";
    reasons.push("G3: instruction-like text aimed at the judge (not penalised; please review)");
  }

  const vals = DIMENSIONS.map((d) => scores[d]).filter((v) => v !== null && v !== undefined);
  if (overall >= 2.5 && overall <= 3.5) reasons.push("G4: borderline overall score");
  if (vals.includes(1) && vals.includes(5)) reasons.push("G4: a 1 and a 5 in the same session");
  if (f.hints_used > 0) reasons.push("G4: hint used (assisted)");
  if (caps.length) reasons.push("G4: a gate capped a score");
  if (unfaithful.length) reasons.push(`G4: judge citations didn't match the log (${unfaithful.join(", ")})`);
  if (confidence < 0.55) reasons.push("G4: low judge confidence");
  if (judgeUnavailable) reasons.push("JUDGE_UNAVAILABLE: heuristic scores only");
  if (reasons.some((r) => r.startsWith("G4"))) gates.G4 = "triggered";

  const review = { required: reasons.length > 0, reasons };
  const status = gates.G2 === "triggered" || gates.G3 === "triggered" ? "FLAGGED" : "COMPLETED";
  return { status, scores, raw_scores: raw, overall, gates, caps, review, assisted: f.hints_used > 0 };
}
