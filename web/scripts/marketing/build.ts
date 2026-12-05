// Generates the static marketing pages into public/ (pnpm marketing; runs before dev and build).
// Node runs this TypeScript directly (type stripping), so it shares lib/roles.ts and the fixtures with
// the app without a bundler.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { page, type Page } from "./layout.ts";
import { landing } from "./pages/landing.ts";
import { rolePage } from "./pages/role.ts";
import { docs, howItWorks, pricing } from "./pages/other.ts";
import { ROLE_TYPES } from "../../lib/roles.ts";
import { buildIslands } from "./islands.ts";

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, "../../public");

const pages: Page[] = [landing(), ...ROLE_TYPES.map(rolePage), howItWorks(), pricing(), docs()];

for (const p of pages) {
  const dir = join(pub, p.path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), page(p));
}
for (const f of ["site.css", "site.js"]) copyFileSync(join(here, "static", f), join(pub, f));
await buildIslands();
console.log(`marketing: ${pages.length} page(s) → public/ (${pages.map((p) => p.path).join(" ")})`);
