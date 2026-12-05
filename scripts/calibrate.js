// Offline calibration harness and CI regression gate.
//
//   npm run calibrate                 design anchors + archetype scores for every template
//   npm run calibrate -- --gate       fail (exit 1) if any design anchor breaks, or if κ against the
//                                     golden set (calibration/golden.json, if present) drops more than
//                                     0.05 below calibration/baseline.json
//   npm run calibrate -- --baseline   write the current κ as the new baseline
//
// The golden set is real human labels exported from the dashboard (one entry per session:
// { spec, events, summary, human: {dimension: score} }). Without it, only the design anchors run.
// The judge used is the one configured by env (mock/heuristic without ANTHROPIC_API_KEY).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { TEMPLATES, instantiate } from "../src/arena/challenges.js";
import { ARCHETYPES, ANCHORS_EXPECTED, play, genericArchetypes } from "../src/arena/archetypes.js";
import { judgeSession } from "../src/arena/judge.js";
import { makeLLM } from "../src/arena/llm.js";
import { SEED_VERSION, DIMENSIONS } from "../src/arena/rubric.js";
import { kappaReport, compareReports } from "../src/arena/kappa.js";

const gate = process.argv.includes("--gate");
const writeBaseline = process.argv.includes("--baseline");
const llm = makeLLM(process.env);
const problems = [];
console.log(`Judge: ${llm.mode === "mock" ? "heuristic (mock mode)" : llm.model("judge")}\n`);

// 1. Design anchors on the template the named archetypes are written for, across seeds.
for (const seed of [3, 7, 19, 33, 58]) {
  const spec = instantiate("net-edge-502", seed);
  const overall = {};
  for (const [name, fn] of Object.entries(ARCHETYPES)) {
    const { events, summary } = await play(spec, fn(spec));
    overall[name] = (await judgeSession({ llm, env: process.env, spec, events, summary, version: SEED_VERSION })).overall;
  }
  for (const a of ANCHORS_EXPECTED) {
    if (!(overall[a.better] > overall[a.worse])) problems.push(`seed ${seed}: ${a.better} (${overall[a.better]}) should beat ${a.worse} (${overall[a.worse]}): ${a.why}`);
  }
  if (overall.give_up !== null) problems.push(`seed ${seed}: give_up should be INCOMPLETE`);
}

// 2. Generic archetypes on every template: the careful engineer must beat the speed demon everywhere.
console.log("template".padEnd(22) + ["careful", "delegator", "speed_demon", "shotgun", "looper", "give_up"].map((k) => k.padStart(12)).join(""));
for (const t of TEMPLATES) {
  const spec = t.build(11);
  const arch = genericArchetypes(spec);
  const row = {};
  for (const [k, cmds] of Object.entries(arch)) {
    const { events, summary } = await play(spec, cmds);
    row[k] = (await judgeSession({ llm, env: process.env, spec, events, summary, version: SEED_VERSION })).overall;
  }
  console.log(t.id.padEnd(22) + Object.values(row).map((v) => String(v ?? "INCOMPLETE").padStart(12)).join(""));
  if (!(row.careful > row.speed_demon)) problems.push(`${t.id}: careful (${row.careful}) should beat speed_demon (${row.speed_demon})`);
}

// 3. Golden set κ, if real human labels have been exported.
const goldenPath = "calibration/golden.json";
if (existsSync(goldenPath)) {
  const golden = JSON.parse(readFileSync(goldenPath, "utf8"));
  const rows = [];
  for (const g of golden) {
    const r = await judgeSession({ llm, env: process.env, spec: g.spec, events: g.events, summary: g.summary, version: SEED_VERSION });
    if (r.scores) rows.push({ judge: r.scores, human: g.human });
  }
  const report = kappaReport(rows);
  console.log(`\nGolden set: ${rows.length} sessions, κ overall ${report.overall}, primary min ${report.primary_min}`);
  for (const d of DIMENSIONS) console.log(`  ${d.padEnd(20)} κ ${report.per_dimension[d].kappa ?? "n/a"}  bias ${report.per_dimension[d].bias ?? "n/a"}`);
  if (existsSync("calibration/baseline.json")) {
    const cmp = compareReports(report, JSON.parse(readFileSync("calibration/baseline.json", "utf8")));
    if (cmp.regression) problems.push(...cmp.problems.map((p) => `golden set: ${p}`));
  }
  if (writeBaseline) { mkdirSync("calibration", { recursive: true }); writeFileSync("calibration/baseline.json", JSON.stringify(report, null, 2)); console.log("Wrote calibration/baseline.json"); }
} else {
  console.log(`\nNo ${goldenPath} yet: export human-reviewed sessions from the dashboard to measure κ.`);
}

if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  if (gate) process.exit(1);
} else console.log("\nAll design anchors hold.");
