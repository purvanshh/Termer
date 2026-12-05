// Simulates a cohort against a running Termer, so you can watch the whole loop work:
// sessions → judge → review queue → human reviews → improver (calibration, proposals, generation).
//
//   npm run play -- [origin] [--sessions 12] [--review] [--bias recovery:-1] [--improve]
//
//   --review       a simulated reviewer reviews every judged session (scores = judge ± bias)
//   --bias d:n     the simulated reviewer systematically disagrees on dimension d by n points,
//                  which the improver should detect and try to correct with a rubric proposal
//   --improve      run the improver at the end and print what it did
//
// Needs ADMIN_TOKEN (env or .dev.vars). Uses each challenge's reference fix via the admin API.
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { genericArchetypes } from "../src/arena/archetypes.js";

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
const origin = (args.find((a) => /^https?:\/\//.test(a)) || "http://localhost:8787").replace(/\/$/, "");
const N = Number(flag("--sessions", 12));
const doReview = args.includes("--review");
const doImprove = args.includes("--improve");
const [biasDim, biasBy] = (flag("--bias", "") || ":").split(":");
const vars = existsSync(".dev.vars") ? Object.fromEntries(readFileSync(".dev.vars", "utf8").split("\n").filter((l) => /^\w+=/.test(l)).map((l) => [l.split("=")[0], l.slice(l.indexOf("=") + 1)])) : {};
const ADMIN = process.env.ADMIN_TOKEN || vars.ADMIN_TOKEN;
if (!ADMIN) { console.error("Set ADMIN_TOKEN (or create .dev.vars)."); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const admin = async (path, opts = {}) => {
  const r = await fetch(origin + "/api" + path, { method: opts.method || "GET", headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path}: ${j.error}`);
  return j;
};

const kinds = ["careful", "delegator", "speed_demon", "shotgun", "looper", "give_up"];
const stamp = Date.now();
const made = [];
for (let i = 0; i < N; i++) {
  const kind = kinds[i % kinds.length];
  const [nonce, digits] = (await (await fetch(origin + "/arena/pow")).text()).trim().split(" ");
  let pow = "";
  if (Number(digits) > 0) for (let k = 0; ; k++) if (createHash("sha256").update(`${nonce}:${k}`).digest("hex").startsWith("0".repeat(Number(digits)))) { pow = `${nonce}:${k}`; break; }
  const mode = i % 4 === 3 ? "practice" : "hiring";
  const form = new URLSearchParams({ mode, idem: `play-${stamp}-${i}`, pow, consent: "1", name: `Sim ${kind.replace("_", " ")} ${i}`, email: `sim-${stamp}-${i}@example.com`, links: "", experience: "1–3 years" });
  const res = await fetch(origin + "/arena/session", { method: "POST", body: form });
  const text = await res.text();
  if (res.status !== 200) { console.error(`session ${i}: ${res.status} ${text.trim()}`); continue; }
  const [, sid, token] = text.split("\n")[0].split(" ");
  const { spec } = await admin(`/sessions/${sid}/export`);
  let cseq = 0;
  for (const c of genericArchetypes(spec)[kind]) {
    const r = await fetch(`${origin}/arena/s/${sid}/cmd`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: new URLSearchParams({ input: c, cseq: String(++cseq) }) });
    if (r.status === 410) break;
  }
  made.push({ sid, kind, mode, title: spec.title });
  process.stdout.write(`  ${String(i + 1).padStart(2)}. ${kind.padEnd(12)} ${mode.padEnd(8)} ${spec.title}\n`);
}

console.log("\nWaiting for the judge…");
const judged = [];
for (const m of made) {
  for (let t = 0; t < 80; t++) {
    const d = await admin(`/sessions/${m.sid}`);
    if (d.session.judge_status !== "pending") { judged.push({ ...m, d }); break; }
    await sleep(500);
  }
}
for (const { kind, d } of judged) console.log(`  ${kind.padEnd(12)} ${d.session.status.padEnd(10)} overall ${String(d.session.overall ?? "–").padEnd(5)} review: ${d.session.review_status}`);

if (doReview) {
  let n = 0;
  for (const { sid, d } of judged) {
    const j = d.judge[0];
    if (!j?.scores) continue;
    const scores = { ...j.scores };
    if (biasDim && scores[biasDim] !== null && scores[biasDim] !== undefined) scores[biasDim] = Math.max(1, Math.min(5, scores[biasDim] + Number(biasBy)));
    await admin(`/sessions/${sid}/review`, { method: "POST", body: { scores, decision: "hold", reason_code: biasDim ? (Number(biasBy) < 0 ? "judge_too_lenient" : "judge_too_harsh") : "agree",
      note: biasDim ? `Simulated reviewer: ${biasDim} looks ${Number(biasBy) < 0 ? "overrated" : "underrated"} here.` : "", reviewer: "simulated-reviewer" } });
    n++;
  }
  console.log(`\nReviewed ${n} session(s)${biasDim ? ` with a ${biasBy} bias on ${biasDim}` : ""}.`);
}

if (doImprove) {
  console.log("\nRunning the improver…");
  const run = await admin("/improve", { method: "POST" });
  for (const a of run.actions) console.log(`  [${a.kind}] ${a.detail}`);
}
console.log(`\nOpen ${origin}/admin to see it all.`);
