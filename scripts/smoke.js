// End-to-end check against a running server (npm run dev, with .dev.vars from .dev.vars.example).
//
//   npm run smoke [origin]
//
// 1. Runs the real bash client the way a candidate would (front shell → challenge → consent →
//    intake → a few arena commands → quit), with keystrokes typed from a file.
// 2. Plays a full hiring session over the HTTP API, solving it with the challenge's reference fix
//    (read through the admin API), then waits for the close saga to judge it.
// 3. Exercises the reviewer loop: review the session, run the improver, check the dashboard API.
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import config from "../termer.config.js";

const origin = (process.argv[2] || "http://localhost:8787").replace(/\/$/, "");
const vars = existsSync(".dev.vars") ? Object.fromEntries(readFileSync(".dev.vars", "utf8").split("\n").filter((l) => /^\w+=/.test(l)).map((l) => [l.split("=")[0], l.slice(l.indexOf("=") + 1)])) : {};
const ADMIN = process.env.ADMIN_TOKEN || vars.ADMIN_TOKEN;
const ok = (msg) => console.log(`✓ ${msg}`);
const fail = (msg, extra = "") => { console.error(`✗ ${msg}${extra ? "\n" + extra : ""}`); process.exit(1); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const admin = async (path, opts = {}) => {
  const r = await fetch(origin + "/api" + path, { method: opts.method || "GET", headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) fail(`admin ${path} → ${r.status}`, JSON.stringify(j));
  return j;
};

// ── 1. the bash client ──
const res = await fetch(origin + "/").catch((e) => fail(`Can't reach ${origin}: ${e.message}. Is \`npm run dev\` running?`));
const script = await res.text();
if (!res.ok || !script.startsWith("#!")) fail(`${origin} didn't return the script`, script.slice(0, 300));

const stamp = Date.now();
const intake = config.questions.map((q) => {
  switch (q.type) {
    case "choice": return "2";
    case "email": return `smoke-${stamp}@example.com\n`;
    case "links": return "github.com/example\n";
    case "name": return "Ada Lovelace\n";
    default: return "A careful answer with enough real words in it\n";
  }
}).join("");
// the optional API key prompt (when the Worker would use one) gets Enter: this run stays deterministic
const keyPrompt = /^BYOK=1$/m.test(script) ? "\n" : "";
const keys = ["help\n", "whoami\n", "challenge\n", "y", intake, keyPrompt, "\n", "help\n", "ps\n", "curl -i http://shop.internal/\n", "submit\n", "quit\n", "y"].join("");
const dir = mkdtempSync(join(tmpdir(), "termer-"));
writeFileSync(join(dir, "tty"), keys);
const out = spawnSync("bash", [], { input: script, encoding: "utf8", env: { ...process.env, ANTHROPIC_API_KEY: "", TERMER_TTY: join(dir, "tty"), TERMER_API: origin }, timeout: 120000 });
const transcript = out.stdout + out.stderr;
for (const [needle, what] of [["Someone who reads the manual", "hidden command"], ["Before you start", "consent"], ["Here's what you wrote", "intake review"],
  ["simulated machine", "session welcome"], ["NAME", "ps in the arena"], ["FAIL", "submit (generic failure)"], ["Session closed", "receipt"]]) {
  if (!transcript.includes(needle)) fail(`bash client: expected ${what} ("${needle}")`, transcript.slice(-3000));
}
ok("bash client: front shell → consent → intake → arena → submit → quit");

if (!ADMIN) { console.log("(set ADMIN_TOKEN or create .dev.vars to run the API part)"); process.exit(0); }

// ── 2. a full session over the API ──
const pow = await (await fetch(origin + "/arena/pow")).text();
let powAnswer = "";
const [nonce, digits] = pow.trim().split(" ");
if (Number(digits) > 0) {
  const { createHash } = await import("node:crypto");
  for (let i = 0; ; i++) if (createHash("sha256").update(`${nonce}:${i}`).digest("hex").startsWith("0".repeat(Number(digits)))) { powAnswer = `${nonce}:${i}`; break; }
}
const form = new URLSearchParams({ mode: "hiring", role: "", idem: `smoke-${stamp}`, pow: powAnswer, consent: "1", name: "Grace Hopper", email: `grace-${stamp}@example.com`, links: "", experience: "6+ years" });
const created = await fetch(origin + "/arena/session", { method: "POST", body: form });
const body = await created.text();
if (created.status !== 200) fail(`create session → ${created.status}`, body);
const [, sid, token] = body.split("\n")[0].split(" ");
ok(`session created ${sid.slice(0, 8)}`);
const again = await (await fetch(origin + "/arena/session", { method: "POST", body: form })).text();
if (!again.startsWith(`SESSION ${sid} `)) fail("idempotency key didn't return the same session", again);
ok("idempotent session creation");

const detail = await admin(`/sessions/${sid}/export`);
const spec = detail.spec;
let cseq = 0;
const cmd = async (input) => {
  const r = await fetch(`${origin}/arena/s/${sid}/cmd`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: new URLSearchParams({ input, cseq: String(++cseq) }) });
  return { status: r.status, text: await r.text() };
};
const first = await cmd("curl -i http://shop.internal/");
const replay = await fetch(`${origin}/arena/s/${sid}/cmd`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: new URLSearchParams({ input: "curl -i http://shop.internal/", cseq: "1" }) });
if (replay.headers.get("x-termer-replayed") !== "1" || (await replay.text()) !== first.text) fail("a retried command wasn't served exactly once");
ok("exactly-once command retries");
await cmd("ps");
await cmd(`ask My service returns errors after a deploy. Here's what curl shows: ${first.text.split("\n")[0]}. What should I check first?`);
for (const c of spec.reference_fix) await cmd(c);
const sub = await cmd("submit");
if (!sub.text.startsWith("PASS")) fail(`reference fix didn't pass for ${spec.title}`, sub.text);
ok(`solved "${spec.title}"`);
await cmd(`explain\n${spec.root_cause}`);
const bye = await cmd("quit");
if (bye.status !== 410) fail(`quit → ${bye.status}`, bye.text);
const bad = await fetch(`${origin}/arena/s/${sid}/cmd`, { method: "POST", headers: { authorization: "Bearer nope" }, body: new URLSearchParams({ input: "ls" }) });
if (bad.status !== 401) fail("a forged session token was accepted");
ok("session closed; forged tokens refused");

let s;
for (let i = 0; i < 60; i++) {
  s = (await admin(`/sessions/${sid}`)).session;
  if (s.judge_status !== "pending") break;
  await sleep(500);
}
if (s.judge_status === "pending") fail("the close saga never judged the session");
const judged = await admin(`/sessions/${sid}`);
const j = judged.judge[0];
if (!j?.scores || s.status === "ACTIVE") fail("no judge result", JSON.stringify(judged.session));
ok(`judged: ${s.status}, overall ${s.overall} (${j.judge}, ${j.judge_version}), review ${s.review_status}`);
if (judged.events.length < 5) fail("command log missing from D1");
ok(`${judged.events.length} events in the command log`);

// ── 3. reviewer + improver ──
await admin(`/sessions/${sid}/review`, { method: "POST", body: { scores: { ...j.scores, recovery: Math.max(1, (j.scores.recovery || 3) - 1) }, decision: "advance", reason_code: "judge_too_lenient", note: "smoke test review", reviewer: "smoke" } });
ok("human review stored (override + calibration label)");
const run = await admin("/improve", { method: "POST" });
ok(`improver ran: ${run.actions.length} action(s)`);
const ov = await admin("/overview");
if (!ov.sessions.total) fail("overview has no sessions");
ok(`overview: ${ov.sessions.total} sessions, LLM ${ov.llm.mode}, judge ${ov.judge.active}`);
const csv = await fetch(origin + "/api/export.csv", { headers: { authorization: `Bearer ${ADMIN}` } });
if (!(await csv.text()).startsWith("id,created_at")) fail("CSV export");
ok("CSV export");
const dash = await (await fetch(origin + "/admin")).text();
if (!dash.includes("Termer Dashboard")) fail("dashboard page");
ok("dashboard served");
console.log("\nAll good.");
