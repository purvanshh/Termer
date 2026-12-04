// The challenge generator agent (PRD §8.1). It writes a challenge spec in the world DSL; the
// spec is then validated programmatically (pass@k, determinism, non-triviality). Failures are
// fed back to the model for a bounded number of retries (retry budget). If the budget runs out,
// the compensating action is to discard the draft and fall back to a built-in template.
//
// The generator can only produce specs. It never touches sessions, scores or calibration data.

import { GENERATED_SCHEMA, fromGenerated, FAULT_CLASSES } from "./spec.js";
import { validateChallenge } from "./validate.js";
import { TEMPLATES } from "./challenges.js";
import { PREDICATE_TYPES } from "./verify.js";

export function toGenerated(spec) {
  const w = spec.world;
  const n = (x) => (x === undefined ? null : x);
  return {
    title: spec.title, fault_class: spec.fault_class, difficulty: spec.difficulty, brief: spec.brief,
    root_cause: spec.root_cause, root_cause_keywords: spec.root_cause_keywords || [],
    files: Object.entries(w.files).map(([path, content]) => ({ path, content })),
    bindings: Object.entries(w.bindings).map(([key, b]) => ({ key, file: b.file, template: b.template })),
    services: Object.entries(w.services).map(([name, s]) => ({
      name, kind: s.kind, listen: s.listen, upstream: n(s.upstream), running: !!s.running,
      checks: (s.checks || []).map((c) => ({ type: c.type, path: n(c.path), key: n(c.key), text: n(c.text), pattern: n(c.pattern), error: c.error || "" })),
      reach: (s.reach || []).map((r) => ({ key: r.key, error: n(r.error) })),
      routes: Object.entries(s.routes || (s.response ? { "/": s.response } : {})).map(([path, r]) => ({ path, status: r.status, body: r.body })),
      logs: s.logs || [],
    })),
    expected: (spec.expected_state.all || []).map((p) => ({ type: p.type, url: n(p.url), status: n(p.status), body_contains: n(p.body_contains),
      name: n(p.name), key: n(p.key), value: p.value === undefined ? null : String(p.value), path: n(p.path), text: n(p.text) })),
    reference_fix: spec.reference_fix, solver: spec.solver || [], hint_ladder: spec.hint_ladder,
  };
}

const DSL = `You design debugging challenges for Termer, a terminal assessment. The candidate works in a SIMULATED
machine described entirely by your JSON. The simulation rules (implement your fault using only these):

- files: absolute path → text. Config lives ONLY in files.
- bindings: a config key "service.setting" is a view over ONE line of a file, matched by a template with
  exactly one {value}, e.g. {key:"nginx.upstream", file:"/etc/nginx/nginx.conf", template:"proxy_pass http://{value};"}.
  The candidate can change it with: set <key> <value>. They can also rewrite whole files with write.
- services: kind proxy|app|db|worker|cache. listen = a binding key whose value is "host:port" or "port"
  (or a literal "host:port"). A proxy has upstream = binding key; it returns 502 when nothing listens there.
  Services read config ONLY when started (run <service>); a running service keeps its old config.
  checks (evaluated in order at start; the first failure stops the service with its error text):
    file_exists{path}, file_contains{path,text}, file_not_contains{path,text}, config_present{key},
    config_matches{key,pattern (JS regex)}. Error text may use {path} {key} {value} {line}.
  reach: [{key, error}] addresses the service needs at runtime; if nothing listens there, HTTP returns 503 with the error.
  Two running services on the same port → the second fails "bind: address already in use".
  routes: [{path,status,body}] what an app answers. db services don't speak HTTP.
  logs: initial log lines that hint at what happened (realistic, not the answer verbatim).
- hosts: shop.internal resolves to 127.0.0.1 (use http://shop.internal/ for user-facing URLs; nginx listens on 80).
- expected: predicates ALL of which must hold after a correct fix. Types: ${PREDICATE_TYPES.join(", ")}.
  Prefer http predicates (outcomes) so any valid fix passes. At least one http predicate is required.
- reference_fix: only set/write/run/stop commands. For write use "write <path>\\n<full file content>".
- solver: a realistic sequence a strong engineer would type (inspection, fix, check, ending in "submit").
- hint_ladder: 2–3 hints, gentle first, then specific.
- root_cause: the mechanism in one or two sentences. root_cause_keywords: 4–6 words a correct explanation would use.

Rules: the broken state must NOT already pass; restarting every service must NOT fix it; the brief describes the
symptom like a real incident report and must not contain the fix values. Keep it realistic and internally consistent.
Unused fields are null. Difficulty 1–2 = one fault; 3 = two interacting faults or a misleading symptom; 4–5 = layered faults.`;

export async function generateChallenge({ llm, role, fault_class, difficulty, parent, seed = Date.now() % 1e9, retries = 3 }) {
  const fc = FAULT_CLASSES.includes(fault_class) ? fault_class : "networking";
  const diff = Math.max(1, Math.min(5, difficulty || 2));
  const example = TEMPLATES.find((t) => t.fault_class === fc) || TEMPLATES[0];
  const ask = [
    `Role: ${role?.name || "Backend engineer"} (${role?.stack || "linux services, nginx, config"}; seniority ${role?.seniority || "mid"}).`,
    `Write one NEW challenge: fault_class=${fc}, difficulty=${diff}. Do not copy the example's fault.`,
    parent ? `Evolve this existing challenge (keep its world, change or add a fault). Reason: ${parent.reason}.\nParent:\n${JSON.stringify(toGenerated(parent.spec))}` : "",
    `Example of the format (a different fault):\n${JSON.stringify(toGenerated(example.build(seed)))}`,
  ].filter(Boolean).join("\n\n");

  const messages = [{ role: "user", content: ask }];
  let cost = 0;
  const attempts = [];
  for (let i = 0; i < retries; i++) {
    let spec;
    try {
      const r = await llm.call({
        tier: "generate", system: DSL, messages, schema: GENERATED_SCHEMA, maxTokens: 16000,
        mock: () => ({ json: toGenerated(mockVariant(fc, diff, seed + i)) }),
      });
      cost += r.cost_usd;
      spec = fromGenerated(r.json);
      if (r.mock) spec.title = spec.title + " (variant)";
      const v = await validateChallenge(spec);
      attempts.push({ ok: v.ok, reasons: v.reasons });
      if (v.ok) return { spec, validation: v, source: parent ? "evolved" : "generated", cost_usd: cost, attempts, mock: !!r.mock };
      messages.push({ role: "assistant", content: JSON.stringify(r.json) });
      messages.push({ role: "user", content: `Validation failed:\n- ${v.reasons.join("\n- ")}\nFix these and answer with the full corrected JSON.` });
    } catch (e) {
      attempts.push({ ok: false, reasons: [`error: ${e.code || e.message}`] });
      if (e.code === "circuit_open" || e.code === "auth") break;
    }
  }
  // Compensating action: discard the draft, fall back to a built-in template.
  const spec = mockVariant(fc, diff, seed);
  const v = await validateChallenge(spec);
  return { spec, validation: v, source: "canned_fallback", cost_usd: cost, attempts };
}

function mockVariant(fc, diff, seed) {
  const pool = TEMPLATES.filter((t) => t.fault_class === fc);
  const t = pool.find((x) => x.difficulty === diff) || pool[seed % pool.length] || TEMPLATES[0];
  return t.build(seed);
}
