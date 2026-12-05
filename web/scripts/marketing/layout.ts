// The shell every marketing page shares: the head (the dealt palette, type and the kit's styles), the
// nav (dealt: nav-centre), the close and footer (dealt: close-word + footer-columns), the scripts.
//
// Deal (plan line 2): kind software; hero centred; palette stone-blueprint (a warm stone ground and the
// blue of an engineering blueprint, for a tool that inspects how engineers work); type instrument
// (Instrument Sans + DM Mono); radius sharp; nav nav-centre (re-dealt from nav-cards: no photographs);
// footer footer-columns; close close-word; rhythm surface-pairs; buttons tonal; mark wordmark;
// ground sand; effect painterly-landscape in the hero frame; moment liquid-type (its own section).
import { html, raw, type Raw } from "./html.ts";
import { ROLES, ROLE_TYPES } from "../../lib/roles.ts";
import { FOOTER_COPYRIGHT, type FooterData } from "../../islands/footer-copy.ts";

// Termer is a student project built in the open: the main action is reading its source
export const SOURCE = "https://github.com/purvanshh/Termer";
export const MAIN_ACTION = "See the source code";

const ARROW = raw('<svg class="m-arrow" viewBox="0 0 12 12" aria-hidden="true"><path class="m-arrow__stem" d="M1 6h8"/><path class="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5"/></svg>');
const CHEV = raw('<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>');
const SUN = raw('<svg class="tt-sun" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>');
const MOON = raw('<svg class="tt-moon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.2 10.1A5.6 5.6 0 0 1 5.9 2.8a5.6 5.6 0 1 0 7.3 7.3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>');

export const arrow = ARROW;

export type Page = {
  path: string; // "/" or "/how-it-works/"
  title: string;
  description: string;
  body: Raw;
  moments?: string[];
  css?: string[]; // extra fragment stylesheets under /assets
  diagrams?: boolean;
  navCurrent?: string;
  close?: { heading: string; line: string };
  islands?: string[]; // React islands under /islands, mounted into their own section
};

// Every page's footer is the cinematic footer island (islands/footer-reveal.tsx); footer.closing is its no-script form.
const FOOTER_ISLAND = "footer-reveal";
const islandsOf = (p: Page) => [...(p.islands || []), FOOTER_ISLAND];

const fontLink = "https://fonts.googleapis.com/css2?family=Instrument+Sans:wdth,wght@75..100,400..700&family=DM+Mono:wght@400;500&display=swap";

function head(p: Page): Raw {
  return html`<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${p.title}</title>
<meta name="description" content="${p.description}">
<meta property="og:type" content="website">
<meta property="og:title" content="${p.title}">
<meta property="og:description" content="${p.description}">
<meta property="og:image" content="/share.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<meta name="theme-color" content="#141412">
<!-- <link rel="canonical" href="https://termer.example/"> once the domain is known -->
<meta name="site-kind" content="software">
<meta name="page-type" content="software">
<script>(function(){var t;try{t=localStorage.getItem('theme')}catch(e){}if(t!=='light')document.documentElement.classList.add('dark')})()</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${fontLink}" rel="stylesheet">
<link rel="stylesheet" href="/assets/system.css">
<link rel="stylesheet" href="/assets/ui/cards.css">
<link rel="stylesheet" href="/assets/motion/motion.css">
<link rel="stylesheet" href="/assets/backgrounds/backgrounds.css">
<link rel="stylesheet" href="/assets/layout/layout.css">
<link rel="stylesheet" href="/assets/icons/icon.css">
<style>
:root {
  --p-bg: #dfdedb; --p-surface: #d3d2ce; --p-ink: #26251e; --p-muted: #5a5850;
  --p-accent: #2456d6; --p-accent-ink: #ffffff; --p-action: #2456d6; --p-action-ink: #ffffff;
  --p-inv-bg: #26251e; --p-inv-surface: #313029; --p-inv-ink: #dfdedb; --p-inv-muted: #9e9d99;
  --p-inv-accent: #dfdedb; --p-inv-accent-ink: #26251e; --p-inv-action: #dfdedb; --p-inv-action-ink: #26251e;
  --font-display: "Instrument Sans", system-ui, sans-serif;
  --font-text: "Instrument Sans", system-ui, sans-serif;
  --font-mono: "DM Mono", ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  --display-weight: 500;
  --display-tracking: -0.028em;
  --display-tracking-xl: -0.036em;
  --display-stretch: 96%;
  --ly-scale: 1.04;
}
/* the evening grade (the default; one click on the theme button sets the light grade): the same
   palette with the ground and the ink swapped, the blue lifted to 3:1 on the dark ground */
html.dark {
  --p-bg: #141412; --p-surface: #1d1d1a; --p-ink: #e6e5e1; --p-muted: #a3a199;
  --p-accent: #6d93f5; --p-accent-ink: #0d1015; --p-action: #6d93f5; --p-action-ink: #0d1015;
  --p-inv-bg: #dfdedb; --p-inv-surface: #d3d2ce; --p-inv-ink: #26251e; --p-inv-muted: #55534b;
  --p-inv-accent: #26251e; --p-inv-accent-ink: #dfdedb; --p-inv-action: #2456d6; --p-inv-action-ink: #ffffff;
}
</style>
<link rel="stylesheet" href="/assets/ui/base.css">
${(p.css || []).map((c) => html`<link rel="stylesheet" href="/assets/${c}">\n`)}
${p.diagrams ? html`<link rel="stylesheet" href="/assets/diagrams/diagram.css">` : ""}
<link rel="stylesheet" href="/site.css">
<link rel="stylesheet" href="/islands/islands.css">
<script>document.documentElement.classList.add('m-enter');setTimeout(()=>document.documentElement.classList.add('m-enter-done'),700)</script>
<script src="/assets/backgrounds/backgrounds.js"></script>
${p.moments?.length ? html`<script>document.documentElement.classList.add('mo-js');setTimeout(()=>document.documentElement.classList.add('mo-safe'),2500)</script>
<link rel="modulepreload" href="/assets/moments/moments.js">
<link rel="modulepreload" href="/assets/moments/lib.js">
${p.moments.map((m) => html`<link rel="modulepreload" href="/assets/moments/${m}/moment.js">\n`)}` : ""}`;
}

export const NAV = [
  { label: "Product", href: "/#product" },
  { label: "Rubric", href: "/#rubric" },
  { label: "Roles", href: "/#roles", menu: true },
  { label: "Calibration", href: "/how-it-works/#calibration" },
];

function nav(p: Page): Raw {
  const local = (href: string) => (p.path === "/" && href.startsWith("/#") ? href.slice(1) : href);
  return html`<header class="nav nav--centre">
  <div class="wrap nav__bar">
    <a class="skip-link" href="#top">Skip to content</a>
    <a class="nav__logo" href="/">Termer</a>
    <nav class="nav__links" aria-label="Main">
      ${NAV.map((n) => n.menu
        ? html`<div class="nav__item">
        <a class="nav__link" href="${local(n.href)}">${n.label} ${CHEV}</a>
        <div class="nav__menu">
          <div class="wrap grid">
            <div class="menu-col span-3">
              <p class="t-label">Live today</p>
              ${(["backend", "sre", "fullstack"] as const).map((r) => html`<a href="/for/${r}/">${ROLES[r].label}<span>${ROLES[r].short} challenges on live fault classes</span></a>`)}
            </div>
            <div class="menu-col span-3">
              <p class="t-label">Partly live</p>
              ${(["frontend", "data", "ml"] as const).map((r) => html`<a href="/for/${r}/">${ROLES[r].label}<span>Shared faults now, ${ROLES[r].short.toLowerCase()} faults next</span></a>`)}
            </div>
          </div>
        </div>
      </div>`
        : html`<div class="nav__item"><a class="nav__link" href="${local(n.href)}"${p.navCurrent === n.label ? raw(' aria-current="page"') : ""}>${n.label}</a></div>`)}
    </nav>
    <div class="nav__actions">
      <button class="btn btn--secondary theme-toggle" type="button" data-theme-toggle aria-label="Switch to light theme">${SUN}${MOON}</button>
      <a class="btn btn--primary" href="${SOURCE}">${MAIN_ACTION}</a>
    </div>
    <button class="nav__toggle" type="button" aria-expanded="false" aria-label="Menu">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 5h14M2 13h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
    </button>
  </div>
</header>`;
}

const DEFAULT_CLOSE = { heading: "Hire engineers by watching them think.", line: "Every challenge runs in a terminal in the browser, and every line of Termer is open to read." };

function closing(p: Page, opts = DEFAULT_CLOSE): Raw {
  const local = (href: string) => (p.path === "/" && href.startsWith("/#") ? href.slice(1) : href);
  // what the footer island shows: the page's own closing line and the site's links
  const island: FooterData = {
    line: opts.line,
    primary: [
      { label: MAIN_ACTION, href: SOURCE, icon: "code", accent: true },
      { label: "Try a challenge", href: "/docs/run-a-challenge/", icon: "terminal" },
    ],
    secondary: [
      { label: "Product", href: local("/#product") },
      { label: "Rubric", href: local("/#rubric") },
      { label: "How it works", href: "/how-it-works/" },
      { label: "Sign in", href: "/app/" },
    ],
  };
  return html`<footer class="footer closing" id="contact" aria-labelledby="close-h">
  <div class="wrap">
    <div class="closing__cta close--word">
      <div class="section-head--split">
        <div><h2 id="close-h">${opts.heading}</h2><p class="t-lead">${opts.line}</p></div>
        <a class="btn btn--primary" href="${SOURCE}">${MAIN_ACTION}${ARROW}</a>
      </div>
      <p class="close__word" aria-hidden="true">Termer</p>
    </div>
    <div class="closing__links">
      <div class="grid">
        <div class="span-4 stack-4">
          <a class="nav__logo" href="/">Termer</a>
          <p class="footer__lede">Terminal hiring tests, scored on process. A student project by purvansh, built to learn how engineering work can be measured.</p>
        </div>
        <div class="span-2 footer__col"><h3>Product</h3><ul>
          <li><a href="${local("/#product")}">Product</a></li>
          <li><a href="${local("/#rubric")}">Rubric</a></li>
          <li><a href="/how-it-works/">How it works</a></li>
        </ul></div>
        <div class="span-2 footer__col"><h3>Roles</h3><ul>
          ${ROLE_TYPES.slice(0, 3).map((r) => html`<li><a href="/for/${r}/">${ROLES[r].short}</a></li>`)}
        </ul></div>
        <div class="span-2 footer__col"><h3>More roles</h3><ul>
          ${ROLE_TYPES.slice(3).map((r) => html`<li><a href="/for/${r}/">${ROLES[r].short}</a></li>`)}
        </ul></div>
        <div class="span-2 footer__col"><h3>Project</h3><ul>
          <li><a href="${SOURCE}">Source code</a></li>
          <li><a href="/docs/run-a-challenge/">For candidates</a></li>
          <li><a href="/app/">Sign in</a></li>
        </ul></div>
      </div>
      <div class="footer__legal">
        <span>${FOOTER_COPYRIGHT}</span>
        <div class="socials"></div>
      </div>
    </div>
  </div>
  <script type="application/json" id="footer-data">${raw(JSON.stringify(island).replace(/</g, "\\u003c"))}</script>
</footer>`;
}

export function page(p: Page): string {
  return `<!doctype html>
<html lang="en" data-type="software" data-radius="sharp" data-ground="sand" data-buttons="tonal" data-motion>
<head>
${head(p)}
</head>
<body>
<!-- type: software
     deal: hero centred, nav nav-centre (re-dealt from nav-cards), close close-word, footer footer-columns,
     rhythm surface-pairs, buttons tonal, mark wordmark, ground sand, effect painterly-landscape (hero frame)
     moments: ${(p.moments || []).join(", ") || "none on this page"} -->
${nav(p)}
${p.body}
${closing(p, p.close)}
<script type="module" src="/assets/system.js"></script>
<script type="module" src="/assets/motion/motion.js"></script>
<script type="module" src="/assets/layout/layout.js"></script>
${p.diagrams ? '<script type="module" src="/assets/diagrams/mount.js"></script>' : ""}
<script src="/site.js" defer></script>
${islandsOf(p).map((i) => `<script type="module" src="/islands/${i}.js"></script>`).join("\n")}
</body>
</html>
`;
}
