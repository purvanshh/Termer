// The landing hero as a React island: <Elias> (components/ui/elias-author-hero.tsx) set for Termer. The
// giant name is the wordmark; the figure standing in front of it is a candidate's recorded terminal, and
// the cursor's ink spotlight turns it into the judge's proof of the same session: the commands each
// score cites, marked in the margin. The book carousel is the live challenges as runbooks; the letter
// that writes itself is the judge's rationale, sealed and sent to the hiring team.
//
// The marketing page is static HTML, so this mounts into the hero <section> the generator writes (its
// no-script form), reading the content from the JSON the generator puts beside it.
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import { Elias, type EliasBook } from "@/components/ui/elias-author-hero";
import type { Cite, HeroChallenge, HeroData, TermLine } from "./hero-data";

const DEMO = "mailto:hello@termer.example?subject=Termer%20demo";

// The page's own buttons (the kit's primary with its arrow, and the secondary), so the hero draws each action
// exactly as the nav and the closing do
const Arrow = () => (
  <svg className="m-arrow" viewBox="0 0 12 12" aria-hidden="true">
    <path className="m-arrow__stem" d="M1 6h8" />
    <path className="m-arrow__head" d="M4.5 2.5 8 6l-3.5 3.5" />
  </svg>
);

/* The figure: one terminal, drawn twice (as recorded, and as the judge reads it), laid out identically */
function Terminal({ data, judged }: { data: HeroData; judged?: boolean }) {
  const cites = new Map<number, Cite>(data.cites.map((c) => [c.seq, c]));
  const marked = new Set<number>();
  return (
    <div className={judged ? "tf tf--judged" : "tf"} aria-hidden="true">
      <div className="tf__bar">
        <span className="tf__dots">
          <i />
          <i />
          <i />
        </span>
        <span className="tf__title">
          <b>{data.challenge}</b> · networking
        </span>
        <span className="tf__meta">{judged ? "judge view" : `session ${data.session}`}</span>
      </div>
      <div className="tf__body">
        {data.lines.map((line: TermLine, i) => {
          const cite = cites.get(line.seq);
          const first = cite && !marked.has(line.seq);
          if (first) marked.add(line.seq);
          return (
            <div key={i} className={`tf__ln is-${line.kind}${cite ? " is-cited" : ""}`}>
              <span className="tf__seq">{first ? `#${line.seq}` : ""}</span>
              <span className="tf__tx">{line.text}</span>
              {judged && first && (
                <span className="tf__cite">
                  {cite.dims} <b>{cite.score}</b>
                </span>
              )}
            </div>
          );
        })}
        <div className="tf__ln is-cmd">
          <span className="tf__seq" />
          <span className="tf__tx">
            <i className="tf__caret" />
          </span>
        </div>
      </div>
    </div>
  );
}

/* Runbook covers, one per live fault class: a mark of the fault drawn in the cover's own colours */
function Cover({ fault }: { fault: HeroChallenge["fault"] }): ReactNode {
  if (fault === "networking")
    return (
      <svg viewBox="0 0 100 139" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <g stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.2" fill="none">
          <path d="M22 96 L50 80 L78 96 M50 80 L50 112" />
          <path d="M22 96 L50 112" strokeDasharray="2.5 2.5" strokeOpacity="0.35" />
        </g>
        <path d="M78 96 L50 112" stroke="#ff8a7a" strokeWidth="1.6" strokeDasharray="3 2.4" fill="none" />
        <g fill="currentColor">
          <circle cx="50" cy="80" r="4.2" />
          <circle cx="22" cy="96" r="3.4" fillOpacity="0.7" />
          <circle cx="50" cy="112" r="3.4" fillOpacity="0.7" />
          <circle cx="78" cy="96" r="3.4" fillOpacity="0.7" />
        </g>
      </svg>
    );
  if (fault === "process")
    return (
      <svg viewBox="0 0 100 139" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <g fill="currentColor">
          {[0, 1, 2, 3, 4].map((i) => (
            <rect key={i} x="14" y={78 + i * 9} width={[56, 40, 64, 30, 48][i]} height="4" rx="2" fillOpacity={i === 2 ? 1 : 0.28} />
          ))}
        </g>
        <rect x="82" y="94" width="5" height="8" rx="1" fill="#2456d6" />
      </svg>
    );
  return (
    <svg viewBox="0 0 100 139" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <g fill="currentColor">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <rect key={i} x={i === 3 ? 26 : 14 + (i % 2) * 6} y={74 + i * 8} width={[38, 52, 30, 44, 36, 26][i]} height="3" rx="1.5" fillOpacity={i === 3 ? 1 : 0.3} />
        ))}
      </g>
      <path d="M14 99.5 h8 l-2.5 -2.5 M22 99.5 l-2.5 2.5" stroke="#6d93f5" strokeWidth="1.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}

const COVER_COLOURS: Record<HeroChallenge["fault"], EliasBook["colors"]> = {
  networking: { cover: "#2456d6", type: "#ffffff", spine: "#26251e" },
  process: { cover: "#e6e5e1", type: "#26251e", spine: "#2456d6" },
  file_config: { cover: "#26251e", type: "#e6e5e1", spine: "#6d93f5" },
};

// The cover title broken by hand into short lines, two or three words each
const breakTitle = (title: string) => {
  const words = title.split(" ");
  const out: string[] = [];
  for (const w of words) {
    const last = out[out.length - 1];
    if (last && (last + " " + w).length <= 9) out[out.length - 1] = `${last} ${w}`;
    else out.push(w);
  }
  return out.slice(0, 4);
};

function HeroTermer({ data, splash }: { data: HeroData; splash: boolean }) {
  const books: EliasBook[] = data.challenges.map((c) => ({
    label: "Live challenge",
    title: c.title,
    coverLines: breakTitle(c.title),
    topics: [c.faultLabel, `Level ${c.difficulty}`],
    cover: <Cover fault={c.fault} />,
    colors: COVER_COLOURS[c.fault],
    chapter: "The brief",
    chapterTitle: c.faultLabel,
    text: c.brief,
  }));

  return (
    <Elias
      as="div"
      className="wrap"
      heroClassName="hero-text"
      id="hero"
      name={{ first: "Termer", last: "by purvansh" }}
      intro={{
        asHeading: true,
        roles: ["Networking", "Process", "Config"],
        headline: ["Terminal hiring tests", "for engineers"],
        description: "Candidates debug a broken service in a simulated shell. Six process scores, each citing the command behind it.",
        actions: [
          { label: "Book a demo", href: DEMO, node: <a className="btn btn--primary" href={DEMO}>Book a demo<Arrow /></a> },
          { label: "Try a challenge", href: "/docs/run-a-challenge/", node: <a className="btn btn--secondary" href="/docs/run-a-challenge/">Try a challenge</a> },
        ],
      }}
      figure={{
        node: <Terminal data={data} />,
        ink: <Terminal data={data} judged />,
        label: `A recorded session on the ${data.challenge} challenge: the candidate checks the assistant's advice, finds nginx pointing at the wrong port, fixes it and passes the verifier. Point at it to see the commands the judge cites.`,
        ratio: 0.6,
      }}
      books={books}
      bookCard={{ href: "/how-it-works/", open: "Open the brief of", close: "Close and show the next challenge after", folio: "Brief" }}
      letter={{
        eyebrow: "The judge's rationale",
        greeting: `Session ${data.session},`,
        stamp: "Cited",
        postmark: "Scored",
        seal: "T",
        sealing: "Sent to the hiring team",
        messages: data.rationale,
        counter: "Score",
      }}
      socialLinks={[
        { label: "How it works", href: "/how-it-works/", external: false },
        { label: "Pricing", href: "/pricing/", external: false },
        { label: "Run a challenge", href: "/docs/run-a-challenge/", external: false },
      ]}
      motion={{
        letter: { perCharacter: 0.032, pauseAfterPunctuation: 0.3, beforeSeal: 1.2, sealHold: 4 },
        letterTilt: 0,
        bookCycle: 3.6,
        cursor: { readLabel: "Brief" },
        spotlight: { radius: 150, readyAfter: 1.6 },
      }}
      splash={splash ? { drawAt: 0.05, drawDuration: 0.6, floodAt: 0.45, floodDuration: 0.5, openAt: 1, openDuration: 0.7, firstSize: 236, lastSize: 118 } : false}
    />
  );
}

const host = document.getElementById("hero-host");
const json = document.getElementById("hero-data")?.textContent;
if (host && json) {
  const data = JSON.parse(json) as HeroData;
  // the splash plays once a visit: a second page view opens straight onto the hero
  let splash = true;
  try {
    splash = sessionStorage.getItem("termer-splash") !== "1";
    sessionStorage.setItem("termer-splash", "1");
  } catch {
    /* storage blocked: the splash plays */
  }
  // the static hero's centred layout goes with its content
  host.classList.remove("hero--centred");
  host.classList.add("is-live");
  createRoot(host).render(<HeroTermer data={data} splash={splash} />);
}
