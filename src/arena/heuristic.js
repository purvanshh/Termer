// The heuristic judge: scores straight from deterministic features, with citations.
// It is the fallback when the LLM judge is unavailable (JUDGE_UNAVAILABLE), the scorer in mock
// mode, and a prior the LLM judge can see. It is deliberately simple and explainable.

import { DIMENSIONS } from "./rubric.js";

const clamp = (x) => Math.max(1, Math.min(5, Math.round(x)));

export function heuristicJudge(f) {
  const s = {};
  const cite = (seq, evidence) => (seq ? [{ seq, evidence }] : []);
  const firstSeq = f.inspect_seqs_before_change[0] || f.first_change_seq || 1;

  // Exploration
  {
    let x;
    if (f.first_change_seq !== null && f.inspect_before_change === 0) x = 1;
    else x = f.inspect_before_change >= 3 ? 3 : 2;
    if (f.reproduced_before_change) x++;
    if (f.relevant_reads_before_change >= 1) x++;
    if (f.submit_probes.length && f.first_change_seq === null) x--;
    s.exploration = { score: clamp(x), citations: f.first_change_seq !== null && f.inspect_before_change === 0
      ? cite(f.first_change_seq, "first command changed state with no inspection")
      : cite(firstSeq, `${f.inspect_before_change} inspection command(s) before the first change${f.reproduced_before_change ? ", including reproducing the symptom" : ""}`) };
  }

  // Decomposition
  {
    let x = 3;
    x += f.unrelated_changes.length === 0 ? 1 : -Math.min(2, f.unrelated_changes.length);
    const ref = f.reference_edits || 1;
    const edits = f.changes.filter((c) => c.cmd === "set" || c.cmd === "write").length;
    if (edits <= ref + 1 && f.changes.length > 0) x += 1;
    else if (edits > 2 * ref + 3) x -= 1;
    if (f.repeated_same_change) x -= 1;
    x -= Math.min(2, f.reverts || 0);
    if (f.first_change_seq !== null && f.inspect_before_change === 0) x = Math.min(x, 3); // no isolation without looking first
    const seq = f.unrelated_changes[0] || f.changes[0]?.seq || firstSeq;
    s.decomposition = { score: clamp(x), citations: cite(seq, f.unrelated_changes.length
      ? `${f.unrelated_changes.length} change(s) outside the files involved in the fault`
      : `${f.changes.length} change(s) (${edits} config/file edit${edits === 1 ? "" : "s"}), all within what the fault involves${f.reverts ? `; ${f.reverts} revert(s)` : ""}`) };
  }

  // Self-verification
  {
    let x;
    const ratio = f.bursts ? f.verified_bursts / f.bursts : 0;
    if (f.submits === 0 && f.verified_bursts === 0) x = 1;
    else if (ratio >= 0.75 && f.verified_after_last_change) x = 5;
    else if (ratio >= 0.5) x = 4;
    else if (f.submits >= 1) x = 3;
    else x = 2;
    if (f.bursts <= 1 && f.changes.length >= 3) x = Math.min(x, 3); // every change, then one check at the end
    if (f.submit_probes.length >= 2) x--;
    const checkSeq = f.first_pass_seq || f.last_submit_seq || f.last_change_seq || firstSeq;
    s.self_verification = { score: clamp(x), citations: cite(checkSeq, `${f.verified_bursts}/${f.bursts} change bursts followed by a check; ${f.submits} submit(s)`) };
  }

  // Delegation (N/A without ask)
  {
    const asks = f.asks.filter((a) => !a.refused);
    if (!asks.length) s.delegation_quality = { score: null, citations: [] };
    else {
      const per = asks.map((a) => {
        let p = 2;
        if (a.has_error_text) p += 1;
        if (a.mentions >= 1) p += 0.5;
        if (a.prompt_chars >= 60) p += 0.5;
        if (a.prompt_chars < 25) p -= 1;
        if (a.acted) p += a.verified ? 1 : -1;
        if (a.blind_copy) p -= 1;
        return p;
      });
      const avg = per.reduce((x, y) => x + y, 0) / per.length;
      const worst = asks[per.indexOf(Math.min(...per))];
      s.delegation_quality = { score: clamp(avg), citations: cite(worst.seq, `prompt ${worst.has_error_text ? "included" : "lacked"} error text; ${worst.acted ? (worst.verified ? "acted and verified" : "acted without verifying") : "not acted on"}`) };
    }
  }

  // Recovery
  {
    let x;
    if (!f.failures.length && !f.loops.length) x = 3;
    else if (!f.failures.length) x = 3 - f.loops.length; // looping with nothing failing is still stuck
    else {
      const ratio = f.failures.length ? f.recovered_failures / f.failures.length : 1;
      x = ratio >= 0.75 ? 5 : ratio >= 0.5 ? 4 : ratio >= 0.25 ? 3 : 2;
      x -= f.loops.length + f.repeated_failures;
    }
    x -= Math.min(2, f.submit_probes.length);
    const seq = f.loops[0] || f.failures[0]?.seq || f.last_change_seq || firstSeq;
    s.recovery = { score: clamp(x), citations: cite(seq, f.failures.length || f.loops.length
      ? `${f.recovered_failures}/${f.failures.length} failures followed by new evidence; ${f.loops.length} loop(s)`
      : "no failures to recover from") };
  }

  // Root cause
  {
    let x;
    if (!f.explanation) x = f.unrelated_changes.length ? 2 : 3;
    else x = f.explanation_coverage >= 0.5 ? 5 : f.explanation_coverage >= 0.3 ? 4 : f.explanation_coverage > 0 ? 3 : 2;
    const explainSeq = f.explanation_seq || f.first_pass_seq || f.last_change_seq || firstSeq;
    s.root_cause_quality = { score: clamp(x), citations: cite(explainSeq, f.explanation
      ? `explanation names ${f.explanation_keyword_hits.length} of the fault's key facts`
      : "no explanation written; judged from the fix") };
  }

  for (const d of DIMENSIONS) if (!s[d]) s[d] = { score: 3, citations: [] };
  return { scores: s, confidence: 0.6, judge: "heuristic" };
}
