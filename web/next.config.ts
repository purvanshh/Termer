import type { NextConfig } from "next";

// The whole site ships as a static export (out/): the recruiter app is client-rendered against
// lib/api (mocks by default), and the marketing pages are plain HTML generated into public/ by
// scripts/marketing (they use the design kit in public/assets, which must not be hydrated by React).
const MARKETING = ["", "/how-it-works", "/pricing", "/docs/run-a-challenge", "/for/:role"];

const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  // Dev only: serve the generated marketing pages at their clean URLs (a static host does this itself).
  async rewrites() {
    if (process.env.NODE_ENV !== "development") return [];
    return {
      beforeFiles: MARKETING.flatMap((p) => [
        { source: `${p}/`, destination: `${p}/index.html` },
        ...(p ? [{ source: p, destination: `${p}/index.html` }] : []),
      ]),
      afterFiles: [],
      fallback: [],
    };
  },
};

export default config;
