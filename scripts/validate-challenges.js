// Validates every built-in template across many seeds (pass@k, determinism, non-triviality),
// plus any spec files you pass: npm run validate:challenges -- my-challenge.json
import { readFileSync } from "node:fs";
import { TEMPLATES } from "../src/arena/challenges.js";
import { validateChallenge } from "../src/arena/validate.js";

const seeds = Number(process.env.SEEDS || 50);
let bad = 0;
for (const t of TEMPLATES) {
  const fails = [];
  for (let s = 1; s <= seeds; s++) {
    const v = await validateChallenge(t.build(s));
    if (!v.ok) fails.push(`seed ${s}: ${v.reasons.join("; ")}`);
  }
  console.log(`${fails.length ? "✗" : "✓"} ${t.id.padEnd(22)} ${seeds - fails.length}/${seeds} seeds valid`);
  fails.slice(0, 3).forEach((f) => console.log("    " + f));
  bad += fails.length;
}
for (const file of process.argv.slice(2)) {
  const v = await validateChallenge(JSON.parse(readFileSync(file, "utf8")));
  console.log(`${v.ok ? "✓" : "✗"} ${file}: ${v.ok ? `pass@5 ${v.pass_at_k}` : v.reasons.join("; ")}`);
  if (!v.ok) bad++;
}
process.exit(bad ? 1 : 0);
