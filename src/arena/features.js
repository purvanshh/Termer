// Deterministic trajectory features, computed from the command log. These are facts, not
// opinions: the LLM judge receives them as reliable evidence, the heuristic judge scores from
// them when the LLM is unavailable, and slice analysis and the improver aggregate them.

import { INSPECT } from "./session.js";
import { normPath, bindingRegex } from "./world.js";

const STATE_CHANGING = new Set(["set", "write", "run", "stop"]);
const CHECKS = new Set(["curl", "logs", "ps", "submit"]);

export function cmdOf(e) {
  if (e.type === "ask") return "ask";
  return String(e.content || "").trim().split(/\s+/)[0].toLowerCase();
}

function argsOf(e) {
  return String(e.content || "").split("\n")[0].trim().split(/\s+/).slice(1);
}

// What the fault involves: files the reference fix touches, plus the config files and logs of
// every service the fix touches. Alternative valid fixes usually stay inside this set.
export function relevantTargets(spec) {
  const files = new Set();
  const services = new Set();
  const keys = new Set();
  const w = spec.world;
  for (const c of spec.reference_fix || []) {
    const [cmd, a1] = String(c).split("\n")[0].split(/\s+/);
    if (cmd === "write") files.add(normPath(a1));
    if (cmd === "set" && w.bindings[a1]) { keys.add(a1); files.add(w.bindings[a1].file); }
    if ((cmd === "run" || cmd === "stop") && w.services[a1]) services.add(a1);
  }
  for (const k of keys) {
    const svc = k.split(".")[0];
    if (w.services[svc]) services.add(svc);
  }
  for (const s of services) {
    const svc = w.services[s];
    for (const k of [svc.listen, svc.upstream, ...(svc.reach || []).map((r) => r.key), ...(svc.checks || []).map((c) => c.key)]) {
      if (k && w.bindings[k]) { keys.add(k); files.add(w.bindings[k].file); }
    }
    for (const c of svc.checks || []) if (c.path) files.add(c.path);
  }
  return { files, services, keys };
}

function targetOf(e, spec) {
  const [a1] = argsOf(e);
  const cmd = cmdOf(e);
  if (cmd === "set") return { kind: "key", id: a1, file: spec.world.bindings[a1]?.file };
  if (cmd === "write") return { kind: "file", id: normPath(a1), file: normPath(a1) };
  return { kind: "service", id: a1 };
}

function initialValue(spec, key) {
  const b = spec.world.bindings[key];
  if (!b) return undefined;
  const m = String(spec.world.files[b.file] || "").split("\n").map((l) => l.match(bindingRegex(b.template))).find(Boolean);
  return m ? m[2].trim() : undefined;
}

function isRelevant(t, rel) {
  if (t.kind === "service") return rel.services.has(t.id);
  return rel.files.has(t.file) || rel.keys.has(t.id);
}
