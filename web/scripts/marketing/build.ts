// Generates the static marketing pages into public/ (pnpm marketing; runs before dev and build).
// Node runs this TypeScript directly (type stripping), so it shares lib/roles.ts and the fixtures with
// the app without a bundler.
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { page, type Page } from "./layout.ts";
import { landing } from "./pages/landing.ts";
import { rolePage } from "./pages/role.ts";
import { docs, howItWorks } from "./pages/other.ts";
import { ROLE_TYPES } from "../../lib/roles.ts";
import { buildIslands } from "./islands.ts";

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, "../../public");

const pages: Page[] = [landing(), ...ROLE_TYPES.map(rolePage), howItWorks(), docs()];

for (const p of pages) {
  const dir = join(pub, p.path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), page(p));
}
for (const f of ["site.css", "site.js"]) copyFileSync(join(here, "static", f), join(pub, f));
// still frames of the roles' liquid metal: the ground before its shader mounts and wherever WebGL is refused
mkdirSync(join(pub, "metal"), { recursive: true });
for (const f of readdirSync(join(here, "static", "metal"))) copyFileSync(join(here, "static", "metal", f), join(pub, "metal", f));
// the launch film and its poster (the one file of video/ that ships; the rest of video/ is ignored)
mkdirSync(join(pub, "film"), { recursive: true });
for (const f of readdirSync(join(here, "static", "film"))) copyFileSync(join(here, "static", "film", f), join(pub, "film", f));
await buildIslands();
console.log(`marketing: ${pages.length} page(s) → public/ (${pages.map((p) => p.path).join(" ")})`);
