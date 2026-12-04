// The verifier behind `submit`. Deterministic predicates over the world, no LLM.
// It decides *whether* the candidate fixed it. The judge decides *how well* they worked.
//
// Predicate grammar:
//   { all: [p, ...] } | { any: [p, ...] } | { not: p }
//   { type: "http", url, status, body_contains? }   preferred: checks the outcome, so any valid fix passes
//   { type: "service_running", name, value }
//   { type: "config_eq", key, value }
//   { type: "file_exists", path } | { type: "file_contains", path, text } | { type: "file_not_contains", path, text }

import { http, readConfig } from "./world.js";

export const PREDICATE_TYPES = ["http", "service_running", "config_eq", "file_exists", "file_contains", "file_not_contains"];

const unquote = (s) => String(s ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");

// Returns { passed, results: [{ predicate, passed, observed }] }. Results stay server-side.
export function evaluate(pred, world) {
  const results = [];
  const passed = walk(pred, world, results);
  return { passed, results };
}

function walk(p, world, results) {
  if (!p || typeof p !== "object") return false;
  if (Array.isArray(p.all)) return p.all.map((q) => walk(q, world, results)).every(Boolean);
  if (Array.isArray(p.any)) return p.any.map((q) => walk(q, world, results)).some(Boolean);
  if (p.not) return !walk(p.not, world, []);
  const [ok, observed] = leaf(p, world);
  results.push({ predicate: p, passed: ok, observed });
  return ok;
}

function leaf(p, world) {
  switch (p.type) {
    case "http": {
      // Probe a copy: verification must not append to service logs.
      const probe = JSON.parse(JSON.stringify(world));
      const r = http(probe, p.url);
      const ok = r.status === (p.status ?? 200) && (!p.body_contains || String(r.body || "").includes(p.body_contains));
      return [ok, r.error || `${r.status}`];
    }
    case "service_running": {
      const s = world.services[p.name];
      const running = !!s?.running;
      return [running === (p.value ?? true), running ? "running" : "stopped"];
    }
    case "config_eq": {
      const v = readConfig(world, p.key);
      return [unquote(v) === unquote(p.value), v ?? null];
    }
    case "file_exists":
      return [world.files[p.path] !== undefined, world.files[p.path] !== undefined];
    case "file_contains":
      return [String(world.files[p.path] ?? "").includes(p.text), null];
    case "file_not_contains":
      return [world.files[p.path] !== undefined && !world.files[p.path].includes(p.text), null];
    default:
      return [false, "unknown predicate"];
  }
}

export function predicateLeaves(p, out = []) {
  if (!p || typeof p !== "object") return out;
  if (Array.isArray(p.all)) p.all.forEach((q) => predicateLeaves(q, out));
  else if (Array.isArray(p.any)) p.any.forEach((q) => predicateLeaves(q, out));
  else if (p.not) predicateLeaves(p.not, out);
  else out.push(p);
  return out;
}
