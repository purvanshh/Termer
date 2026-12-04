import { test } from "node:test";
import assert from "node:assert/strict";
import { TEMPLATES, instantiate } from "../src/arena/challenges.js";
import { validateChallenge, replay } from "../src/arena/validate.js";
import { checkSpec, fromGenerated, GENERATED_SCHEMA } from "../src/arena/spec.js";
import { toGenerated, generateChallenge } from "../src/arena/generator.js";
import { makeLLM } from "../src/arena/llm.js";
import { stableStringify, clone } from "../src/arena/util.js";

for (const t of TEMPLATES) {
  test(`${t.id}: valid (broken, solvable, deterministic, non-trivial) for 20 seeds`, async () => {
    for (let seed = 1; seed <= 20; seed++) {
      const v = await validateChallenge(t.build(seed));
      assert.ok(v.ok, `seed ${seed}: ${v.reasons.join("; ")}`);
      assert.equal(v.pass_at_k, 1);
      assert.ok(v.deterministic);
    }
  });
}

test("same seed, same challenge; different seeds vary", () => {
  for (const t of TEMPLATES) {
    assert.equal(stableStringify(t.build(42)), stableStringify(t.build(42)));
  }
  const variants = new Set(Array.from({ length: 12 }, (_, i) => stableStringify(instantiate("net-edge-502", i + 1).world.files)));
  assert.ok(variants.size > 6, "seeds should produce different variants");
});

test("validation rejects trivial, unsolvable and malformed specs", async () => {
  const base = instantiate("net-edge-502", 9);
  const unsolvable = clone(base);
  unsolvable.reference_fix = ["run nginx"];
  const v1 = await validateChallenge(unsolvable);
  assert.equal(v1.ok, false);
  assert.match(v1.reasons.join(" "), /unsolvable/);

  const already = clone(base);
  already.expected_state = { all: [{ type: "http", url: "http://shop.internal/", status: 502 }] };
  already.reference_fix = ["run nginx"];
  const v2 = await validateChallenge(already);
  assert.match(v2.reasons.join(" "), /trivial/);

  const malformed = clone(base);
  malformed.reference_fix = ["cat /etc/passwd"];
  malformed.world.services.nginx.kind = "spaceship";
  const v3 = await validateChallenge(malformed);
  assert.equal(v3.category, "malformed");
  assert.ok(v3.reasons.some((r) => /reference_fix may only use/.test(r)));
  assert.ok(v3.reasons.some((r) => /kind must be/.test(r)));
});

test("checkSpec requires an outcome (http) predicate and a brief that doesn't leak the fix", () => {
  const s = instantiate("net-edge-502", 4);
  const noHttp = clone(s);
  noHttp.expected_state = { all: [{ type: "service_running", name: "nginx", value: true }] };
  assert.ok(checkSpec(noHttp).some((p) => /http predicate/.test(p)));
  const leaky = clone(s);
  leaky.brief += " Hint: " + s.reference_fix[0].split(" ").slice(2).join(" ");
  assert.ok(checkSpec(leaky).some((p) => /leaks/.test(p)));
});

test("the generator contract round-trips: toGenerated → fromGenerated keeps the challenge valid", async () => {
  for (const t of TEMPLATES) {
    const spec = fromGenerated(JSON.parse(JSON.stringify(toGenerated(t.build(13)))));
    const v = await validateChallenge(spec);
    assert.ok(v.ok, `${t.id}: ${v.reasons.join("; ")}`);
  }
  assert.equal(GENERATED_SCHEMA.additionalProperties, false);
});

test("generator in mock mode produces a validated challenge for each fault class", async () => {
  const llm = makeLLM({ LLM_MODE: "mock" });
  for (const fc of ["networking", "process", "file_config"]) {
    const g = await generateChallenge({ llm, fault_class: fc, difficulty: 2, seed: 77 });
    assert.ok(g.validation.ok, g.validation.reasons.join("; "));
    assert.equal(g.spec.fault_class, fc);
  }
});

test("reference solvers end in a passing submit", async () => {
  for (const t of TEMPLATES) {
    const spec = t.build(21);
    const r = await replay(spec, spec.solver);
    assert.ok(r.passed, t.id);
    assert.equal(r.state.submits.at(-1).passed, true);
  }
});
