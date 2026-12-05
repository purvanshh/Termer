// Pieces several marketing pages share: real session logs from the fixtures, the split hero, the
// rationale card.
import data from "../../../lib/api/mocks/sessions.json" with { type: "json" };
import { html, type Raw } from "../html.ts";
import { arrow, SOURCE, MAIN_ACTION } from "../layout.ts";
import { DIMENSION_LABELS } from "../../../lib/roles.ts";
import type { CommandEvent, Dimension } from "../../../lib/api/types.ts";

export type Fixture = typeof data;
export type FixtureSession = Fixture["sessions"][number];
export const fixtures = data;

export const sessionById = (id: string) => data.sessions.find((s) => s.id === id)!;
export const logOf = (id: string) => data.logs[id as keyof typeof data.logs] as CommandEvent[];
export const challengeOf = (id: string) => data.challenges.find((c) => c.id === id)!;

const first = (s: string) => s.split("\n")[0]!.trimEnd();

// Terminal lines for a stretch of a recorded session (the explain step and empty outputs left out).
export function termLines(events: CommandEvent[], { max = 14, from = 1, steps = false } = {}): Raw[] {
  const out: Raw[] = [];
  for (const e of events) {
    if (e.seq < from || out.length >= max) continue;
    if (e.type === "cmd" && e.content.startsWith("explain")) continue;
    const prev = events.find((x) => x.seq === e.seq - 1);
    if (e.type === "output" && prev?.content.startsWith("explain")) continue;
    const step = steps && out.length ? " data-step" : "";
    const cls =
      e.type === "cmd" ? "is-cmd" :
      e.type === "ask_prompt" ? "is-cmd is-ask" :
      e.type === "ask_response" ? "is-reply" :
      e.type === "hint" ? "is-out is-note" :
      e.type === "submit" ? (e.content === "PASS" ? "is-pass" : "is-fail") :
      /\b50[0-9]\b|error|refused|failed|already in use|no such file/i.test(e.content) ? "is-out is-fail" : "is-out";
    const text = e.type === "ask_prompt" ? `ask ${first(e.content)}` : e.type === "submit" ? (e.content === "PASS" ? "PASS ✓  The system is healthy." : "FAIL ✗  The system isn't healthy yet.") : first(e.content);
    if (e.type === "submit") out.push(html`<div class="term__ln is-cmd"${step ? html` data-step` : ""}>submit</div>`);
    out.push(html`<div class="term__ln ${cls}"${step ? html` data-step` : ""} data-seq="${e.seq}">${text}</div>`);
  }
  return out;
}

export function terminal(title: string, meta: string, lines: Raw[], body = ""): Raw {
  return html`<div class="term"><div class="term__bar"><span class="term__dots"><i></i><i></i><i></i></span><span><b>${title}</b></span><span class="sp"></span><span class="term__meta">${meta}</span></div><div class="term__body"${body ? html` style="${body}"` : ""}>${lines}</div></div>`;
}

// The split hero (the starter's default hero shape) with a product visual on the lit ground.
export function splitHero(opts: { h1: string; lead: Raw | string; secondary?: { label: string; href: string }; visual: Raw; label: string; notice?: string }): Raw {
  return html`<section class="hero hero--split" data-enter aria-labelledby="hero-h">
    <div class="wrap">
      <div class="hero-text grid hero-split">
        <div class="hero-copy span-6">
          ${opts.notice ? html`<p class="hero-notice">${opts.notice}</p>` : ""}
          <h1 id="hero-h">${opts.h1}</h1>
          <p class="t-lead">${opts.lead}</p>
          <div class="btn-row">
            <a class="btn btn--primary" href="${SOURCE}">${MAIN_ACTION}${arrow}</a>
            ${opts.secondary ? html`<a class="btn btn--secondary" href="${opts.secondary.href}">${opts.secondary.label}</a>` : ""}
          </div>
        </div>
        <div class="hero-visual frame frame--lit span-6 start-7" role="img" aria-label="${opts.label}">
          <div class="stage"><div class="at-rise to-edge hero-term" style="--w: 560px; --ay: 48px">${opts.visual}</div></div>
        </div>
      </div>
    </div>
  </section>`;
}

// The judge's rationale for one session, as the recruiter app shows it.
export function rationaleCard(s: FixtureSession): Raw {
  const scores = s.judge.scores as Record<Dimension, number | "N/A">;
  return html`<div class="ui ui-panel rat" role="img" aria-label="${`The judge's rationale for a session: six scores, each with the command it cites`}">
    <div class="rat__head"><b>${challengeOf(s.challengeId).title}</b><span class="rat__chip">${s.judge.judgeVersion}</span><span class="rat__sp"></span><span class="rat__overall">Overall <b>${s.judge.overall ?? "–"}</b></span></div>
    ${(Object.keys(DIMENSION_LABELS) as Dimension[]).map((d) => {
      const r = s.judge.rationale.find((x) => x.dimension === d);
      const v = scores[d];
      return html`<div class="rat__row"><span class="rat__dim">${DIMENSION_LABELS[d]}</span><span class="rat__score">${v === "N/A" ? "N/A" : `${v}/5`}</span><span class="rat__ev">${r ? html`<span class="rat__seq">#${r.seq}</span> ${r.evidence}` : "ask was never used, so delegation isn't scored."}</span></div>`;
    })}
  </div>`;
}
