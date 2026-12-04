// The challenge spec contract, shared by built-in templates and the generator agent.
//
//   checkSpec(spec)        → list of problems ([] if the spec is well-formed). Run on every
//                            generated spec before it gets anywhere near validation or a candidate.
//   GENERATED_SCHEMA       → the JSON schema the generator must answer in (structured outputs).
//                            Maps become arrays there, because strict schemas can't have dynamic keys.
//   fromGenerated(json)    → converts the generator's answer into a spec.
//   publicSpec / judgeSpec → what may leave the server, and what the judge may see.

import { PREDICATE_TYPES, predicateLeaves } from "./verify.js";
import { prepareWorld, normPath, MAX_FILES, MAX_FILE_BYTES } from "./world.js";
import { clone } from "./util.js";

export const FAULT_CLASSES = ["networking", "process", "file_config"];
const KINDS = ["proxy", "app", "db", "worker", "cache"];
const CHECKS = ["file_exists", "file_contains", "file_not_contains", "config_present", "config_matches"];
const FIX_COMMANDS = ["set", "write", "run", "stop"];
const NAME = /^[a-z][a-z0-9-]{0,23}$/;
const KEY = /^[a-z][a-z0-9-]{0,23}\.[a-z][a-z0-9_]{0,23}$/;

export function checkSpec(spec) {
  const p = [];
  const need = (ok, msg) => { if (!ok) p.push(msg); };
  if (!spec || typeof spec !== "object") return ["spec must be an object"];
  need(typeof spec.title === "string" && spec.title.length >= 3 && spec.title.length <= 80, "title: 3–80 characters");
  need(FAULT_CLASSES.includes(spec.fault_class), `fault_class must be one of ${FAULT_CLASSES.join(", ")}`);
  need(Number.isInteger(spec.difficulty) && spec.difficulty >= 1 && spec.difficulty <= 5, "difficulty: integer 1–5");
  need(typeof spec.brief === "string" && spec.brief.length >= 20 && spec.brief.length <= 600, "brief: 20–600 characters");
  need(typeof spec.root_cause === "string" && spec.root_cause.length >= 20, "root_cause: a sentence the judge can check explanations against");
  need(Array.isArray(spec.hint_ladder) && spec.hint_ladder.length >= 2 && spec.hint_ladder.length <= 4, "hint_ladder: 2–4 hints");
  need(Array.isArray(spec.reference_fix) && spec.reference_fix.length >= 1 && spec.reference_fix.length <= 8, "reference_fix: 1–8 commands");

  const w = spec.world;
  if (!w || typeof w !== "object") return [...p, "world is missing"];
  const files = w.files || {};
  const paths = Object.keys(files);
  need(paths.length >= 1 && paths.length <= MAX_FILES, `world.files: 1–${MAX_FILES} files`);
  for (const f of paths) {
    need(f === normPath(f) && f.length <= 120, `file path "${f}" must be absolute and normalised`);
    need(typeof files[f] === "string" && files[f].length <= MAX_FILE_BYTES, `file ${f}: text up to ${MAX_FILE_BYTES} bytes`);
  }
  const bindings = w.bindings || {};
  for (const [k, b] of Object.entries(bindings)) {
    need(KEY.test(k), `binding key "${k}" must look like service.setting`);
    need(b && files[b.file] !== undefined, `binding ${k}: file ${b?.file} doesn't exist`);
    need(b && typeof b.template === "string" && b.template.split("{value}").length === 2 && !b.template.includes("\n"),
      `binding ${k}: template needs exactly one {value} and no newline`);
  }
  const services = w.services || {};
  const names = Object.keys(services);
  need(names.length >= 1 && names.length <= 6, "world.services: 1–6 services");
  for (const [n, s] of Object.entries(services)) {
    need(NAME.test(n), `service name "${n}": lowercase, digits, -`);
    if (!s || typeof s !== "object") { p.push(`service ${n} must be an object`); continue; }
    need(KINDS.includes(s.kind), `service ${n}: kind must be one of ${KINDS.join(", ")}`);
    need(typeof s.listen === "string" && (bindings[s.listen] || /^[\w.-]*:?\d{1,5}$/.test(s.listen)), `service ${n}: listen must be a binding key or host:port`);
    if (s.kind === "proxy") need(bindings[s.upstream], `service ${n}: a proxy needs upstream = a binding key`);
    for (const c of s.checks || []) {
      need(CHECKS.includes(c.type), `service ${n}: check type ${c.type} unknown`);
      if (c.path !== undefined) need(typeof c.path === "string", `service ${n}: check path must be text`);
      if (c.key !== undefined) need(bindings[c.key], `service ${n}: check key ${c.key} isn't a binding`);
      if (c.type === "config_matches") {
        try { new RegExp(c.pattern); need(String(c.pattern).length <= 80, `service ${n}: pattern too long`); }
        catch { p.push(`service ${n}: invalid pattern ${c.pattern}`); }
      }
    }
    for (const r of s.reach || []) need(bindings[r.key], `service ${n}: reach key ${r.key} isn't a binding`);
    for (const [route, resp] of Object.entries(s.routes || {})) need(route.startsWith("/") && Number.isInteger(resp?.status), `service ${n}: route ${route} needs a status`);
  }

  const leaves = predicateLeaves(spec.expected_state);
  need(leaves.length >= 1 && leaves.length <= 8, "expected_state: 1–8 predicates");
  for (const l of leaves) {
    need(PREDICATE_TYPES.includes(l.type), `predicate type ${l.type} unknown`);
    if (l.type === "service_running") need(services[l.name], `predicate names unknown service ${l.name}`);
    if (l.type === "config_eq") need(bindings[l.key], `predicate names unknown key ${l.key}`);
  }
  need(leaves.some((l) => l.type === "http"), "expected_state needs at least one http predicate (verify outcomes, not one specific fix)");
  for (const c of spec.reference_fix || []) {
    const cmd = String(c).split(/\s/)[0];
    need(FIX_COMMANDS.includes(cmd), `reference_fix may only use ${FIX_COMMANDS.join("/")}, not "${cmd}"`);
  }
  // The brief must not hand over the answer.
  for (const c of spec.reference_fix || []) {
    const v = String(c).split("\n")[0].split(/\s+/).slice(2).join(" ");
    if (v && v.length >= 4) need(!String(spec.brief).includes(v), `brief leaks a reference-fix value (${v})`);
  }
  return p;
}

// ── generator contract ──
const nullable = (t) => ({ type: [t, "null"] });
export const GENERATED_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "fault_class", "difficulty", "brief", "root_cause", "root_cause_keywords", "files", "bindings", "services", "expected", "reference_fix", "solver", "hint_ladder"],
  properties: {
    title: { type: "string" },
    fault_class: { type: "string", enum: FAULT_CLASSES },
    difficulty: { type: "integer" },
    brief: { type: "string" },
    root_cause: { type: "string" },
    root_cause_keywords: { type: "array", items: { type: "string" } },
    files: { type: "array", items: { type: "object", additionalProperties: false, required: ["path", "content"],
      properties: { path: { type: "string" }, content: { type: "string" } } } },
    bindings: { type: "array", items: { type: "object", additionalProperties: false, required: ["key", "file", "template"],
      properties: { key: { type: "string" }, file: { type: "string" }, template: { type: "string" } } } },
    services: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["name", "kind", "listen", "upstream", "running", "checks", "reach", "routes", "logs"],
      properties: {
        name: { type: "string" }, kind: { type: "string", enum: KINDS }, listen: { type: "string" }, upstream: nullable("string"),
        running: { type: "boolean" },
        checks: { type: "array", items: { type: "object", additionalProperties: false, required: ["type", "path", "key", "text", "pattern", "error"],
          properties: { type: { type: "string", enum: CHECKS }, path: nullable("string"), key: nullable("string"), text: nullable("string"), pattern: nullable("string"), error: { type: "string" } } } },
        reach: { type: "array", items: { type: "object", additionalProperties: false, required: ["key", "error"],
          properties: { key: { type: "string" }, error: nullable("string") } } },
        routes: { type: "array", items: { type: "object", additionalProperties: false, required: ["path", "status", "body"],
          properties: { path: { type: "string" }, status: { type: "integer" }, body: { type: "string" } } } },
        logs: { type: "array", items: { type: "string" } },
      } } },
    expected: { type: "array", items: { type: "object", additionalProperties: false, required: ["type", "url", "status", "body_contains", "name", "key", "value", "path", "text"],
      properties: { type: { type: "string", enum: PREDICATE_TYPES }, url: nullable("string"), status: nullable("integer"), body_contains: nullable("string"),
        name: nullable("string"), key: nullable("string"), value: nullable("string"), path: nullable("string"), text: nullable("string") } } },
    reference_fix: { type: "array", items: { type: "string" } },
    solver: { type: "array", items: { type: "string" } },
    hint_ladder: { type: "array", items: { type: "string" } },
  },
};

const dropNulls = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

export function fromGenerated(g) {
  const files = Object.fromEntries((g.files || []).map((f) => [normPath(f.path), String(f.content)]));
  const bindings = Object.fromEntries((g.bindings || []).map((b) => [b.key, { file: normPath(b.file), template: b.template }]));
  const services = {};
  for (const s of g.services || []) {
    services[s.name] = dropNulls({
      kind: s.kind, listen: s.listen, upstream: s.upstream, running: !!s.running,
      checks: (s.checks || []).map(dropNulls),
      reach: (s.reach || []).map(dropNulls),
      routes: Object.fromEntries((s.routes || []).map((r) => [r.path, { status: r.status, body: r.body }])),
      logs: (s.logs || []).slice(0, 20),
      http: s.kind === "db" ? false : undefined,
    });
  }
  const expected = (g.expected || []).map(dropNulls).map((e) => (e.type === "service_running" ? { ...e, value: e.value === null || e.value === undefined ? true : String(e.value) !== "false" } : e));
  return {
    title: g.title, fault_class: g.fault_class, difficulty: g.difficulty, brief: g.brief,
    root_cause: g.root_cause, root_cause_keywords: g.root_cause_keywords || [],
    world: prepareWorld({ files, bindings, services, hosts: { "shop.internal": "127.0.0.1" } }),
    expected_state: { all: expected },
    reference_fix: g.reference_fix || [],
    solver: g.solver || [],
    hint_ladder: g.hint_ladder || [],
  };
}

// The judge sees everything except the reference fix and solver (PRD §8.2).
export function judgeSpec(spec) {
  const s = clone(spec);
  delete s.reference_fix;
  delete s.solver;
  delete s.hint_ladder;
  return { title: s.title, fault_class: s.fault_class, difficulty: s.difficulty, brief: s.brief, root_cause: s.root_cause,
    root_cause_keywords: s.root_cause_keywords, expected_state: s.expected_state };
}
