import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

// The whole site ships as a static export (out/): the recruiter app is client-rendered against
// lib/api (mocks by default), and the marketing pages are plain HTML generated into public/ by
// scripts/marketing (they use the design kit in public/assets, which must not be hydrated by React).
const MARKETING = ["", "/how-it-works", "/pricing", "/docs/run-a-challenge", "/for/:role"];

const dev = process.env.NODE_ENV === "development";

const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: { root: fileURLToPath(new URL(".", import.meta.url)) },
  // Dev only: serve the generated marketing pages at their clean URLs (a static host does this itself).
  ...(dev ? { rewrites } : {}),
};

async function rewrites() {
    return {
      beforeFiles: MARKETING.flatMap((p) => [
        { source: `${p}/`, destination: `${p}/index.html` },
        ...(p ? [{ source: p, destination: `${p}/index.html` }] : []),
      ]),
      afterFiles: [],
      fallback: [],
    };
}

export default config;
