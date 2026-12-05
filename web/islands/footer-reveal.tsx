// Every marketing page's footer as a React island: <CinematicFooter>, uncovered as the last screen scrolls
// up. The page is static HTML (the design kit owns its DOM), so this replaces the generator's static
// footer.closing, which stays the footer when scripts don't run.
import { createRoot } from "react-dom/client";
import { CalendarDays, CodeXml, SquareTerminal } from "lucide-react";
import { CinematicFooter, type FooterLink } from "@/components/ui/motion-footer";
import { FOOTER_COPYRIGHT, FOOTER_GIANT, FOOTER_HEADING, FOOTER_MARQUEE, FOOTER_OWNER, type FooterData, type FooterLinkData } from "./footer-copy";

const ICONS = { calendar: <CalendarDays />, terminal: <SquareTerminal />, code: <CodeXml /> };
const link = (l: FooterLinkData): FooterLink => ({ ...l, icon: l.icon ? ICONS[l.icon] : undefined });

const old = document.querySelector<HTMLElement>("footer.closing");
const json = document.getElementById("footer-data")?.textContent;
if (old && json && typeof IntersectionObserver !== "undefined" && typeof ResizeObserver !== "undefined") {
  const data = JSON.parse(json) as FooterData;
  // The host takes the footer's place and its #contact anchor; the theme comes from the page (islands.css).
  const host = document.createElement("div");
  host.className = "mf-host";
  old.replaceWith(host);
  createRoot(host).render(
    <CinematicFooter
      id="contact"
      heading={FOOTER_HEADING}
      cursor
      lead={data.line}
      marquee={FOOTER_MARQUEE}
      primaryLinks={data.primary.map(link)}
      secondaryLinks={data.secondary.map(link)}
      giantText={FOOTER_GIANT}
      copyright={FOOTER_COPYRIGHT}
      credit={FOOTER_OWNER}
    />,
  );
}
