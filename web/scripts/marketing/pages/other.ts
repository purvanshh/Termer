// /how-it-works, /pricing and /docs/run-a-challenge.
import { html, raw, type Raw } from "../html.ts";
import { DEMO, MAIN_ACTION, arrow, type Page } from "../layout.ts";
import { DIMENSION_LABELS } from "../../../lib/roles.ts";
import type { CommandEvent, Dimension } from "../../../lib/api/types.ts";
import { logOf, sessionById, splitHero, termLines, terminal, challengeOf, rationaleCard } from "./shared.ts";

const REPLAY = "ses_8f2c41";

// ---------------------------------------------------------------- how it works
function steps(): Raw {
  const ev = logOf("ses_c7e0b5");
  const stop = ev.find((e) => e.type === "cmd" && e.content.startsWith("stop "))!.content;
  const panel = (inner: Raw, label: string) => html`<div class="panel panel--flush"><div class="stage stage--fade-b"><div class="at-rise fit" style="--fit-max: 420px; --ax: 24px; --ay-sm: 16px"><div class="logp" role="img" aria-label="${label}">${inner}</div></div></div></div>`;
  return html`<section class="section" id="steps" aria-labelledby="steps-h">
    <div class="wrap">
      <div class="section-head"><h2 id="steps-h">A session in 3 steps. <span class="muted">The candidate works, the verifier decides, the judge explains.</span></h2></div>
      <div class="grid">
        <article class="card card--row span-4"><span class="step-num">1</span><h3>The candidate fixes a broken system</h3><p>A simulated machine with services, config files and logs. 17 commands, and an assistant on request.</p>
          ${panel(html`<div class="ln c">curl -i http://shop.internal/<span class="s">#1</span></div><div class="ln o f">HTTP/1.1 502 Bad Gateway</div><div class="ln c">ps<span class="s">#3</span></div><div class="ln c a">ask nginx returns 502 and the log says…<span class="s">#5</span></div><div class="ln a">assistant › Restart nginx, then curl again.</div>`, "The first commands of a session: reproduce the error, list the services, ask the assistant")}</article>
        <article class="card card--row span-4"><span class="step-num">2</span><h3>submit checks whether it works</h3><p>Deterministic predicates on the outcome, never an LLM. A failure never says which check failed.</p>
          ${panel(html`<div class="ln c">submit<span class="s">#${ev.find((e) => e.type === "submit")!.seq}</span></div><div class="ln f">FAIL ✗  The system isn't healthy yet.</div><div class="ln c">ps</div><div class="ln c">${stop}</div><div class="ln c">submit</div><div class="ln p">PASS ✓  The system is healthy.</div>`, "Two submits: the first fails without saying why, the second passes after the fix")}</article>
        <article class="card card--row span-4"><span class="step-num">3</span><h3>The judge scores it; a person decides</h3><p>Six scores, each citing a command. Borderline sessions go to a reviewer's queue.</p>
          ${panel(html`<div class="ln o">Self-verification 5/5<span class="s">#9</span></div><span class="j">Re-ran curl after acting on the assistant's restart and saw the 502 was still there.</span><div class="ln o" style="margin-top: 10px">Review queue · borderline 3.2<span class="s">G4</span></div>`, "A score with its citation, and a session routed to the review queue")}</article>
      </div>
    </div>
  </section>`;
}

function replay(): Raw {
  const ev = logOf(REPLAY) as CommandEvent[];
  const s = sessionById(REPLAY);
  const ch = challengeOf(s.challengeId);
  const lines = termLines(ev, { max: 60 }).map((l) => {
    const m = l.value.match(/data-seq="(\d+)"/);
    if (!m) return l;
    const i = ev.findIndex((e) => e.seq === Number(m[1]));
    const gap = i > 0 ? Date.parse(ev[i]!.ts) - Date.parse(ev[i - 1]!.ts) : 0;
    return raw(l.value.replace("<div ", `<div data-gap="${gap}" `));
  });
  return html`<section class="section" id="replay" aria-labelledby="replay-h">
    <div class="wrap">
      <div class="grid grid--top">
        <h2 class="span-5" id="replay-h">Replay a recorded session</h2>
        <p class="t-lead muted span-6 start-7">This is a real run of the "${ch.title}" challenge. Play it at four times its pace, or drag to any command. Recruiters see the same replay beside the scores.</p>
      </div>
      <div class="frame frame--lit fill replay-frame">
        <div class="term player" data-player>
          <div class="term__bar"><span class="term__dots"><i></i><i></i><i></i></span><span><b>${ch.title}</b> · ${s.candidateName}</span><span class="sp"></span><span class="term__meta">${s.verifier.submits} submit · ${s.ask.count} ask · judge ${s.judge.judgeVersion}</span></div>
          <div class="term__body" tabindex="0" aria-label="Command log">${lines}</div>
          <div class="player__bar"><button type="button" data-play aria-pressed="false">Play</button><input type="range" min="0" value="0" aria-label="Position in the session"><output aria-live="off">0 / 0</output></div>
        </div>
      </div>
    </div>
  </section>`;
}

function calibrationMethod(): Raw {
  const items: [string, string][] = [
    ["Golden set", "30 sessions, each scored by two independent human raters, versioned with the rubric."],
    ["Agreement", "Quadratic-weighted κ per dimension. Targets: 0.70 overall, 0.80 on exploration, self-verification and root cause."],
    ["CI gate", "A judge prompt or rubric change that drops κ by more than 0.05 fails the build."],
    ["Shadow rollout", "A new judge version scores about 10% of live sessions in shadow before anyone promotes it."],
    ["Overrides", "Every reviewer override is a label. A rising override rate triggers a judge review."],
  ];
  const v: Record<Dimension, number> = { exploration: 0.81, decomposition: 0.74, self_verification: 0.83, delegation_quality: 0.66, recovery: 0.62, root_cause_quality: 0.79 };
  return html`<section class="section ground-surface" id="calibration" aria-labelledby="cal-h">
    <div class="wrap">
      <div class="grid grid--top">
        <div class="span-5 stack-6">
          <h2 id="cal-h">How the judge stays calibrated</h2>
          <ul class="rows">${items.map(([k, t]) => html`<li><span class="rows__name">${k}</span><p>${t}</p></li>`)}</ul>
        </div>
        <div class="frame frame--split frame--lit span-6 start-7">
          <div class="stage stage--fade-b"><div class="at-rise to-edge" style="--w: 460px; --ay: 48px">
            <div class="ui ui-panel" style="padding: 18px 20px" role="img" aria-label="The calibration dashboard: agreement with human raters per dimension against the 0.70 target, and a golden-set drift alert">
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

export function howItWorks(): Page {
  const s = sessionById("ses_51b6e2");
  return {
    path: "/how-it-works/",
    title: "How Termer works: a verifier, a judge and a person",
    description: "A candidate fixes a simulated fault, a deterministic verifier checks the fix, and a calibrated judge scores how they worked, citing the command log.",
    body: html`<main id="top">
${splitHero({
  h1: "How a Termer session is scored",
  lead: "The verifier decides whether the system works. The judge scores how the candidate got there, in six dimensions. A person makes the call.",
  secondary: { label: "Watch a replay", href: "#replay" },
  label: "The judge's rationale for a recorded session: six scores, each with the command it cites",
  visual: rationaleCard(s),
})}
${steps()}
${replay()}
${calibrationMethod()}
</main>`,
    close: { heading: "See it on one of your roles.", line: "We set up a role with you and run the first sessions together." },
  };
}

// ---------------------------------------------------------------- pricing
export function pricing(): Page {
  const plans = [
    { name: "Practice", who: "For engineers who want to practise", price: "Free", note: "Unlimited practice sessions", lines: ["Every live challenge", "Adaptive difficulty across sessions", "A process report after each session"], cta: { label: "Try a challenge", href: "/docs/run-a-challenge/" } },
    { name: "Team", who: "For teams hiring for a few roles", price: "Per open role", note: "Billed monthly while a role is open", lines: ["Unlimited candidates per role", "Replay, scores and overrides", "Generated challenges, approved by you", "CSV and webhook export"], cta: { label: MAIN_ACTION, href: DEMO }, featured: true },
    { name: "Enterprise", who: "For hiring at scale or under audit", price: "Custom", note: "Annual agreement", lines: ["Everything in Team", "SSO and role-based access", "A custom rubric, checked against your raters", "Your own retention window"], cta: { label: "Contact sales", href: DEMO } },
  ];
  const qa: [string, string][] = [
    ["What counts as an open role?", "A role that can receive candidates. Pausing a role stops billing for it; its sessions stay readable."],
    ["Do you charge per candidate?", "No. A Team role takes as many candidates as you send it."],
    ["Who pays for the AI calls?", "We do. Each session has a cost cap, and the dashboard shows the cost per session."],
    ["Can candidates practise first?", "Yes. Practice is free and uses the same challenges, so nobody meets the format for the first time in an interview."],
    ["Is there a free trial for Team?", "We run your first role with you during the demo, so you see real sessions before you pay."],
  ];
  return {
    path: "/pricing/",
    title: "Termer pricing: free practice, Team per open role, Enterprise",
    description: "Practice is free for engineers. Team is priced per open role with unlimited candidates. Enterprise adds SSO, a custom rubric and your own retention window.",
    navCurrent: "Pricing",
    body: html`<main id="top">
<section class="hero hero--statement" data-enter aria-labelledby="hero-h">
  <div class="wrap"><div class="hero-text hero__in">
    <div>
      <h1 id="hero-h">Pricing per open role, with free practice</h1>
      <p class="hero__lead">Teams pay for the roles they are hiring for, never per candidate. Engineers practise on the same challenges for free.</p>
      <div class="btn-row"><a class="btn btn--primary" href="${DEMO}">${MAIN_ACTION}${arrow}</a><a class="btn btn--secondary" href="#plans">Compare plans</a></div>
    </div>
    <dl class="hero__facts">
      <div><dt>Practice</dt><dd>Free, unlimited</dd></div>
      <div><dt>Team</dt><dd>Per open role</dd></div>
      <div><dt>Candidates per role</dt><dd>No limit</dd></div>
      <div><dt>Session cost cap</dt><dd>$0.50 of AI calls</dd></div>
    </dl>
  </div></div>
</section>
<section class="section" id="plans" aria-labelledby="plans-h">
  <div class="wrap">
    <div class="section-head"><h2 id="plans-h">Plans. <span class="muted">Every plan runs the same challenges and the same judge.</span></h2></div>
    <div class="grid">
      ${plans.map((p) => html`<article class="card card--plan span-4${p.featured ? " is-featured" : ""}">
        <h3>${p.name}</h3>
        <p class="muted">${p.who}</p>
        <div class="price"><span class="t-stat">${p.price}</span></div>
        <p class="t-small muted">${p.note}</p>
        <a class="btn ${p.featured ? "btn--primary" : "btn--secondary"}" href="${p.cta.href}">${p.cta.label}</a>
        <ul class="plan-lines stack-2">${p.lines.map((l) => html`<li>${l}</li>`)}</ul>
      </article>`)}
    </div>
  </div>
</section>
<section class="section" id="questions" aria-labelledby="q-h">
  <div class="wrap">
    <div class="grid grid--top">
      <div class="span-5 stack-6"><h2 id="q-h">Questions about pricing</h2><a class="link" href="${DEMO}">Email us a question</a></div>
      <div class="faq span-6 start-7">${qa.map(([q, a]) => html`<div class="faq__item"><h3>${q}</h3><p>${a}</p></div>`)}</div>
    </div>
  </div>
</section>
</main>`,
  };
}

// ---------------------------------------------------------------- docs: run a challenge
export function consentNotice(retentionDays = 90): Raw {
  return html`<div class="ui ui-panel consent" role="note" aria-label="The consent notice shown before a challenge starts">
    <p class="consent__title">Before you start</p>
    <p>This challenge runs in a <b>simulated</b> terminal: a consistent, deterministic model of a few services, not a real machine. Every command, output and ask exchange is recorded, and a human reviews it.</p>
    <p>Don't paste real credentials or personal data. Recordings are kept for ${retentionDays} days, are seen only by the hiring team for this role, and you can ask for a copy.</p>
    <p class="consent__ask">Do you agree and want to start? <span class="consent__keys">[y/N]</span></p>
  </div>`;
}

export function docs(): Page {
  const cmds: [string, string][] = [
    ["ls, cat, grep", "Read files. cat -A shows tabs and line ends."],
    ["ps, logs <service>", "See what runs, where it listens, and why it stopped."],
    ["curl <url>", "Make requests inside the machine, like a user would."],
    ["set <key> <value>, write <file>", "Change a config line, or rewrite a whole file."],
    ["run <service>, stop <service>", "Services read their config only when they start."],
    ["ask <question>", "An AI assistant. It can't see the machine, so give it context."],
    ["submit", "The verifier: PASS or FAIL. Submit as often as you like."],
    ["explain, quit", "Write the root cause in a few lines, then end the session."],
  ];
  const first: Raw[] = [
    html`<div class="term__ln is-out">termer ~ $ challenge</div>`,
    html`<div class="term__ln is-out"> </div>`,
    html`<div class="term__ln">── 502 at the edge ──</div>`,
    html`<div class="term__ln is-out">After last night's deploy, http://shop.internal/ returns</div>`,
    html`<div class="term__ln is-out">502 Bad Gateway. Find out why and fix it.</div>`,
    html`<div class="term__ln is-out"> </div>`,
    html`<div class="term__ln is-out">This is a simulated machine: a consistent, deterministic</div>`,
    html`<div class="term__ln is-out">model of a few services and their config files.</div>`,
    html`<div class="term__ln is-out"> </div>`,
    html`<div class="term__ln is-cmd">curl -i http://shop.internal/</div>`,
    html`<div class="term__ln is-out is-fail">HTTP/1.1 502 Bad Gateway</div>`,
    html`<div class="term__ln is-cmd">ps</div>`,
    html`<div class="term__ln is-out">NAME      STATUS    LISTEN</div>`,
    html`<div class="term__ln is-out">nginx     running   127.0.0.1:80</div>`,
    html`<div class="term__ln is-out">shop-api  stopped   -</div>`,
    html`<div class="term__ln is-out">postgres  running   127.0.0.1:5432</div>`,
    html`<div class="term__ln is-prompt"></div>`,
  ];
  return {
    path: "/docs/run-a-challenge/",
    title: "Run a Termer challenge: what to expect as a candidate",
    description: "What happens when you run a Termer challenge: one command, a simulated broken system, up to 45 minutes, and what is recorded about your session.",
    body: html`<main id="top">
<section class="hero hero--split" data-enter aria-labelledby="hero-h">
  <div class="wrap">
    <div class="hero-text grid hero-split">
      <div class="hero-copy span-6">
        <h1 id="hero-h">Run a Termer challenge</h1>
        <p class="t-lead">One command opens a simulated machine with something broken. You have up to 45 minutes to find out why and fix it, with an AI assistant if you want one.</p>
        <div class="cmdbox"><code>curl -sL termer.example | bash</code></div>
        <p class="t-small muted">Your hiring team sends the exact command. Read the script first by running it without <code>| bash</code>.</p>
      </div>
      <div class="hero-visual frame frame--lit span-6 start-7" role="img" aria-label="The start of a challenge: the brief, then the first commands">
        <div class="stage"><div class="at-rise to-edge hero-term" style="--w: 560px; --ay: 48px">${terminal("termer", "challenge", first)}</div></div>
      </div>
    </div>
  </div>
</section>
<section class="section" id="expect" aria-labelledby="expect-h">
  <div class="wrap">
    <div class="grid grid--top">
      <div class="span-5 stack-6">
        <h2 id="expect-h">What the session gives you</h2>
        <p class="t-lead">17 commands, a broken service and a verifier. Time is recorded but never scored: how you work matters more than how fast.</p>
        <p>After three failed submits, or the same command three times with nothing changing, you can ask for a hint. Using one is fine; the reviewer sees that you did.</p>
      </div>
      <ul class="rows span-6 start-7">${cmds.map(([c, d]) => html`<li><span class="rows__name"><code>${c}</code></span><p>${d}</p></li>`)}</ul>
    </div>
  </div>
</section>
<section class="section ground-surface" id="consent" aria-labelledby="consent-h">
  <div class="wrap">
    <div class="grid grid--top">
      <div class="span-5 stack-6">
        <h2 id="consent-h">What is recorded, and for how long</h2>
        <p class="t-lead">Your intake answers, every command and its output, and your ask exchanges. Nothing from your own computer: the script installs nothing and reads none of your files.</p>
        <div class="stack-2">
          <p>Kept for 90 days unless your hiring team sets another window</p>
          <p>Seen only by the hiring team for that role</p>
          <p>A person reviews every session; nothing rejects you automatically</p>
        </div>
      </div>
      <div class="frame frame--split frame--lit span-6 start-7">
        <div class="stage"><div class="at-rise fit" style="--fit-max: 460px; --ax: max(24px, 50% - 230px); --ay: 48px">${consentNotice()}</div></div>
      </div>
    </div>
  </div>
</section>
</main>`,
    close: { heading: "Hiring engineers? Run these yourself.", line: "Practice challenges are free, so try one before you book a demo." },
  };
}
