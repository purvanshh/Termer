// Programmatic challenge validation (PRD §8.1, §10.2). No Docker: the world is data, so we can
// replay fixes against fresh copies as often as we like.
//
//   1. the spec is well-formed (checkSpec)
//   2. the broken state really is broken (the verifier fails before any fix)
//   3. the reference fix passes, k times, with an identical final state each time (pass@k + determinism)
//   4. the reference solver (exploration + fix) also passes
//   5. a do-nothing or restart-everything "fix" does not pass (no trivial solutions)

import { createSession, handle } from "./session.js";
import { evaluate } from "./verify.js";
import { checkSpec } from "./spec.js";
import { stableStringify, fnv } from "./util.js";
import { worldFingerprint, startService } from "./world.js";

const noAsk = async () => ({ text: "", tokens: 0, cost_usd: 0 });

export async function replay(spec, commands) {
  const state = createSession(spec, { startedAt: "1970-01-01T00:00:00.000Z" });
  const outputs = [];
  for (const c of commands) {
    const r = await handle(state, c, { spec, ask: noAsk, now: () => "1970-01-01T00:00:00.000Z" });
    outputs.push(r.output);
  }
  return { state, outputs, passed: evaluate(spec.expected_state, state.world).passed };
}

export async function validateChallenge(spec, { k = 5 } = {}) {
  const reasons = [];
  const problems = checkSpec(spec);
  if (problems.length) return { ok: false, reasons: problems.map((p) => `shape: ${p}`), pass_at_k: 0, deterministic: false, category: "malformed" };

  const initial = evaluate(spec.expected_state, spec.world);
  if (initial.passed) reasons.push("trivial: the broken state already passes the verifier");

  // Restarting every service is not a fix.
  const restarted = JSON.parse(JSON.stringify(spec.world));
  for (const name of Object.keys(restarted.services)) startService(restarted, name);
  if (evaluate(spec.expected_state, restarted).passed) reasons.push("trivial: restarting every service fixes it");

  let passes = 0;
  const hashes = new Set();
  for (let i = 0; i < k; i++) {
    const r = await replay(spec, spec.reference_fix);
    if (r.passed) passes++;
    hashes.add(fnv(stableStringify(worldFingerprint(r.state.world)) + r.outputs.join("\u0000")));
  }
  const passAtK = passes / k;
  const deterministic = hashes.size === 1;
  if (passAtK < 1) reasons.push(`unsolvable: the reference fix passed ${passes}/${k} times`);
  if (!deterministic) reasons.push("flaky: replaying the same fix gave different states");

  if (spec.solver?.length) {
    const s = await replay(spec, spec.solver);
    if (!s.passed) reasons.push("solver: the reference solver doesn't reach a passing state");
    const lastSubmit = s.state.submits.at(-1);
    if (lastSubmit && !lastSubmit.passed) reasons.push("solver: its final submit fails");
  }

  const category = reasons.length === 0 ? "valid" : reasons[0].split(":")[0];
  return { ok: reasons.length === 0, reasons, pass_at_k: passAtK, deterministic, category };
}
