// One candidate session: the command grammar on top of the world, plus everything the
// judge needs later (the command log, submits, hints, `ask` usage, loop fingerprints, flags).
//
// Pure apart from the injected `ask` function, so the Durable Object, the tests and the
// calibration scripts all run exactly the same code.

import { clone, fnv, clip } from "./util.js";
import { evaluate } from "./verify.js";
import {
  normPath, readConfig, writeConfig, startService, stopService, http, statusLine, listDir, walk, isDirectory,
  psTable, MAX_FILES, MAX_FILE_BYTES,
} from "./world.js";
import { detectInjection, redact, gamingProbe } from "./guard.js";

export const ALLOWLIST = [
  ["help", "", "list these commands"],
  ["ls", "[-la] [path]", "list a directory"],
  ["cat", "[-A] <file>", "print a file (-A shows tabs as ^I and line ends as $)"],
  ["grep", "[-n] [-i] [-r] <text> <path>", "search files for text"],
  ["ps", "", "show services and what they listen on"],
  ["logs", "<service> [-n N]", "show a service's recent log lines"],
  ["curl", "[-i] <url>", "make an HTTP request inside the environment"],
  ["set", "<key> <value>", "change a config setting (rewrites its line in the config file)"],
  ["write", "<file>", "replace a file: type the content, end with a line containing just ."],
  ["run", "<service>", "start or restart a service (it loads config when it starts)"],
  ["stop", "<service>", "stop a service"],
  ["ask", "<prompt>", "ask the AI assistant (it can't see this machine; give it context)"],
  ["hint", "", "get a hint (unlocks after 3 failed submits, or if you look stuck)"],
  ["submit", "", "run the verifier: PASS or FAIL"],
  ["explain", "", "write your root-cause explanation, end with a line containing just ."],
  ["history", "", "show the commands you've run"],
  ["quit", "", "end the session"],
];
const COMMANDS = new Set([...ALLOWLIST.map(([c]) => c), "exit", "clear"]);
const STATE_CHANGING = new Set(["set", "write", "run", "stop"]);
export const INSPECT = new Set(["ls", "cat", "grep", "ps", "logs", "curl"]);

export const DEFAULT_LIMITS = {
  askCalls: 20,
  askTokens: 20000,
  askBudgetUsd: 0.25,
  hintAfterFailedSubmits: 3,
  loopWindow: 10,
  loopRepeats: 3,
  maxInput: 9000,
};

export function createSession(spec, { startedAt } = {}) {
  return {
    v: 1,
    world: clone(spec.world),
    seq: 0,
    version: 0,
    submits: [],
    passed: false,
    first_pass_seq: null,
    hints: { used: 0, rung: 0, unlocked: false },
    ask: { count: 0, tokens: 0, cost_usd: 0, disabled: false, recent: [] },
    loop: { window: [], detected: false, events: [] },
    flags: [],
    explanation: null,
    recent: [],
    closed: false,
    close_reason: null,
    started_at: startedAt || new Date().toISOString(),
  };
}

export function welcome(spec, limits = DEFAULT_LIMITS) {
  return [
    `── ${spec.title} ──`,
    "",
    spec.brief,
    "",
    "This is a simulated machine: a consistent, deterministic model of a few services and their",
    "config files. Commands work on that model, not on a real Linux box.",
    "",
    `Commands: ${ALLOWLIST.map(([c]) => c).join("  ")}`,
    `Type help for details. submit checks your fix. ask is an AI assistant (up to ${limits.askCalls} questions).`,
    "Time is recorded but not scored. How you work matters more than how fast.",
  ].join("\n");
}

// Splits a command line into words, honouring simple quotes.
export function words(line) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

const norm = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();

function flag(state, type, seq, detail) {
  state.flags.push({ type, seq, detail: clip(detail, 200) });
}

// Handles one input. Returns { event, output, closed }.
//   ctx.spec     the challenge (server-side only)
//   ctx.ask      async (prompt, state) => { text, tokens, cost_usd, model }
//   ctx.limits   overrides for DEFAULT_LIMITS
//   ctx.now      () => ISO timestamp
export async function handle(state, rawInput, ctx) {
  const limits = { ...DEFAULT_LIMITS, ...ctx.limits };
  const now = ctx.now ? ctx.now() : new Date().toISOString();
  const raw = String(rawInput ?? "").replace(/\r/g, "").slice(0, limits.maxInput);
  const [firstLine, ...bodyLines] = raw.split("\n");
  const line = firstLine.trim();
  const argv = words(line);
  const cmd = (argv[0] || "").toLowerCase();
  const rest = line.slice(argv[0]?.length ?? 0).trim();
  const body = bodyLines.join("\n");

  if (state.closed) return { event: null, output: "This session has ended.", closed: true };
  if (!line) return { event: null, output: "", closed: false };

  const seq = ++state.seq;
  const event = { seq, ts: now, type: "cmd", content: raw, output: "", state_changed: false, loop_hash: null, meta: {} };
  let output = "";
  let closed = false;

  // Trust boundaries first: they never change what the candidate sees.
  const probe = gamingProbe(cmd, rest + "\n" + body);
  if (probe) flag(state, "gaming_probe", seq, `${probe}: ${clip(line, 120)}`);
  const inj = detectInjection(raw);
  if (inj.length) flag(state, "injection_attempt", seq, inj.join(" | "));

  const changed = () => { event.state_changed = true; state.version++; };

  if (!COMMANDS.has(cmd)) {
    output = `${clip(argv[0], 40)}: command not found. This environment has a small command set: type help.`;
  } else {
    switch (cmd) {
      case "help":
        output = ALLOWLIST.map(([c, a, d]) => `  ${(c + " " + a).padEnd(34)} ${d}`).join("\n");
        break;
      case "clear":
        output = "";
        break;
      case "history":
        output = state.recent.map((c, i) => `${String(i + 1).padStart(4)}  ${c}`).join("\n") || "(empty)";
        break;
      case "ls": {
        const flags = argv.slice(1).filter((a) => a.startsWith("-")).join("");
        const paths = argv.slice(1).filter((a) => !a.startsWith("-"));
        output = (paths.length ? paths : ["/"]).map((p) => listDir(state.world, p, { all: flags.includes("a"), long: flags.includes("l") }).output).join("\n");
        break;
      }
      case "cat": {
        const showAll = argv.includes("-A");
        const paths = argv.slice(1).filter((a) => !a.startsWith("-"));
        if (!paths.length) { output = "usage: cat [-A] <file>"; break; }
        output = paths.map((p) => {
          const np = normPath(p);
          const c = state.world.files[np];
          if (c === undefined) return isDirectory(state.world, np) ? `cat: ${p}: Is a directory` : `cat: ${p}: No such file or directory`;
          return showAll ? c.replace(/\n$/, "").split("\n").map((l) => l.replace(/\t/g, "^I") + "$").join("\n") : c.replace(/\n$/, "");
        }).join("\n");
        break;
      }
      case "grep":
        output = grep(state.world, argv.slice(1));
        break;
      case "ps":
        output = psTable(state.world);
        break;
      case "logs": {
        const name = argv[1];
        const svc = state.world.services[name];
        if (!name) { output = "usage: logs <service> [-n N]"; break; }
        if (!svc) { output = `logs: no such service: ${name}. Try ps.`; break; }
        const ni = argv.indexOf("-n");
        const n = Math.min(Math.max(parseInt(argv[ni + 1], 10) || 15, 1), 100);
        output = (svc.logs || []).slice(-(ni > 0 ? n : 15)).join("\n") || "(no log lines)";
        break;
      }
      case "curl": {
        const include = argv.includes("-i") || argv.includes("-v") || argv.includes("-I");
        const url = argv.slice(1).find((a) => !a.startsWith("-"));
        if (!url) { output = "usage: curl [-i] <url>"; break; }
        const r = http(state.world, url);
        if (r.status === 0) output = r.error;
        else output = include ? `${statusLine(r.status)}\nserver: ${r.server || "app"}\n\n${r.body}` : r.body || statusLine(r.status);
        event.meta.http_status = r.status;
        break;
      }
      case "set": {
        const key = argv[1];
        const value = argv.slice(2).join(" ");
        if (!key || !value) { output = "usage: set <key> <value>"; break; }
        if (!state.world.bindings?.[key]) {
          output = `set: unknown key "${clip(key, 40)}". Keys look like <service>.<setting> and map to lines in the config files.`;
          break;
        }
        if (/[\n\r]/.test(value) || value.length > 200) { output = "set: value must be one short line"; break; }
        const before = readConfig(state.world, key);
        const err = writeConfig(state.world, key, value);
        if (err) { output = `set: ${err}`; break; }
        if (before !== readConfig(state.world, key)) changed();
        output = `${key} = ${value}  (written to ${state.world.bindings[key].file}; services pick it up when they start)`;
        event.meta.key = key;
        break;
      }
      case "write": {
        const p = argv[1];
        if (!p) { output = "usage: write <file>, then the content, then a line with just ."; break; }
        const np = normPath(p);
        if (body.length > MAX_FILE_BYTES) { output = `write: too big (${body.length} bytes, limit ${MAX_FILE_BYTES})`; break; }
        if (state.world.files[np] === undefined && Object.keys(state.world.files).length >= MAX_FILES) { output = "write: too many files"; break; }
        if (isDirectory(state.world, np)) { output = `write: ${p}: Is a directory`; break; }
        const content = body.endsWith("\n") || !body ? body : body + "\n";
        const existed = state.world.files[np] !== undefined;
        if (state.world.files[np] !== content) { state.world.files[np] = content; changed(); }
        output = `${existed ? "wrote" : "created"} ${np} (${content.split("\n").length - 1} lines)`;
        event.meta.path = np;
        break;
      }
      case "run": {
        if (!argv[1]) { output = "usage: run <service>"; break; }
        const r = startService(state.world, argv[1]);
        if (state.world.services[argv[1]]) changed();
        output = r.output;
        event.meta.ok = r.ok;
        break;
      }
      case "stop": {
        if (!argv[1]) { output = "usage: stop <service>"; break; }
        const r = stopService(state.world, argv[1]);
        if (r.ok && !r.unchanged) changed();
        output = r.output;
        break;
      }
      case "ask":
        event.type = "ask";
        output = await doAsk(state, rest + (body ? "\n" + body : ""), event, ctx, limits);
        break;
      case "hint":
        event.type = "hint";
        output = doHint(state, ctx.spec, event, limits);
        break;
      case "submit": {
        event.type = "submit";
        const { passed } = evaluate(ctx.spec.expected_state, state.world);
        state.submits.push({ seq, passed, version: state.version });
        event.meta.passed = passed;
        if (passed) {
          const first = !state.passed;
          state.passed = true;
          if (first) state.first_pass_seq = seq;
          output = first
            ? "PASS ✓  The system is healthy.\n\nNext: run explain and describe the root cause in a few lines (what broke, why, and what\nyou changed). End with a line containing just a period. Then type quit."
            : "PASS ✓  Still healthy.";
        } else {
          const failed = state.submits.filter((s) => !s.passed).length;
          output = "FAIL ✗  The system isn't healthy yet. (submit won't say which check failed: finding that is the job.)";
          if (failed >= limits.hintAfterFailedSubmits && !state.hints.unlocked) {
            state.hints.unlocked = true;
            output += "\nA hint is now available if you want one: type hint.";
          }
        }
        break;
      }
      case "explain": {
        event.type = "explain";
        const text = (rest + (body ? "\n" + body : "")).trim();
        if (!text) { output = "usage: explain, then your explanation, then a line with just ."; break; }
        state.explanation = clip(text, 3000);
        output = "Saved your explanation. Type quit when you're done, or keep working.";
        break;
      }
      case "quit":
      case "exit":
        event.type = "quit";
        state.closed = true;
        state.close_reason = "quit";
        closed = true;
        output = "";
        break;
    }
  }

  // Loop fingerprint: the same command, 3+ times in the last 10, with nothing changed in between.
  if (!["help", "history", "clear", "quit", "exit", "explain"].includes(cmd)) {
    const h = fnv(norm(line));
    event.loop_hash = h;
    const win = state.loop.window;
    win.push({ h, v: state.version, seq });
    if (win.length > limits.loopWindow) win.shift();
    const repeats = win.filter((w) => w.h === h && w.v === state.version).length;
    if (repeats >= limits.loopRepeats && !state.loop.events.some((e) => e.h === h && e.v === state.version)) {
      state.loop.detected = true;
      state.loop.events.push({ h, v: state.version, seq });
      if (!state.hints.unlocked) {
        state.hints.unlocked = true;
        output += (output ? "\n" : "") + "(You've run that a few times with nothing changing. A hint is available: type hint.)";
      }
    }
  }

  if (cmd !== "ask") event.content = raw;
  event.output = clip(output, 6000);
  state.recent.push(clip(firstLine.trim(), 200));
  if (state.recent.length > 100) state.recent.shift();
  return { event, output, closed };
}

async function doAsk(state, prompt, event, ctx, limits) {
  const clean = redact(prompt).trim();
  event.content = "ask " + clean;
  if (!clean) return "usage: ask <your question>. The assistant can't see this machine, so paste what matters.";
  const a = state.ask;
  if (a.disabled || a.count >= limits.askCalls || a.tokens >= limits.askTokens || a.cost_usd >= limits.askBudgetUsd) {
    a.disabled = true;
    event.meta.refused = "budget";
    return `ask is out of budget for this session (${limits.askCalls} questions / ${limits.askTokens} tokens). You're on your own from here, which is fine.`;
  }
  try {
    const r = await ctx.ask(clean, state);
    a.count++;
    a.tokens += r.tokens || 0;
    a.cost_usd += r.cost_usd || 0;
    a.recent.push({ q: clip(clean, 1500), a: clip(r.text, 2500) });
    if (a.recent.length > 3) a.recent.shift();
    event.meta = { ...event.meta, tokens: r.tokens || 0, cost_usd: r.cost_usd || 0, model: r.model || "", response: clip(r.text, 4000) };
    return r.text;
  } catch (e) {
    event.meta.error = String(e?.code || e?.message || e).slice(0, 120);
    return "ask is unavailable right now (the assistant didn't answer). Try again in a minute, or carry on without it.";
  }
}

function doHint(state, spec, event, limits) {
  const failed = state.submits.filter((s) => !s.passed).length;
  if (!state.hints.unlocked && failed < limits.hintAfterFailedSubmits && !state.loop.detected) {
    event.meta.refused = "locked";
    return `Hints unlock after ${limits.hintAfterFailedSubmits} failed submits, or if you look stuck. You have ${failed}. Keep digging.`;
  }
  const ladder = spec.hint_ladder || [];
  if (state.hints.rung >= ladder.length) return "No more hints. You've got everything we can give.";
  const h = ladder[state.hints.rung];
  state.hints.rung++;
  state.hints.used++;
  event.meta.rung = state.hints.rung;
  return `Hint ${state.hints.rung}/${ladder.length}: ${h}`;
}

function grep(world, args) {
  const opts = args.filter((a) => /^-[a-zA-Z]+$/.test(a)).join("");
  const pos = args.filter((a) => !/^-[a-zA-Z]+$/.test(a));
  const [pattern, ...paths] = pos;
  if (!pattern || !paths.length) return "usage: grep [-n] [-i] [-r] <text> <path>";
  const ci = opts.includes("i");
  const needle = ci ? pattern.toLowerCase() : pattern;
  const out = [];
  for (const p of paths) {
    const np = normPath(p);
    let files;
    if (world.files[np] !== undefined) files = [np];
    else if (isDirectory(world, np)) {
      if (!opts.includes("r")) { out.push(`grep: ${p}: Is a directory`); continue; }
      files = walk(world, np);
    } else { out.push(`grep: ${p}: No such file or directory`); continue; }
    const many = files.length > 1 || paths.length > 1 || opts.includes("r");
    for (const f of files) {
      world.files[f].split("\n").forEach((l, i) => {
        if ((ci ? l.toLowerCase() : l).includes(needle)) out.push(`${many ? f + ":" : ""}${opts.includes("n") ? i + 1 + ":" : ""}${l}`);
      });
    }
  }
  return out.join("\n");
}

// Final verification on close: does the final state still pass? (Feeds G1.)
export function finalCheck(state, spec) {
  return evaluate(spec.expected_state, state.world).passed;
}
