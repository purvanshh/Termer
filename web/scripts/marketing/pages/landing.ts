// The landing page. Plan (one section per screen at 1440x900):
//   hero        centred: the h1, the lead, two buttons, the replay window in the lit frame (effect)   1
//   product     app-frame: the candidate list beside the open review                                   1
//   rubric      the six scores dealt into a 3 x 2 grid on scroll (CardDeal island; the page's moment) 2
//   film        the launch film beside its chapters; muted autoplay a second after it comes into view  1
//   process     the statement; live, its window opens from the one-line diff into a blueprint of the
//               whole session as you scroll (ApertureScroll island; the page's second moment)         3
//   roles       six role cards on the surface band (.g2)                                               2
//   calibration split-text-left on the surface band: the calibration panel                            1
//   control     faq: the human gate, overrides, injections, retention                                  1
//   closing     close-word + footer-columns                                                             1
// Voice: technical-dry. "You" for the hiring team, "we" for the work, Termer as the subject of
// feature lines; sentences 8 to 16 words; no humour; house words: session, command log, verifier,
// judge, citation, fault, role.
import data from "../../../lib/api/mocks/sessions.json" with { type: "json" };
import { html, raw, type Raw } from "../html.ts";
import { arrow, SOURCE, MAIN_ACTION, type Page } from "../layout.ts";
import { FAULTS, ROLES, ROLE_TYPES, isLive, DIMENSION_LABELS } from "../../../lib/roles.ts";
import { DEAL_HEADING, DEAL_LINE, dealCards } from "../../../islands/rubric-cards.ts";
import { heroData } from "../../../islands/hero-data.ts";
import { PROCESS_END, PROCESS_LEAD, PROCESS_START, processSheet } from "../../../islands/process-sheet.ts";
import type { CommandEvent, Dimension, FaultClass } from "../../../lib/api/types.ts";

const log = data.heroLog as CommandEvent[];
const find = (pred: (e: CommandEvent) => boolean, from = 0) => log.slice(from).find(pred);

// The hero's lines: the session as recorded, outputs trimmed to their first line.
function heroLines(): Raw[] {
  const out: Raw[] = [];
  const first = (s: string) => s.split("\n")[0]!.trimEnd();
  let curls = 0;
  for (const e of log) {
    if (e.type === "cmd" && (e.content === "ps" || e.content.startsWith("explain"))) continue;
    if (e.type === "output") {
      const prev = log.find((x) => x.seq === e.seq - 1);
      if (prev?.content === "ps" || prev?.content.startsWith("explain")) continue;
      if (prev?.content.startsWith("set ") || prev?.content.startsWith("run ")) continue; // their confirmations add nothing here
      const fail = /50[0-9]/.test(e.content);
      out.push(html`<div class="term__ln is-out${fail ? " is-fail" : ""}" data-step>${first(e.content)}</div>`);
      continue;
    }
    if (e.type === "cmd") {
      if (e.content.startsWith("curl")) curls++;
      out.push(html`<div class="term__ln is-cmd" data-step>${e.content.split("\n")[0]}</div>`);
      continue;
    }
    if (e.type === "ask_prompt") out.push(html`<div class="term__ln is-cmd is-ask" data-step>ask ${e.content.replace(/ and the log says.*$/, ": upstream connect() refused. What first?")}</div>`);
    if (e.type === "ask_response") out.push(html`<div class="term__ln is-reply" data-step>Restart nginx with run nginx, then curl again.</div>`);
    if (e.type === "submit") out.push(html`<div class="term__ln is-cmd" data-step>submit</div><div class="term__ln is-pass" data-step>PASS ✓  The system is healthy.</div>`);
  }
  void curls;
  // the first line is on screen from the start, so a first look never meets an empty window
  out[0] = html`<div class="term__ln is-cmd">${log[0]!.content}</div>`;
  return out;
}

function hero(): Raw {
  // the no-script form of the hero; islands/hero-termer.tsx replaces it with the editorial hero
  return html`<section class="hero hero--centred hero--ea" id="hero-host" data-enter aria-labelledby="hero-h">
    <script type="application/json" id="hero-data">${raw(JSON.stringify(heroData()).replace(/</g, "\\u003c"))}</script>
    <div class="wrap"><div class="hero-text">
      <div class="hero__c">
        <a class="pill" href="#roles"><span>3 fault classes live: networking, process, config</span><span class="muted">See the roles</span></a>
        <h1 id="hero-h">Terminal hiring tests for engineers</h1>
        <p class="hero__lead">Candidates debug a broken service in a simulated shell. Six process scores, each citing the command behind it.</p>
        <div class="btn-row"><a class="btn btn--primary" href="${SOURCE}">${MAIN_ACTION}${arrow}</a><a class="btn btn--secondary" href="/docs/run-a-challenge/">Try a challenge</a></div>
        <p class="hero__note muted">A student project, built in the open to learn how engineering work can be judged.</p>
      </div>
      <div class="hero__window" data-fx="painterly-landscape" data-fx-seed="7" role="img" aria-label="A recorded session: the assistant suggests restarting nginx, the candidate checks, sees the 502 is still there, finds nginx pointing at the wrong port, fixes it and passes the verifier">
        <div class="ly-piece term" aria-hidden="true">
          <div class="term__bar"><span class="term__dots"><i></i><i></i><i></i></span><span><b>502 at the edge</b> · networking</span><span class="sp"></span><span class="term__meta">session 8f2c41 · replay</span></div>
          <div class="term__body" data-ly-steps="520" data-ly-hold="2600">${heroLines()}</div>
        </div>
      </div>
    </div></div>
  </section>`;
}

const sessions = data.sessions;
const challengeTitle = (id: string) => data.challenges.find((c) => c.id === id)?.title ?? id;

function product(): Raw {
  const s = sessions[0]!; // the session the hero replays
  const status = (x: (typeof sessions)[number]) => (x.humanReview.required ? ["Review", "is-you"] : x.status === "INCOMPLETE" ? ["Incomplete", ""] : ["Passed", "is-done"]);
  const initials = (n: string) => n.split(" ").map((w) => w[0]).join("").slice(0, 2);
  const rows = sessions.slice(0, 11).map((x, i) => {
    const [label, cls] = status(x);
    return html`<li class="ui-win__row${i === 0 ? " is-on" : ""}" data-row><span class="ui-avatar" data-tone="${(i % 5) + 1}">${initials(x.candidateName)}</span><span class="ui-win__who">${x.candidateName}</span><span class="ui-win__sub">${challengeTitle(x.challengeId)} · ${x.judge.overall ?? "no score"}</span><span class="ui-win__st ${cls}" data-st>${label}</span><span class="ui-win__age">${i + 1}d</span></li>`;
  });
  const dims = Object.entries(s.judge.scores) as [Dimension, number][];
  const cite = (d: Dimension) => s.judge.rationale.find((r) => r.dimension === d)?.seq;
  const ev = data.logs[s.id as keyof typeof data.logs] as CommandEvent[];
  const hl = cite("self_verification");
  const window = ev.filter((e) => e.seq >= 7 && e.seq <= 15);
  const cls = (e: CommandEvent) => (e.type === "ask_prompt" || e.type === "ask_response" ? "a" : e.type === "output" ? (/50[0-9]/.test(e.content) ? "f" : "o") : "");
  const why = s.judge.rationale.find((r) => r.dimension === "self_verification")!;
  return html`<section class="section" id="product" aria-labelledby="product-h">
    <div class="wrap">
      <div class="grid grid--top">
        <h2 class="span-5" id="product-h">Termer&#39;s review screen, with every score&#39;s evidence</h2>
        <div class="span-6 start-7 stack-4">
          <p class="t-lead muted">Pick a candidate and the replay opens beside the scores. Click a score and the log jumps to the command it cites. Then agree, or override with a reason.</p>
          <a class="link" href="/how-it-works/">See how scoring works</a>
        </div>
      </div>
      <div class="ui app fill" role="img" aria-label="Termer's review screen: candidates for a backend role on the left; the open session on the right with six scores, each linked to a line of the command log" data-ui-pause-host>
        <div class="app__pane app__pane--list">
          <div class="ui ui-panel ui-win" data-ui="window" data-open="Review" data-work="Scoring" data-done="Passed">
            <div class="ui-win__bar"><span class="ui-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="ui-win__crumb">Candidates <i>/</i> <b>Backend, payments</b></span><span class="ui-spacer"></span><span class="ui-win__search" aria-hidden="true"><span class="ui-win__ph">Search</span><span class="ui-kbd">/</span></span></div>
            <div class="ui-win__body">
              <nav class="ui-win__side" aria-hidden="true">
                <span class="ui-win__nav is-on">All<em>12</em></span><span class="ui-win__nav">Review<em>4</em></span><span class="ui-win__nav">Passed<em>8</em></span><span class="ui-win__label">Roles</span><span class="ui-win__nav"><span class="ui-win__hash">#</span>Backend</span><span class="ui-win__nav"><span class="ui-win__hash">#</span>SRE</span>
              </nav>
              <div class="ui-win__main">
                <div class="ui-win__cols" aria-hidden="true"><span>Candidate</span><span>Challenge</span><span>Status</span><span>Age</span></div>
                <ul class="ui-win__rows">${rows}</ul>
              </div>
            </div>
          </div>
        </div>
        <div class="app__pane app__pane--open">
          <div class="rv">
            <div class="rv__head"><b>${s.candidateName}</b><span class="rv__chip">Passed</span><span class="rv__chip rv__chip--n">${challengeTitle(s.challengeId)}</span><span class="ui-spacer"></span><span class="rv__chip rv__chip--n">judge-1.1.0</span></div>
            <div class="rv__grid">
              <div class="rv__scores">
                ${dims.map(([d, v]) => html`<div class="rv__row"><span>${DIMENSION_LABELS[d]}</span><span class="rv__bar">${[1, 2, 3, 4, 5].map((k) => html`<i class="${k <= v ? "on" : ""}"></i>`)}</span><span class="rv__cite">#${cite(d)}</span></div>`)}
                <div class="rv__overall"><span>Overall, weighted for backend</span><b>${s.judge.overall}</b></div>
              </div>
              <div class="rv__log">${window.map((e) => html`<div class="ln${e.seq === hl ? " hl" : ""}"><span class="n">${e.seq}</span><span class="${cls(e)}">${e.type === "cmd" || e.type === "ask_prompt" ? "$ " : ""}${e.type === "ask_prompt" ? "ask " : ""}${e.content.split("\n")[0]}</span></div>`)}</div>
              <p class="rv__why"><b>Self-verification · #${why.seq}</b> ${why.evidence}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>`;
}

// The rubric: a React island deals the six scores into the grid as you scroll (islands/rubric-deal.tsx).
// Without scripts, this static grid is the section: the same cards, already down.
function rubric(): Raw {
  return html`<section class="section deal-host" id="rubric" aria-labelledby="rubric-h">
    <div class="wrap">
      <div class="section-head"><h2 id="rubric-h">${DEAL_HEADING} <span class="muted">${DEAL_LINE}</span></h2></div>
      <div class="grid deal-static">${dealCards().map((c) => html`<div class="span-4 dc-box"><div class="dc"><div class="dc__in">
        <div class="dc__top"><span class="dc__dim">${c.dimension}</span><span class="dc__score">${c.score}<i>/5</i></span></div>
        <div class="dc__cmd"><span class="dc__seq">#${c.seq}</span><span class="dc__line">${c.command}</span></div>
        <p class="dc__ev">${c.evidence}</p>
      </div></div></div>`)}</div>
    </div>
    <script type="application/json" id="rubric-cards">${raw(JSON.stringify(dealCards()).replace(/</g, "\\u003c"))}</script>
  </section>`;
}

// The launch film (video/README.md: rendered frame by frame from the running CLI, site, Worker and dashboard).
// Muted, it starts a second after the section comes into view and pauses when it leaves; the chapters jump
// to each part; "Tap for sound" unmutes it. scripts/marketing/static/site.js runs it.
const FILM_CHAPTERS: [number, string, string][] = [
  [0, "The CLI", "The banner types in, then the first challenge."],
  [3.5, "The site", "The splash opens onto the landing page."],
  [6.2, "The candidate", "A whole session on 502 at the edge."],
  [10.4, "Behind the scenes", "Every command checkpointed, every score cited."],
  [17.7, "The reviewer", "One click from a score to the command behind it."],
  [23.8, "The process", "Judge the process, not the diff."],
];
const stamp = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const SPEAKER_OFF = raw('<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z"/><path class="film__x" d="m11 6 3.5 4m0-4L11 10"/></svg>');
const SPEAKER_ON = raw('<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z"/><path class="film__wave" d="M10.6 5.6a3.4 3.4 0 0 1 0 4.8M12.6 3.8a6 6 0 0 1 0 8.4"/></svg>');

function film(): Raw {
  return html`<section class="section" id="film" aria-labelledby="film-h">
    <div class="wrap">
      <div class="section-head"><h2 id="film-h">The launch film, in 30 seconds. <span class="muted">Rendered from the running product.</span></h2></div>
      <div class="film grid" data-film>
        <div class="film__player span-8">
          <div class="film__screen">
          <video class="film__video" src="/film/termer-launch.mp4" poster="/film/termer-launch-poster.jpg" muted playsinline preload="metadata" aria-label="Termer's launch film, 30 seconds: the CLI, the site, a candidate's session, how the judge scores it, and the reviewer's dashboard" data-film-video></video>
          <button class="film__sound" type="button" data-film-sound aria-pressed="false"><span class="film__icon film__icon--off">${SPEAKER_OFF}</span><span class="film__icon film__icon--on">${SPEAKER_ON}</span><span data-film-sound-label>Tap for sound</span></button>
          </div>
          <div class="film__bar">
            <button class="film__play" type="button" data-film-play aria-label="Play the film"><svg class="film__i-play" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3v10l8.5-5z"/></svg><svg class="film__i-pause" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg></button>
            <div class="film__track" data-film-track role="slider" tabindex="0" aria-label="Seek" aria-valuemin="0" aria-valuemax="30" aria-valuenow="0" aria-valuetext="0:00 of 0:30">
              <span class="film__fill" data-film-fill></span>
              ${FILM_CHAPTERS.slice(1).map(([t]) => html`<i class="film__tick" style="left:${((t / 30) * 100).toFixed(2)}%"></i>`)}
            </div>
            <span class="film__time" data-film-time>0:00 / 0:30</span>
          </div>
        </div>
        <ol class="film__chapters span-4" aria-label="Chapters">
          ${FILM_CHAPTERS.map(([t, name, line], i) => html`<li><button class="film__chapter" type="button" data-t="${t}" data-end="${(FILM_CHAPTERS[i + 1]?.[0] ?? 30)}">
            <span class="film__ts">${stamp(t)}</span><span class="film__name">${name}</span><span class="film__line">${line}</span><span class="film__prog" aria-hidden="true"></span>
          </button></li>`)}
        </ol>
      </div>
    </div>
  </section>`;
}

function statement(): Raw {
  const step = (pred: (e: CommandEvent) => boolean, from = 0) => find(pred, from)!;
  const curl2 = step((x) => x.type === "cmd" && x.content.startsWith("curl"), 6);
  const rows: [number, string, string][] = [
    [1, "curl -i → 502", "reproduced"],
    [step((x) => x.type === "ask_prompt").seq, "ask → restart nginx", "delegated"],
    [curl2.seq, "curl -i → still 502", "checked the advice"],
    [step((x) => x.content.startsWith("grep proxy_pass")).seq, "grep proxy_pass → :3081", "new hypothesis"],
    [step((x) => x.content.startsWith("set ")).seq, "set nginx.upstream :3000", "fix"],
    [step((x) => x.type === "submit").seq, "submit → PASS", "verified"],
  ];
  return html`<section class="section" id="process" aria-labelledby="process-h">
    <div class="wrap">
      <h2 class="statement__type" id="process-h">${PROCESS_START} ${PROCESS_END}</h2>
      <div class="grid vs-row" style="margin-top: var(--s-7)">
        <p class="t-lead span-4">${PROCESS_LEAD}</p>
        <div class="vs span-4"><p class="t-label muted">What a take-home sees</p>
          <div class="logp" role="img" aria-label="The diff a take-home would grade: one line changed in nginx.conf"><div class="ln k">--- a/etc/nginx/nginx.conf</div><div class="ln k">+++ b/etc/nginx/nginx.conf</div><div class="ln del">-  proxy_pass http://127.0.0.1:3081;</div><div class="ln add">+  proxy_pass http://127.0.0.1:3000;</div></div>
        </div>
        <div class="vs span-4"><p class="t-label muted">What Termer sees</p>
          <div class="logp" role="img" aria-label="The same fix as Termer records it: reproduced, delegated, checked the advice, formed a new hypothesis, fixed and verified">${rows.map(([seq, what, why]) => html`<div class="ln t"><span class="k">#${seq}</span><span>${what}</span><em>${why}</em></div>`)}</div>
        </div>
      </div>
    </div>
    <script type="application/json" id="process-sheet">${raw(JSON.stringify(processSheet(SOURCE)).replace(/</g, "\\u003c"))}</script>
  </section>`;
}

type Ln = [string, string] | [string, string, string];
const ROLE_LOG: Record<string, Ln[]> = {
  backend: [["c", "curl -i http://shop.internal/health"], ["o f", "HTTP/1.1 503 · db ping failed: dial tcp 127.0.0.1:5432"]],
  sre: [["c", "logs orders"], ["o f", "listen tcp 0.0.0.0:8080: bind: address already in use"]],
  fullstack: [["c", "run catalog"], ["o f", "yaml: line 3: found character that cannot start any token"]],
  frontend: [["c", "cat -A /etc/catalog/config.yml"], ["o", "^Iworkers: 4$"]],
  data: [["c", "run ledger"], ["o f", "open /etc/ledger/secrets.env: no such file or directory"]],
  ml: [["c", "logs checkout"], ["o f", "config: WORKERS must be an integer, got \"four\""]],
};

function roles(): Raw {
  const roleCard = (r: (typeof ROLE_TYPES)[number]) => {
    const role = ROLES[r];
    const live = role.faults.filter(isLive);
    const soon = role.faults.filter((f) => !isLive(f));
    return html`<a class="card card--row span-4" href="/for/${r}/">
      <h3>${role.label}</h3>
      <p>${live.length ? `Live: ${live.map((f) => FAULTS[f].label.toLowerCase()).join(", ")}.` : "Runs the shared networking, process and config challenges."}${soon.length ? ` Next: ${soon.map((f: FaultClass) => FAULTS[f].label.toLowerCase()).join(", ")}.` : ""}</p>
      <div class="panel panel--flush panel--metal"><div class="metal" data-metal aria-hidden="true"></div><div class="stage stage--fade-b"><div class="at-rise fit" style="--fit-max: 420px; --ax: 24px; --ay-sm: 16px"><div class="logp" role="img" aria-label="${`An example fault from a ${role.label.toLowerCase()} challenge`}">${ROLE_LOG[r]!.map(([cls, text]) => html`<div class="ln ${cls}">${text}</div>`)}</div></div></div></div>
    </a>`;
  };
  return html`<section class="section g2 ground-surface" id="roles" aria-labelledby="roles-h">
    <div class="wrap">
      <div class="group">
        <div class="section-head"><h2 id="roles-h">Challenges for six engineering roles. <span class="muted">Three fault classes run today; the rest are on the roadmap.</span></h2></div>
        <div class="grid">${ROLE_TYPES.slice(0, 3).map(roleCard)}</div>
      </div>
      <div class="grid">${ROLE_TYPES.slice(3).map(roleCard)}</div>
    </div>
  </section>`;
}

function calibration(): Raw {
  // the active judge's agreement per dimension, as the app's calibration screen shows it
  const v: Record<Dimension, number> = { exploration: 0.81, decomposition: 0.74, self_verification: 0.83, delegation_quality: 0.66, recovery: 0.62, root_cause_quality: 0.79 };
  return html`<section class="section ground-surface" id="calibration" aria-labelledby="cal-h">
    <div class="wrap">
      <div class="grid grid--top">
        <div class="span-5 stack-6">
          <h2 id="cal-h">The judge, calibrated against human review</h2>
          <p class="t-lead">Every judge version is scored against two independent human raters before it reaches a candidate, and we publish the agreement.</p>
          <div class="stack-2">
            <p>Target κ of 0.70 overall and 0.80 on the primary dimensions</p>
            <p>A 30-session golden set, re-checked on every rubric change</p>
            <p>A judge change that drops κ by more than 0.05 fails the build</p>
          </div>
          <a class="link" href="/how-it-works/#calibration">See the calibration method</a>
        </div>
        <div class="frame frame--split frame--lit span-6 start-7">
          <div class="stage stage--fade-b"><div class="at-rise to-edge" style="--w: 460px; --ay: 48px">
            <div class="ui ui-panel" style="padding: 18px 20px" role="img" aria-label="The calibration dashboard: agreement with human raters per dimension against the 0.70 target">
              <div class="kp">
                <div class="kp__head"><span>judge-1.1.0 · agreement with raters</span><span>target 0.70</span></div>
                ${(Object.entries(v) as [Dimension, number][]).map(([d, k]) => html`<div class="kp__row"><span>${DIMENSION_LABELS[d]}</span><span class="kp__track"><i style="width:${Math.round(k * 100)}%"></i><b style="left:70%"></b></span><span>${k.toFixed(2)}</span></div>`)}
                <p class="kp__alert"><b>Golden set drift.</b> κ on the golden set fell from 0.78 at promotion to 0.71. Review before the next promotion.</p>
              </div>
            </div>
          </div></div>
        </div>
      </div>
    </div>
  </section>`;
}

function control(): Raw {
  const qa: [string, string][] = [
    ["Do the tests ever reject a candidate?", "No. Borderline scores, gate triggers, hint use and injection attempts go to a review queue, and a person decides every outcome."],
    ["Can a reviewer change a hiring score?", "Yes. Every override needs a reason code and is logged with the reviewer. Overrides also feed the calibration that checks the judge."],
    ["What if a candidate tries to game the test?", "Candidate text reaches the judge as data, never as instructions. Attempts are flagged for a reviewer, never scored down automatically."],
    ["How long is test session data kept?", "90 days by default, set per deployment. Candidates see this before they start and can ask for a copy of their session."],
    ["Is the test environment a real machine?", "No. It is a deterministic simulation of services and config files, and candidates are told so before they start."],
  ];
  return html`<section class="section" id="control" aria-labelledby="control-h">
    <div class="wrap">
      <div class="grid grid--top">
        <div class="span-5 stack-6">
          <h2 id="control-h">Every hiring decision goes through a human review queue. <span class="muted">Termer scores; people decide.</span></h2>
          <div class="ui ui-panel rq" role="img" aria-label="The review queue: three sessions waiting for a person, each with the reason it was routed there">
            <div class="rq__head"><b>Review queue</b><span class="rq__n">3 waiting</span></div>
            <div class="rq__row"><span><b>Teodor Novak</b> · overall 3.2</span><span class="rq__why">Injection attempt (G3)</span></div>
            <div class="rq__row"><span><b>Lucas Moreau</b> · overall 2.86</span><span class="rq__why">Borderline score (G4)</span></div>
            <div class="rq__row"><span><b>Jonas Lindqvist</b> · overall 2.92</span><span class="rq__why">Hint used (G4)</span></div>
          </div>
          <a class="link" href="${SOURCE}/issues">Ask a question on GitHub</a>
        </div>
        <div class="faq span-6 start-7">
          ${qa.map(([q, a]) => html`<div class="faq__item"><h3>${q}</h3><p>${a}</p></div>`)}
        </div>
      </div>
    </div>
  </section>`;
}

export function landing(): Page {
  return {
    path: "/",
    title: "Termer: terminal hiring tests for engineering teams",
    description: "Candidates fix a broken service in a simulated shell; Termer scores how they worked, with every score citing the command behind it.",
    css: ["ui/window/fragment.css"],
    islands: ["hero-termer", "rubric-deal", "process-aperture", "roles-metal"],
    body: html`<main id="top">
${hero()}
${product()}
${rubric()}
${film()}
${statement()}
${roles()}
${calibration()}
${control()}
</main>`,
  };
}

export { raw };
