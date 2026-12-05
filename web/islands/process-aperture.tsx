// The landing page's process section as a React island: "Judge the process, not the diff." set large, with a
// window between the halves. Shut, the window shows the one-line diff a take-home test would grade. Scroll and
// it opens into a blueprint of the whole session behind that diff: every command, the question to the
// assistant, the re-check, the fix and the verdict, the telling moments marked on leader lines, with a
// drawing's title block in the corner. Without scripts, the static section the generator writes stays.
//
// Theme: every colour is a CSS variable in site.css that flips with html.dark, so the theme button needs no
// code here. Reduced motion shows the window open.
import { createRoot } from "react-dom/client";
import { ApertureScroll } from "@/components/ui/aperture-scroll-hero";
import { PROCESS_END, PROCESS_LEAD, PROCESS_START, sheetHeading, type Sheet, type SheetStep } from "./process-copy";

function Arrow() {
  return (
    <svg className="m-arrow" viewBox="0 0 12 12" aria-hidden="true">
      <path className="m-arrow__stem" d="M1 6h8" />
      <path className="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5" />
    </svg>
  );
}

// What the shut window shows (and the drawing's ground once open): the diff at the slot, on a blueprint
// with a crosshair and measuring rings centred on it, and registration marks in the corners.
function Blueprint({ sheet }: { sheet: Sheet }) {
  return (
    <div className="bp">
      <span className="bp__axis bp__axis--x" />
      <span className="bp__axis bp__axis--y" />
      {[1, 2, 3, 4].map((r) => (
        <span key={r} className="bp__ring" style={{ ["--r" as string]: r }} />
      ))}
      <div className="bp__diff">
        <span className="bp__file">{sheet.diff.file}</span>
        <span className="bp__del">- proxy_pass :{sheet.diff.del};</span>
        <span className="bp__add">+ proxy_pass :{sheet.diff.add};</span>
        <span className="bp__dim">What a take-home grades</span>
      </div>
      <span className="bp__reg bp__reg--tl" />
      <span className="bp__reg bp__reg--tr" />
      <span className="bp__reg bp__reg--bl" />
      <span className="bp__reg bp__reg--br" />
    </div>
  );
}

function Step({ step, diff }: { step: SheetStep; diff: Sheet["diff"] }) {
  return (
    <li className={`sh__row is-${step.kind}${step.fix ? " is-fix" : ""}${step.note ? " has-note" : ""}`}>
      <span className="sh__seq">#{step.seq}</span>
      <span className="sh__body">
        <span className="sh__cmd">
          {step.kind === "cmd" && <i aria-hidden>$ </i>}
          {step.text}
        </span>
        {step.fix ? (
          <span className="sh__out sh__diff">
            <del>:{diff.del}</del> <ins>:{diff.add}</ins>
          </span>
        ) : (
          step.out && <span className={`sh__out${step.fail ? " is-fail" : ""}`}>{step.out}</span>
        )}
      </span>
      <span className="sh__leader" aria-hidden />
      <span className="sh__note">{step.note}</span>
    </li>
  );
}

function ProcessSheet({ sheet }: { sheet: Sheet }) {
  return (
    <div className="sh">
      <div className="wrap sh__grid">
        <div className="sh__pitch">
          <p className="sh__kicker">What Termer sees</p>
          <h3 className="sh__h">{sheetHeading(sheet)}</h3>
          <p className="t-lead sh__lead">{PROCESS_LEAD}</p>
          <div className="btn-row">
            <a className="btn btn--primary" href={sheet.demo}>
              See the source code
              <Arrow />
            </a>
            <a className="btn btn--secondary" href="/how-it-works/">
              See how scoring works
            </a>
          </div>
        </div>
        <figure className="sh__dwg" aria-label={`Session ${sheet.session}, ${sheet.challenge}: every step from the first curl to the passing verifier, with the moments the judge reads marked`}>
          <ol className="sh__log">
            {sheet.steps.map((s) => (
              <Step key={s.seq} step={s} diff={sheet.diff} />
            ))}
          </ol>
          <dl className="sh__block">
            <div><dt>Session</dt><dd>{sheet.session}</dd></div>
            <div><dt>Challenge</dt><dd>{sheet.challenge}</dd></div>
            <div><dt>Fault</dt><dd>{sheet.fault}</dd></div>
            <div><dt>Judge</dt><dd>{sheet.judge}</dd></div>
            <div><dt>Events</dt><dd>{sheet.events}</dd></div>
            <div><dt>Sheet</dt><dd>1 of 1</dd></div>
          </dl>
        </figure>
      </div>
    </div>
  );
}

const host = document.getElementById("process");
const json = document.getElementById("process-sheet")?.textContent;
if (host && json) {
  const sheet = JSON.parse(json) as Sheet;
  host.classList.add("is-live");
  createRoot(host).render(
    <ApertureScroll
      titleStart={PROCESS_START}
      titleEnd={PROCESS_END}
      headingAs="h2"
      headingId="process-h"
      scrollHint="Scroll to open the session"
      scrollScreens={3}
      window={<Blueprint sheet={sheet} />}
    >
      <ProcessSheet sheet={sheet} />
    </ApertureScroll>,
  );
}
