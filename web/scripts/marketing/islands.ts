// Builds the marketing pages' React islands with esbuild (React and motion in a shared chunk), plus one
// Tailwind stylesheet compiled from the island components only (no preflight, so the kit keeps its base).
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

export async function buildIslands() {
  // the islands share one copy of React (and motion) through split chunks; old chunks go first
  const out = join(root, "public/islands");
  // public/islands is generated (and gitignored), so a fresh clone does not have it yet
  mkdirSync(out, { recursive: true });
  for (const f of readdirSync(out, { withFileTypes: true })) if (f.isFile() && f.name.startsWith("chunk-")) rmSync(join(out, f.name));
  await build({
    absWorkingDir: root,
    entryPoints: ["islands/hero-termer.tsx", "islands/rubric-deal.tsx", "islands/process-aperture.tsx", "islands/footer-reveal.tsx", "islands/roles-metal.tsx"],
    outdir: "public/islands",
    bundle: true,
    splitting: true,
    chunkNames: "chunk-[hash]",
    minify: true,
    format: "esm",
    jsx: "automatic",
    target: "es2022",
    tsconfig: "tsconfig.json",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "warning",
  });
  execFileSync(join(root, "node_modules/.bin/tailwindcss"), ["-i", "islands/islands.css", "-o", "public/islands/islands.css", "--minify"], { cwd: root, stdio: "pipe" });
  // a component's own stylesheet (a CSS module) comes out beside its island: it joins islands.css, the one
  // island stylesheet every page links
  const extra = readdirSync(out).filter((f) => f.endsWith(".css") && f !== "islands.css");
  if (extra.length) {
    appendFileSync(join(out, "islands.css"), extra.map((f) => readFileSync(join(out, f), "utf8")).join("\n"));
    for (const f of extra) rmSync(join(out, f));
  }
}
