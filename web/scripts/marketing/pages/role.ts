// /for/<role>: one page per role. Plan: hero (split: the role's lead beside a recorded session),
// coverage (the fault classes, live or coming soon, and the role's weights: the page's one table),
// rationale (split-text-left: a sample judge rationale from a recorded session), the close.
import { html, type Raw } from "../html.ts";
import type { Page } from "../layout.ts";
import { DIMENSION_LABELS, FAULTS, LIVE_FAULTS, ROLES, isLive } from "../../../lib/roles.ts";
import type { Dimension, FaultClass, RoleType } from "../../../lib/api/types.ts";
import { challengeOf, logOf, rationaleCard, sessionById, splitHero, termLines, terminal } from "./shared.ts";

const PLURAL: Record<RoleType, string> = {
  backend: "backend engineers", sre: "SRE and DevOps engineers", fullstack: "full-stack engineers",
  frontend: "frontend engineers", data: "data engineers", ml: "ML engineers",
};

const COPY: Record<RoleType, { lead: string; visual: string; rationale: string; rationaleLine: string }> = {
  backend: {
    lead: "Candidates trace a 502 or a 503 through nginx, the app and its database. Self-verification and root-cause quality weigh 1.3× in the overall score.",
    visual: "ses_8f2c41", rationale: "ses_b19e47",
    rationaleLine: "A backend candidate fixed a database address that went stale after a migration, and used the assistant once along the way.",
  },
  sre: {
    lead: "Candidates work an incident: a deprecated service squatting a port after a reboot, a proxy pointing at nothing. Exploration and recovery weigh 1.3×.",
    visual: "ses_51b6e2", rationale: "ses_51b6e2",
    rationaleLine: "An SRE candidate found the legacy service that autostarted after a reboot and stopped it, as the runbook asked.",
  },
  fullstack: {
    lead: "Candidates fix a service that won't boot after a config edit, then check the proxy in front of it. All six dimensions weigh 1.1×, so none leads.",
    visual: "ses_2f6ac0", rationale: "ses_2f6ac0",
    rationaleLine: "A full-stack candidate found a tab in a YAML file with cat -A and rewrote the file, keeping a colleague's setting.",
  },
  frontend: {
    lead: "Today's frontend challenges are config faults, like a YAML file that stops a service booting; dependency and build faults come next. Decomposition and recovery weigh 1.3×.",
    visual: "ses_2f6ac0", rationale: "ses_e82a10",
    rationaleLine: "A low-scoring session on the same YAML challenge: edits before any inspection, and three submits without reading the logs.",
  },
  data: {
    lead: "Data roles run the shared networking, process and config challenges today; pipeline, schema and query faults come next. Self-verification weighs 1.3×.",
    visual: "ses_6e05c9", rationale: "ses_6e05c9",
    rationaleLine: "A candidate traced a failed deploy to a secrets file that was never rendered, then to a setting written as a word.",
  },
  ml: {
    lead: "ML roles run the shared challenges today; environment, dependency and GPU allocation faults come next. Delegation quality weighs 1.2×, since ML work leans on assistants.",
    visual: "ses_b19e47", rationale: "ses_b19e47",
    rationaleLine: "A candidate asked the assistant about a failing health check, tested its advice, then fixed a stale database address.",
  },
};

function hero(r: RoleType): Raw {
  const c = COPY[r];
  const s = sessionById(c.visual);
  const ch = challengeOf(s.challengeId);
  return splitHero({
    h1: `Terminal hiring tests for ${PLURAL[r]}`,
    lead: c.lead,
    secondary: { label: "Try a challenge", href: "/docs/run-a-challenge/" },
    label: `A recorded session on the ${ch.title} challenge`,
    visual: terminal(ch.title, `${FAULTS[ch.faultClass as FaultClass].label.toLowerCase()} · difficulty ${ch.difficulty}`, termLines(logOf(s.id), { max: 30 })),
  });
}

function coverage(r: RoleType): Raw {
  const role = ROLES[r];
  const shared = LIVE_FAULTS.filter((f) => !role.faults.includes(f));
  const faults: FaultClass[] = [...role.faults.filter(isLive), ...role.faults.filter((f) => !isLive(f)), ...shared];
  const max = Math.max(...Object.values(role.weights));
  return html`<section class="section" id="coverage" aria-labelledby="coverage-h">
    <div class="wrap">
      <div class="section-head"><h2 id="coverage-h">What the ${role.short.toLowerCase()} challenges cover. <span class="muted">Live fault classes run today; the rest are on the roadmap.</span></h2></div>
      <div class="grid grid--top">
        <ul class="rows span-6">
          ${faults.map((f) => html`<li><span class="rows__name">${FAULTS[f].label}${role.faults.includes(f) ? "" : " (shared)"}</span><p>${FAULTS[f].example}</p><span class="rows__value"><span class="badge${isLive(f) ? " badge--live" : ""}">${isLive(f) ? "Live" : "Coming soon"}</span></span></li>`)}
        </ul>
        <div class="span-5 start-8 stack-4">
          <p class="t-label">Weights in the ${role.short.toLowerCase()} overall score</p>
          <div class="wt">
            ${(Object.keys(DIMENSION_LABELS) as Dimension[]).map((d) => html`<div class="wt__row"><span>${DIMENSION_LABELS[d]}</span><span class="wt__bar"><i style="width:${Math.round((role.weights[d] / max) * 100)}%"></i></span><span class="wt__v">${role.weights[d].toFixed(1)}×</span></div>`)}
          </div>
          <p class="muted">${role.why}</p>
        </div>
      </div>
    </div>
  </section>`;
}

function rationale(r: RoleType): Raw {
  const c = COPY[r];
  const s = sessionById(c.rationale);
  const minutes = Math.round((Date.parse(s.closedAt) - Date.parse(s.createdAt)) / 60000);
  return html`<section class="section ground-surface" id="rationale" aria-labelledby="rationale-h">
    <div class="wrap">
      <div class="grid grid--top">
        <div class="span-5 stack-6">
          <h2 id="rationale-h">A sample judge rationale</h2>
          <p class="t-lead">${c.rationaleLine}</p>
          <div class="stack-2">
            <p>Verifier: ${s.verifier.passed ? `passed after ${s.verifier.submits} submit${s.verifier.submits === 1 ? "" : "s"}` : "never passed"}</p>
            <p>${s.ask.count ? `Assistant used ${s.ask.count} time${s.ask.count === 1 ? "" : "s"}` : "Solo: the assistant was never used"}</p>
            <p>${minutes} minutes, recorded but never scored</p>
          </div>
          <a class="link" href="/how-it-works/#replay">See a full session replay</a>
        </div>
        <div class="frame frame--split frame--lit span-6 start-7">
          <div class="stage stage--fade-b"><div class="at-rise to-edge" style="--w: 540px; --ay: 40px">${rationaleCard(s)}</div></div>
        </div>
      </div>
    </div>
  </section>`;
}

export function rolePage(r: RoleType): Page {
  const role = ROLES[r];
  return {
    path: `/for/${r}/`,
    title: `Termer for ${PLURAL[r]}: terminal hiring tests`,
    description: `Hire ${PLURAL[r]} with terminal work samples: ${role.faults.filter(isLive).length ? role.faults.filter(isLive).map((f) => FAULTS[f].label.toLowerCase()).join(", ") + " faults today" : "shared faults today"}, scored on how candidates work.`,
    css: [],
    body: html`<main id="top">
${hero(r)}
${coverage(r)}
${rationale(r)}
</main>`,
  };
}
