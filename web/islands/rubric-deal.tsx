// The landing page's rubric section as a React island: the six process scores of one recorded session,
// dealt into a 3 x 2 grid by <CardDeal> as you scroll. The marketing page is static HTML (the design kit
// owns its DOM), so this mounts into its own <section id="rubric">, replacing the static fallback grid
// the generator writes there.
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { CardDeal, type DealCard } from "@/components/ui/card-deal";
import { DEAL_HEADING, DEAL_LINE, type DealItem } from "./rubric-copy";

const isDark = () => document.documentElement.classList.contains("dark");
// The light is the palette's blueprint blue, lifted on the dark grade (the same pair as the page's action colour).
const TINT = { dark: { tint: "#6d93f5", ink: "#0d1015" }, light: { tint: "#2456d6", ink: "#ffffff" } };
// The grid sits on the page's .wrap lines: the kit's gutter on each side, never wider than 1280.
const gutter = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gut")) || 80;

function Face({ item }: { item: DealItem }) {
  return (
    <div className="dc">
      <div className="dc__in">
        <div className="dc__top">
          <span className="dc__dim">{item.dimension}</span>
          <span className="dc__score">
            {item.score}
            <i>/5</i>
          </span>
        </div>
        <div className="dc__cmd">
          <span className="dc__seq">#{item.seq}</span>
          <span className="dc__line">{item.command}</span>
        </div>
        <p className="dc__ev">{item.evidence}</p>
      </div>
    </div>
  );
}

function RubricDeal({ items, headroom }: { items: DealItem[]; headroom: number }) {
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    // the theme button flips html.dark; the light follows
    const mo = new MutationObserver(() => setDark(isDark()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  const t = dark ? TINT.dark : TINT.light;
  const cards: DealCard[] = items.map((item) => ({
    label: `${item.dimension}, ${item.score} out of 5: ${item.evidence} (command ${item.seq}: ${item.command})`,
    content: <Face item={item} />,
  }));
  return (
    <CardDeal
      cards={cards}
      columns={3}
      aspect={0.62}
      radius={18}
      length={2}
      tint={t.tint}
      tintInk={t.ink}
      curl={90}
      headroom={headroom}
      footroom={0.04}
      maxWidth={1280}
      inset={gutter}
    >
      <div className="deal__head">
        <div className="wrap">
          <h2 id="rubric-h" className="deal__h2">
            {DEAL_HEADING} <span className="muted">{DEAL_LINE}</span>
          </h2>
        </div>
      </div>
    </CardDeal>
  );
}

// The cards come from the page itself (the generator writes them as JSON beside the static grid), so the
// bundle carries no fixtures.
const host = document.getElementById("rubric");
const json = document.getElementById("rubric-cards")?.textContent;
if (host && json && typeof IntersectionObserver !== "undefined") {
  const items = JSON.parse(json) as DealItem[];
  // The grid starts 48px under the heading (the system's heading-to-content gap), measured on the static
  // section before it is replaced: the live heading sits at the same place, at the same width.
  const head = host.querySelector("h2");
  const below = head ? head.getBoundingClientRect().bottom - host.getBoundingClientRect().top + 48 : innerHeight * 0.3;
  const headroom = Math.min(0.5, below / innerHeight);
  host.classList.add("is-live");
  host.setAttribute("aria-labelledby", "rubric-h");
  createRoot(host).render(<RubricDeal items={items} headroom={headroom} />);
}
