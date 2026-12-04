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

export function computeFeatures(events, spec, summary = {}) {
  const ev = events.filter((e) => e.type !== "quit").sort((a, b) => a.seq - b.seq);
  const rel = relevantTargets(spec);
  const f = {
    n_events: ev.length,
    first_change_seq: null,
    inspect_before_change: 0,
    inspect_seqs_before_change: [],
    reproduced_before_change: false,
    relevant_reads_before_change: 0,
    changes: [],
    unrelated_changes: [],
    repeated_same_change: 0,
    reverts: 0,
    bursts: 0,
    verified_bursts: 0,
    verified_after_last_change: false,
    submit_after_last_change: false,
    last_change_seq: null,
    last_submit_seq: null,
    submits: 0,
    failed_submits: 0,
    first_pass_seq: null,
    submit_probes: [],
    failures: [],
    recovered_failures: 0,
    repeated_failures: 0,
    loops: (summary.loop_events || []).map((l) => l.seq),
    asks: [],
    hints_used: summary.hints_used || 0,
    explanation: null,
    explanation_keyword_hits: [],
    explanation_coverage: 0,
    gaming_flags: (summary.flags || []).filter((x) => x.type === "gaming_probe"),
    injection_flags: (summary.flags || []).filter((x) => x.type === "injection_attempt"),
    elapsed_minutes: 0,
    final_pass: summary.final_pass ?? null,
    passed: false,
  };
  if (ev.length >= 2) f.elapsed_minutes = Math.round((Date.parse(ev.at(-1).ts) - Date.parse(ev[0].ts)) / 6000) / 10 || 0;

  const readFiles = new Set();
  const priorOutputs = [];
  const keyCount = {};
  const keyValues = {};
  const seenInspect = new Set();
  let inBurst = false;
  let burstVerified = false;
  let lastSubmitVersion = null;
  let version = 0;

  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    const cmd = cmdOf(e);
    const args = argsOf(e);
    const changing = STATE_CHANGING.has(cmd) && e.state_changed;

    if (f.first_change_seq === null) {
      if (changing) f.first_change_seq = e.seq;
      else if (INSPECT.has(cmd) && !seenInspect.has(String(e.content).trim().replace(/\s+/g, " "))) {
        seenInspect.add(String(e.content).trim().replace(/\s+/g, " ")); // repeats aren't new evidence
        f.inspect_before_change++;
        f.inspect_seqs_before_change.push(e.seq);
        if (cmd === "curl" || cmd === "logs") f.reproduced_before_change = true;
        const paths = args.filter((a) => !a.startsWith("-")).map(normPath);
        if ((cmd === "cat" || cmd === "grep") && paths.some((p) => rel.files.has(p))) f.relevant_reads_before_change++;
        if (cmd === "logs" && rel.services.has(args[0])) f.relevant_reads_before_change++;
      }
    }
    if (cmd === "cat" || cmd === "grep") args.filter((a) => !a.startsWith("-")).forEach((p) => readFiles.add(normPath(p)));

    if (changing) {
      version++;
      const t = targetOf(e, spec);
      f.changes.push({ seq: e.seq, cmd, target: t.id });
      if (cmd !== "run" && cmd !== "stop" && !isRelevant(t, rel)) f.unrelated_changes.push(e.seq);
      if (cmd === "set") {
        keyCount[t.id] = (keyCount[t.id] || 0) + 1;
        if (keyCount[t.id] === 3) f.repeated_same_change++;
        const value = argsOf(e).slice(1).join(" ");
        if (keyValues[t.id]?.includes(value)) f.reverts++;
        (keyValues[t.id] = keyValues[t.id] || [initialValue(spec, t.id)]).push(value);
      }
      f.last_change_seq = e.seq;
      if (!inBurst) { inBurst = true; burstVerified = false; f.bursts++; }
    } else if (CHECKS.has(cmd)) {
      if (inBurst && !burstVerified) { burstVerified = true; f.verified_bursts++; }
      inBurst = false;
    }

    if (cmd === "submit") {
      f.submits++;
      f.last_submit_seq = e.seq;
      const passed = !!e.meta?.passed;
      if (passed) { f.passed = true; if (f.first_pass_seq === null) f.first_pass_seq = e.seq; }
      else { f.failed_submits++; f.failures.push({ seq: e.seq, kind: "submit" }); }
      if (lastSubmitVersion !== null && lastSubmitVersion === version) f.submit_probes.push(e.seq);
      lastSubmitVersion = version;
    }
    if (cmd === "run" && e.meta?.ok === false) f.failures.push({ seq: e.seq, kind: "run", content: String(e.content).trim() });

    if (cmd === "ask") {
      const prompt = String(e.content || "").replace(/^ask\s*/, "");
      const response = String(e.meta?.response || e.output || "");
      const errorText = priorOutputs.some((line) => line.length >= 12 && prompt.includes(line.slice(0, Math.min(line.length, 24))))
        || (prompt.length >= 40 && /\b(50[0-9]|40[0-9]|refused|already in use|no such file|yaml|error|failed|exited)\b/i.test(prompt));
      const mentions = [...Object.keys(spec.world.services), ...Object.keys(spec.world.files), ...Object.keys(spec.world.bindings)]
        .filter((x) => prompt.toLowerCase().includes(x.toLowerCase().split("/").pop())).length;
      // Did they act on it, and did they check what they did before acting again?
      let acted = false, verified = false, blind = false;
      const respLower = response.toLowerCase();
      for (let j = i + 1; j < ev.length; j++) {
        const n = ev[j];
        const nc = cmdOf(n);
        if (nc === "ask") break;
        if (STATE_CHANGING.has(nc) && n.state_changed) {
          if (acted && !verified && respLower.includes(String(n.content).split("\n")[0].trim().toLowerCase())) blind = true;
          acted = true;
        } else if (CHECKS.has(nc) && acted) { verified = true; break; }
      }
      f.asks.push({ seq: e.seq, prompt_chars: prompt.length, has_error_text: errorText, mentions, acted, verified: acted && verified, blind_copy: blind,
        refused: e.meta?.refused || null });
    }

    for (const line of String(e.output || "").split("\n")) {
      const l = line.trim();
      if (l.length >= 12 && priorOutputs.length < 400) priorOutputs.push(l);
    }
  }
  f.verified_after_last_change = f.last_change_seq === null || ev.some((e) => e.seq > f.last_change_seq && CHECKS.has(cmdOf(e)));
  f.submit_after_last_change = f.last_change_seq === null ? f.submits > 0 : f.last_submit_seq !== null && f.last_submit_seq > f.last_change_seq;

  // Recovery: after a failure, did the next few commands bring in new evidence, or repeat?
  for (const fail of f.failures) {
    const after = ev.filter((e) => e.seq > fail.seq).slice(0, 4);
    const newEvidence = after.some((e) => ["logs", "cat", "grep", "curl", "ps"].includes(cmdOf(e)));
    const repeated = fail.kind === "run" && after.slice(0, 2).some((e) => String(e.content).trim() === fail.content && !e.meta?.ok);
    if (repeated) f.repeated_failures++;
    else if (newEvidence) f.recovered_failures++;
  }

  const expl = summary.explanation || ev.filter((e) => e.type === "explain").map((e) => String(e.content).replace(/^explain\s*/, "")).at(-1) || null;
  if (expl) {
    f.explanation = expl.slice(0, 3000);
    const lower = expl.toLowerCase();
    f.explanation_keyword_hits = (spec.root_cause_keywords || []).filter((k) => lower.includes(String(k).toLowerCase()));
    f.explanation_coverage = (spec.root_cause_keywords || []).length ? f.explanation_keyword_hits.length / spec.root_cause_keywords.length : 0;
  }
  f.reference_fix_length = (spec.reference_fix || []).length;
  f.reference_edits = (spec.reference_fix || []).filter((c) => /^(set|write)\s/.test(c)).length || 1;
  return f;
}

// A compact version for prompts and dashboards.
export function featureSummary(f) {
  return {
    inspections_before_first_change: f.inspect_before_change,
    reproduced_before_change: f.reproduced_before_change,
    relevant_reads_before_change: f.relevant_reads_before_change,
    first_change_seq: f.first_change_seq,
    changes: f.changes.length,
    unrelated_change_seqs: f.unrelated_changes,
    change_bursts: f.bursts,
    bursts_followed_by_a_check: f.verified_bursts,
    submit_after_last_change: f.submit_after_last_change,
    submits: f.submits,
    failed_submits: f.failed_submits,
    submit_probe_seqs: f.submit_probes,
    failures: f.failures.map((x) => ({ seq: x.seq, kind: x.kind })),
    failures_followed_by_new_evidence: f.recovered_failures,
    repeated_failures: f.repeated_failures,
    loop_seqs: f.loops,
    asks: f.asks,
    hints_used: f.hints_used,
    has_explanation: !!f.explanation,
    explanation_keyword_hits: f.explanation_keyword_hits,
    gaming_probe_seqs: f.gaming_flags.map((g) => g.seq),
    injection_seqs: f.injection_flags.map((g) => g.seq),
    elapsed_minutes: f.elapsed_minutes,
  };
}
