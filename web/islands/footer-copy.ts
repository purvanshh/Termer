// The cinematic footer's words, shared by the island and the page generator. The generator writes the
// page's own links and closing line as JSON beside the static footer; the island adds the rest from here.
export type FooterLinkData = { label: string; href: string; icon?: "calendar" | "terminal" | "code"; accent?: boolean };
export type FooterData = { line: string; primary: FooterLinkData[]; secondary: FooterLinkData[] };

export const FOOTER_HEADING = "Ready to test?";
// The hero's session, as Termer reads it: reproduce, ask, check the advice, find the real cause, fix, verify.
export const FOOTER_MARQUEE = [
  "$ curl -i → 502",
  "ask → restart nginx",
  "$ curl -i → still 502",
  "$ grep proxy_pass → :3081",
  "$ set nginx.upstream :3000",
  "$ submit → PASS",
];
export const FOOTER_GIANT = "termer";
export const FOOTER_OWNER = "purvansh";
export const FOOTER_COPYRIGHT = "© 2026 Termer by purvansh";
