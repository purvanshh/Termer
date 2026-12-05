// Turns termer.config.js into everything else the front door needs:
//   rules()        → the server-side checks for each intake answer
//   renderScript() → termer.sh with your pages, hidden commands and questions spliced in
// checkConfig() runs first and explains any mistake in the config.
// Anything optional in the config falls back to the defaults below.

import { FAULT_CLASSES } from "./arena/spec.js";
import { arenaSettings } from "./arena/settings.js";

export const JUNK = ["test", "testing", "asdf", "abc", "xyz", "na", "n/a", "none", "nothing", "idk", "dunno", "no",
  "nil", "null", "nope", "hi", "hello", "yes", "ok", "okay", "random", "blah", "lol", "hmm", ".", "..", "...", "-", "--"];
export const DISPOSABLE = ["mailinator.com", "yopmail.com", "guerrillamail.com", "10minutemail.com", "tempmail.com",
  "temp-mail.org", "trashmail.com", "sharklasers.com", "getnada.com", "dispostable.com", "maildrop.cc",
  "throwawaymail.com", "fakeinbox.com", "mintemail.com"];

// The fixed lines of the script. Override any of them with `messages` in the config.
export const DEFAULT_MESSAGES = {
  begin: "Type challenge to begin, practice to warm up, or help to look around.", // command words get the accent colour
  notFound: "Command not found. Try help.",
  goodbye: "See you.",
  firstQuestion: "A few quick questions first. Enter moves on. Choices take one key press.",
  reviewTitle: "Here's what you wrote.",
  reviewHint: "Press Enter to start the challenge, or type a number to edit that answer.",
  stopped: "Stopped. Nothing was sent.",
  practiceEmail: "Email (optional): lets Termer match difficulty to you across sessions. Enter to skip.",
};
// 256-colour terminal codes: https://en.wikipedia.org/wiki/ANSI_escape_code#8-bit
export const DEFAULT_THEME = { accent: 79, error: 203, success: 114 };

// Junk lists plus whatever the config adds, shared by the script and the server.
export function checks(c) {
  const extra = c.checks || {};
  const low = (xs) => (xs || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  return {
    junk: [...new Set([...JUNK, ...low(extra.extraJunk)])],
    disposable: [...new Set([...DISPOSABLE, ...low(extra.extraDisposableDomains)])],
    maxLinks: extra.maxLinks ?? 8,
  };
}

const TYPES = ["text", "name", "email", "links", "choice"];
const BUILTINS = ["challenge", "practice", "start", "help", "site", "web", "website", "clear", "exit", "quit", "logout"];
// Keys the script and the server already use for session details.
const RESERVED = ["id", "mode", "role", "idem", "pow", "consent", "os", "shell", "term", "cols", "commands", "eggs", "total", "status", "notes", "api_key"];

export function checkConfig(c) {
  const problems = [];
  const need = (ok, msg) => { if (!ok) problems.push(msg); };

  need(c && typeof c === "object", "termer.config.js must export an object");
  if (problems.length) throw configError(problems);
  need(c.company?.name, "company.name is missing");
  need(c.company?.prompt && /^[\w.-]{1,20}$/.test(c.company.prompt),
    "company.prompt must be a short word (letters, digits, - _ .), e.g. \"termer\"");
  need(c.role?.title, "role.title is missing");
  need(/^[A-Z0-9]{1,8}$/.test(c.idPrefix || ""), "idPrefix must be 1–8 capital letters or digits, e.g. \"TRM\"");
  need(Array.isArray(c.questions) && c.questions.length > 0, "questions must be a non-empty list");
  need(Array.isArray(c.nextSteps), "nextSteps must be a list of lines");

  const keys = new Set();
  for (const [i, q] of (c.questions || []).entries()) {
    const at = `questions[${i}]${q?.key ? ` (${q.key})` : ""}`;
    if (!q || typeof q !== "object") { problems.push(`${at} must be an object`); continue; }
    need(/^[a-z][a-z0-9_]{0,30}$/.test(q.key || ""), `${at}: key must be lowercase letters, digits or _, starting with a letter`);
    need(!keys.has(q.key), `${at}: key "${q.key}" is used twice`);
    need(!RESERVED.includes(q.key), `${at}: key "${q.key}" is reserved, pick another`);
    keys.add(q.key);
    need(TYPES.includes(q.type), `${at}: type must be one of ${TYPES.join(", ")}`);
    need(q.label, `${at}: label is missing`);
    need(q.prompt, `${at}: prompt is missing`);
    if (q.type === "choice") {
      need(Array.isArray(q.options) && q.options.length >= 2 && q.options.length <= 9,
        `${at}: a choice needs 2 to 9 options (candidates answer with one key press)`);
      for (const o of q.options || []) need(typeof o === "string" && o && !o.includes("|"), `${at}: options must be text without "|"`);
    } else {
      need(Number.isInteger(q.max) && q.max > 0, `${at}: max (the character limit) must be a positive number`);
      need((q.min || 0) <= (q.max || 0), `${at}: min is bigger than max`);
    }
  }
  if (c.questions?.length) {
    need(c.questions.some((q) => q.type === "email"), "one question needs type \"email\": it identifies the candidate and keeps it to one session per role");
    need(c.questions.filter((q) => q.type === "email").length <= 1, "only one question can have type \"email\"");
  }

  const cmds = new Set();
  for (const p of c.pages || []) {
    need(/^[a-z][a-z0-9-]{0,15}$/.test(p.command || ""), `page "${p.command}": command must be one lowercase word`);
    need(!BUILTINS.includes(p.command), `page "${p.command}": that command is built in, pick another`);
    need(!cmds.has(p.command), `page "${p.command}" is listed twice`);
    need(typeof p.body === "string", `page "${p.command}": body is missing`);
    cmds.add(p.command);
  }
  for (const [k, v] of Object.entries(c.messages || {})) {
    need(k in DEFAULT_MESSAGES, `messages.${k} isn't a message the script uses (${Object.keys(DEFAULT_MESSAGES).join(", ")})`);
    need(typeof v === "string" && v.trim() && !v.includes("\n"), `messages.${k} must be one line of text`);
  }
  for (const [k, v] of Object.entries(c.theme || {})) {
    need(k in DEFAULT_THEME, `theme.${k} isn't a colour the script uses (${Object.keys(DEFAULT_THEME).join(", ")})`);
    need(Number.isInteger(v) && v >= 0 && v <= 255, `theme.${k} must be a 256-colour code from 0 to 255`);
  }
  const ck = c.checks || {};
  need(ck.maxLinks === undefined || (Number.isInteger(ck.maxLinks) && ck.maxLinks >= 1 && ck.maxLinks <= 20),
    "checks.maxLinks must be a number from 1 to 20");
  for (const k of ["extraJunk", "extraDisposableDomains"]) {
    need(ck[k] === undefined || (Array.isArray(ck[k]) && ck[k].every((x) => typeof x === "string" && !/\s/.test(x.trim()))),
      `checks.${k} must be a list of single words`);
  }
  for (const h of c.hiddenCommands || []) {
    const runs = [].concat(h.run || []);
    need(runs.length > 0 && runs.every((r) => typeof r === "string" && r.trim()), "each hidden command needs run: \"text\" or a list of them");
    need(typeof h.reply === "string", `hidden command "${runs[0]}" needs a reply`);
    for (const r of runs) need(!/[*?[\]]/.test(r.replace(/\*$/, "")), `hidden command "${r}": only a trailing * is allowed as a wildcard`);
  }

  const a = c.arena || {};
  const roleIds = new Set();
  for (const [i, r] of (a.roles || []).entries()) {
    const at = `arena.roles[${i}]`;
    need(/^[a-z][a-z0-9-]{0,30}$/.test(r?.id || ""), `${at}: id must be lowercase letters, digits or -`);
    need(!roleIds.has(r?.id), `${at}: id "${r?.id}" is used twice`);
    roleIds.add(r?.id);
    need(r?.name, `${at}: name is missing`);
    need(Array.isArray(r?.faultClasses) && r.faultClasses.length && r.faultClasses.every((f) => FAULT_CLASSES.includes(f)),
      `${at}: faultClasses must be a non-empty list of ${FAULT_CLASSES.join(", ")}`);
    need(r?.difficulty === undefined || (Number.isInteger(r.difficulty) && r.difficulty >= 1 && r.difficulty <= 5), `${at}: difficulty must be 1–5`);
  }
  if (a.defaultRole !== undefined && a.roles?.length) need(roleIds.has(a.defaultRole), `arena.defaultRole "${a.defaultRole}" isn't one of the roles`);
  for (const k of ["timeLimitMinutes", "askCalls", "askTokens", "sessionBudgetUsd", "retentionDays", "sessionsPerHourPerIp", "improverBudgetUsd"]) {
    need(a[k] === undefined || (typeof a[k] === "number" && a[k] > 0), `arena.${k} must be a positive number`);
  }
  need(a.powDigits === undefined || (Number.isInteger(a.powDigits) && a.powDigits >= 0 && a.powDigits <= 4), "arena.powDigits must be 0–4");

  if (problems.length) throw configError(problems);
  return c;
}

function configError(problems) {
  return new Error("termer.config.js needs fixing:\n  - " + problems.join("\n  - "));
}

// ── server-side checks ──
export function rules(c) {
  const out = {};
  for (const q of c.questions) {
    out[q.key] = {
      label: q.label,
      required: q.required !== false,
      max: q.max || 0,
      min: q.min || 0,
      words: q.words || 0,
      kind: q.type,
      options: q.type === "choice" ? q.options : undefined,
      prose: q.type === "text" && q.prose !== false,
    };
  }
  return out;
}

// ── the script ──
// Everything from the config is single-quoted, so no answer, page or reply can run as code.
export const q = (s) => `'${String(s ?? "").replace(/'/g, `'\\''`)}'`;
const arr = (name, items) => `${name}=(\n${items.map((s) => "  " + q(s)).join("\n")}\n)`;
const lines = (s) => String(s ?? "").replace(/^\n+|\s+$/g, "").split("\n");
const printLines = (s) => `printf '%s\\n' ${lines(s).map(q).join(" ")}`;
const tag = (s) => s.toLowerCase().replace(/[^a-z0-9-]+/g, "");
const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function runCommand(origin, role) {
  const host = origin.startsWith("https://") ? origin.slice(8) : origin;
  return `curl -sL ${host}${role ? `/r/${role}` : ""} | bash`;
}

// The Windows twin: PowerShell has no bash, so it fetches the PowerShell client (src/termer.ps1)
export function runCommandWindows(origin, role) {
  return `irm ${origin}${role ? `/r/${role}` : ""}/ps | iex`;
}

// What both clients show, taken from the config once
function scriptData(c, { role, settings, byok } = {}) {
  const msg = { ...DEFAULT_MESSAGES, ...c.messages };
  const a = settings || arenaSettings(c);
  const practice = a.practice !== false;
  return {
    msg, practice,
    theme: { ...DEFAULT_THEME, ...c.theme },
    ck: checks(c),
    pages: [{ command: "help", body: helpPage(c, practice) }, ...(c.pages || [])],
    consent: (a.consent || []).map((l) => l.replace("{retention}", String(a.retentionDays ?? 90))),
    words: practice ? /\b(challenge|practice|help)\b/ : /\b(challenge|help)\b/,
    role: role || "",
    // ask for an optional API key: the Worker says whether it would use one (no operator key, BYOK on)
    byok: byok ?? a.byok !== false,
  };
}

// The PowerShell client. The whole config goes in as one line of JSON inside a single-quoted here-string,
// which PowerShell never expands, so nothing from the config can run as code. Non-ASCII is escaped, so the
// script is plain ASCII however Windows PowerShell 5.1 decodes the download.
export function renderPowerShell(template, c, origin, { role, settings, byok } = {}) {
  const d = scriptData(c, { role, settings, byok });
  const begin = d.msg.begin.split(d.words).filter(Boolean)
    .map((t) => ({ t, a: /^(challenge|practice|help)$/.test(t) && (d.practice || t !== "practice") }));
  const data = {
    api: origin,
    run: runCommandWindows(origin, role),
    role: d.role,
    practice: d.practice,
    byok: d.byok,
    prompt: c.company.prompt,
    title: `${c.company.name} · ${c.role.title}`,
    details: c.role.details || "",
    website: c.company.website || "",
    theme: d.theme,
    msg: d.msg,
    begin,
    consent: d.consent,
    questions: c.questions.map((x) => ({
      key: x.key, label: x.label, type: x.type, prompt: x.prompt, hint: x.hint || "",
      options: x.type === "choice" ? x.options : [], max: x.max || 0, min: x.min || 0, words: x.words || 0,
      required: x.required !== false, prose: x.type === "text" && x.prose !== false,
    })),
    junk: d.ck.junk.join(" "),
    disposable: d.ck.disposable.join(" "),
    maxLinks: d.ck.maxLinks,
    logo: c.logo && c.logo.trim() ? lines(c.logo) : [],
    intro: lines((c.intro || []).join("\n")),
    nextSteps: c.nextSteps.map((x) => "→ " + x),
    closing: c.closing ? lines(c.closing) : [],
    pages: Object.fromEntries(d.pages.map((p) => [p.command, lines(p.body)])),
    hidden: (c.hiddenCommands || []).map((h) => {
      const runs = [].concat(h.run).map(norm);
      return { runs, reply: lines(h.reply), id: h.id || tag(runs[0].replace(/\*$/, "")) || "egg" };
    }),
  };
  const json = JSON.stringify(data).replace(/[\u007f-\uffff]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
  const header = [
    "# ------------------------------------------------------------------",
    `#  ${c.company.name} - ${c.role.title}`,
    "#",
    "#  You're reading the script before running it. Good instinct.",
    "#",
    "#  What it does: shows a tiny shell. `challenge` asks a few intake",
    `#  questions, then runs a simulated debugging session against ${origin}:`,
    "#  each command you type there is sent to the server and recorded.",
    "#  What it doesn't do: install anything, read or write your files, or",
    "#  keep running after you're done.",
    "#",
    `#  Run it (PowerShell):   ${runCommandWindows(origin, role)}`,
    "#",
    "#  Termer by purvansh",
    "# ------------------------------------------------------------------",
  ].join("\n").replace(/[^\x00-\x7e]/g, "-");
  return template
    .replace(/^#: .*\n(\n)?/gm, "")
    .replace("__HEADER__", () => header)
    .replace("__CONFIG__", () => json);
}

export function renderScript(template, c, origin, { role, settings, byok } = {}) {
  const Q = c.questions;
  const run = runCommand(origin, role);
  const msg = { ...DEFAULT_MESSAGES, ...c.messages };
  const theme = { ...DEFAULT_THEME, ...c.theme };
  const ck = checks(c);
  const a = settings || arenaSettings(c);
  const practice = a.practice !== false;
  const words = practice ? /\b(challenge|practice|help)\b/ : /\b(challenge|help)\b/;
  const begin = msg.begin.split(words).filter(Boolean)
    .map((p) => (words.test(p) && /^(challenge|practice|help)$/.test(p) ? `"$A"${q(p)}"$N"` : q(p))).join("");
  const header = [
    "# ──────────────────────────────────────────────────────────────────",
    `#  ${c.company.name} · ${c.role.title}`,
    "#",
    "#  You're reading the script before running it. Good instinct.",
    "#",
    "#  What it does: shows a tiny shell. `challenge` asks a few intake",
    `#  questions, then runs a simulated debugging session against ${origin}:`,
    "#  each command you type there is sent to the server and recorded.",
    "#  What it doesn't do: install anything, read or write your files, or",
    "#  keep running after you're done.",
    "#",
    `#  Run it:   ${run}`,
    "#",
    "#  Termer by purvansh",
    "# ──────────────────────────────────────────────────────────────────",
  ].join("\n");

  const pages = [{ command: "help", body: helpPage(c, practice) }, ...(c.pages || [])];
  const hidden = (c.hiddenCommands || []).map((h) => {
    const runs = [].concat(h.run).map(norm);
    const pattern = runs.map((r) => (r.endsWith("*") ? q(r.slice(0, -1)) + "*" : q(r))).join("|");
    return `    ${pattern}) ${printLines(h.reply)}; add_egg ${q(h.id || tag(runs[0].replace(/\*$/, "")) || "egg")} ;;`;
  });
  const consent = (a.consent || []).map((l) => l.replace("{retention}", String(a.retentionDays ?? 90)));

  const config = [
    `API="\${TERMER_API:-${origin}}"`,
    `RUN=${q(run)}`,
    `ROLE=${q(role || "")}`,
    `PRACTICE=${practice ? 1 : 0}`,
    `BYOK=${(byok ?? a.byok !== false) ? 1 : 0}`,
    `ID_PREFIX=${q(c.idPrefix)}`,
    `PS_NAME=${q(c.company.prompt)}`,
    `TITLE=${q(`${c.company.name} · ${c.role.title}`)}`,
    `DETAILS=${q(c.role.details || "")}`,
    `WEBSITE=${q(c.company.website || "")}`,
    `ACCENT=${theme.accent}; ERROR=${theme.error}; SUCCESS=${theme.success}`,
    "",
    "# ── Messages ─────────────────────────────────────────────────────",
    `MSG_NOT_FOUND=${q(msg.notFound)}`,
    `MSG_GOODBYE=${q(msg.goodbye)}`,
    `MSG_FIRST=${q(msg.firstQuestion)}`,
    `MSG_REVIEW_TITLE=${q(msg.reviewTitle)}`,
    `MSG_REVIEW_HINT=${q(msg.reviewHint)}`,
    `MSG_STOPPED=${q(msg.stopped)}`,
    `MSG_PRACTICE_EMAIL=${q(msg.practiceEmail)}`,
    `begin_line() { printf '%s\\n' ${begin}; }`,
    `consent_text() {${consent.length ? `\n  ${printLines(consent.join("\n"))}\n` : " :; "}}`,
    "",
    "# ── Intake questions ─────────────────────────────────────────────",
    arr("KEYS", Q.map((x) => x.key)),
    arr("LABEL", Q.map((x) => x.label)),
    arr("TYPE", Q.map((x) => x.type)),
    arr("PROMPT", Q.map((x) => x.prompt)),
    arr("HINT", Q.map((x) => x.hint || "")),
    arr("OPT", Q.map((x) => (x.type === "choice" ? x.options.join("|") : ""))),
    `LIMIT=(${Q.map((x) => x.max || 0).join(" ")})`,
    `REQ=(${Q.map((x) => (x.required === false ? 0 : 1)).join(" ")})`,
    "# Junk checks. The server repeats every one of these, so editing this script doesn't get around them.",
    `MIN=(${Q.map((x) => x.min || 0).join(" ")})        # minimum characters`,
    `MINW=(${Q.map((x) => x.words || 0).join(" ")})       # minimum words`,
    `PROSE=(${Q.map((x) => (x.type === "text" && x.prose !== false ? 1 : 0)).join(" ")})      # must read like real words`,
    `JUNK=${q(` ${ck.junk.join(" ")} `)}`,
    `DISPOSABLE=${q(` ${ck.disposable.join(" ")} `)}`,
    `MAX_LINKS=${ck.maxLinks}`,
    "",
    "# ── Pages for the little shell ───────────────────────────────────",
    `logo() {${c.logo && c.logo.trim() ? `\n  ${printLines(c.logo)}\n` : " :; "}}`,
    `intro() {\n  ${printLines((c.intro || []).join("\n"))}\n}`,
    `next_steps() {${c.nextSteps.length ? `\n  ${printLines(c.nextSteps.map((s) => "→ " + s).join("\n"))}\n` : " :; "}}`,
    `closing() {${c.closing ? `\n  ${printLines(c.closing)}\n` : " :; "}}`,
    `PAGES=${q(` ${pages.map((p) => p.command).join(" ")} `)}`,
    "page() {",
    '  case "$1" in',
    ...pages.map((p) => `    ${q(p.command)}) ${printLines(p.body)} ;;`),
    "  esac",
    "}",
    "",
    "# Hidden commands. Found ones are recorded with the session.",
    "hidden() {",
    '  case "$1" in',
    ...hidden,
    "    *) return 1 ;;",
    "  esac",
    "}",
  ].join("\n");

  return template
    .replace(/^#: .*\n(\n)?/gm, "")
    .replace("__HEADER__", () => header)
    .replace("__CONFIG__", () => config);
}

function helpPage(c, practice) {
  const rows = [
    ["challenge", "start the arena challenge (15–40 minutes)"],
    ...(practice ? [["practice", "a practice session with a personal report (not reviewed)"]] : []),
    ...(c.pages || []).map((p) => [p.command, p.summary || ""]),
    ...(c.company.website ? [["site", "our website"]] : []),
    ["clear", "clear the screen"],
    ["exit", "leave"],
  ];
  const w = Math.max(...rows.map(([k]) => k.length)) + 3;
  const body = rows.map(([k, v]) => k.padEnd(w) + v).join("\n");
  return c.helpFooter ? `${body}\n\n${c.helpFooter}` : body;
}
