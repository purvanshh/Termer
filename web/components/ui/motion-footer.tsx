"use client";

// A full-screen "curtain reveal" footer: it sits fixed under the page and is uncovered as the last screen
// scrolls up, with a scroll-scrubbed parallax (GSAP ScrollTrigger), a tilted marquee, an ambient glow and
// magnetic links. Every word and link comes in through props.
//
// Theming: it reads the shadcn tokens (--background, --foreground, --muted-foreground, --border, --primary,
// --primary-foreground, and --secondary / --destructive when they exist), plus a few optional hooks:
//   --font-display, --font-mono   the heading and marquee faces (default: inherit / ui-monospace)
//   --display-weight, --display-tracking-xl, --display-stretch   the heading's cut
//   --mf-radius   the link corners (default: fully round)
//   --mf-top      space kept clear at the top for a fixed nav (default: 0)
// Colours live in the inline stylesheet below rather than in utilities, so a host page whose base styles
// are unlayered (e.g. `a { color: inherit }`) can't override them.

import * as React from "react";
import { useEffect, useRef } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowUp, Heart } from "lucide-react";
import { cn } from "@/lib/utils";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger);
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// -------------------------------------------------------------------------
// 1. THEME-ADAPTIVE INLINE STYLES
// -------------------------------------------------------------------------
const STYLES = `
.cinematic-footer-wrapper {
  --mf-bg: var(--background, #0b0b0c);
  --mf-fg: var(--foreground, #f4f4f5);
  --mf-muted: var(--muted-foreground, color-mix(in oklch, var(--mf-fg) 62%, transparent));
  --mf-border: var(--border, color-mix(in oklch, var(--mf-fg) 12%, transparent));
  --mf-primary: var(--primary, #6d93f5);
  --mf-primary-ink: var(--primary-foreground, #ffffff);
  --mf-secondary: var(--secondary, var(--mf-muted));
  --mf-heart: var(--destructive, #e5484d);
  --mf-r: var(--mf-radius, 9999px);

  --pill-bg-1: color-mix(in oklch, var(--mf-fg) 3%, transparent);
  --pill-bg-2: color-mix(in oklch, var(--mf-fg) 1%, transparent);
  --pill-shadow: color-mix(in oklch, var(--mf-bg) 50%, transparent);
  --pill-highlight: color-mix(in oklch, var(--mf-fg) 10%, transparent);
  --pill-inset-shadow: color-mix(in oklch, var(--mf-bg) 80%, transparent);
  --pill-border: color-mix(in oklch, var(--mf-fg) 9%, transparent);
  --pill-bg-1-hover: color-mix(in oklch, var(--mf-fg) 8%, transparent);
  --pill-bg-2-hover: color-mix(in oklch, var(--mf-fg) 2%, transparent);
  --pill-border-hover: color-mix(in oklch, var(--mf-fg) 22%, transparent);
  --pill-shadow-hover: color-mix(in oklch, var(--mf-bg) 70%, transparent);
  --pill-highlight-hover: color-mix(in oklch, var(--mf-fg) 20%, transparent);

  background: var(--mf-bg);
  color: var(--mf-fg);
  font-family: var(--font-text, inherit);
  -webkit-font-smoothing: antialiased;
}

@keyframes footer-breathe {
  0% { transform: translate(-50%, -50%) scale(1); opacity: 0.6; }
  100% { transform: translate(-50%, -50%) scale(1.1); opacity: 1; }
}
@keyframes footer-scroll-marquee {
  from { transform: translateX(0); }
  to { transform: translateX(-50%); }
}
@keyframes footer-heartbeat {
  0%, 100% { transform: scale(1); filter: drop-shadow(0 0 5px color-mix(in oklch, var(--mf-heart) 50%, transparent)); }
  15%, 45% { transform: scale(1.2); filter: drop-shadow(0 0 10px color-mix(in oklch, var(--mf-heart) 80%, transparent)); }
  30% { transform: scale(1); }
}
@keyframes footer-blink {
  0%, 49% { opacity: 1; }
  50%, 100% { opacity: 0; }
}

.animate-footer-breathe { animation: footer-breathe 8s ease-in-out infinite alternate; }
.animate-footer-scroll-marquee { animation: footer-scroll-marquee 40s linear infinite; }
.animate-footer-heartbeat { animation: footer-heartbeat 2s cubic-bezier(0.25, 1, 0.5, 1) infinite; }

/* Grid */
.footer-bg-grid {
  background-size: 60px 60px;
  background-image:
    linear-gradient(to right, color-mix(in oklch, var(--mf-fg) 3.5%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in oklch, var(--mf-fg) 3.5%, transparent) 1px, transparent 1px);
  mask-image: linear-gradient(to bottom, transparent, black 30%, black 70%, transparent);
  -webkit-mask-image: linear-gradient(to bottom, transparent, black 30%, black 70%, transparent);
}

/* Aurora (centred by its keyframes, so no translate utility to double up with) */
.footer-aurora {
  transform: translate(-50%, -50%);
  background: radial-gradient(
    circle at 50% 50%,
    color-mix(in oklch, var(--mf-primary) 16%, transparent) 0%,
    color-mix(in oklch, var(--mf-secondary) 12%, transparent) 40%,
    transparent 70%
  );
}

/* Marquee band */
.footer-marquee {
  border-block: 1px solid color-mix(in oklch, var(--mf-border) 70%, transparent);
  background: color-mix(in oklch, var(--mf-bg) 60%, transparent);
  color: var(--mf-muted);
  font-family: var(--font-mono, ui-monospace, monospace);
  letter-spacing: 0.06em;
  box-shadow: 0 25px 50px -12px color-mix(in oklch, var(--mf-bg) 70%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.footer-sep-a { color: color-mix(in oklch, var(--mf-primary) 75%, transparent); }
.footer-sep-b { color: color-mix(in oklch, var(--mf-secondary) 60%, transparent); }

/* Glass links */
.footer-glass-pill {
  color: var(--mf-muted);
  border-radius: var(--mf-r);
  background: linear-gradient(145deg, var(--pill-bg-1) 0%, var(--pill-bg-2) 100%);
  box-shadow:
    0 10px 30px -10px var(--pill-shadow),
    inset 0 1px 1px var(--pill-highlight),
    inset 0 -1px 2px var(--pill-inset-shadow);
  border: 1px solid var(--pill-border);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  transition: background 0.4s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.4s cubic-bezier(0.16, 1, 0.3, 1),
    box-shadow 0.4s cubic-bezier(0.16, 1, 0.3, 1), color 0.4s cubic-bezier(0.16, 1, 0.3, 1);
}
.footer-glass-pill--lg { color: var(--mf-fg); }
.footer-glass-pill:hover {
  background: linear-gradient(145deg, var(--pill-bg-1-hover) 0%, var(--pill-bg-2-hover) 100%);
  border-color: var(--pill-border-hover);
  box-shadow: 0 20px 40px -10px var(--pill-shadow-hover), inset 0 1px 1px var(--pill-highlight-hover);
  color: var(--mf-fg);
}
.footer-pill-icon { color: var(--mf-muted); transition: color 0.3s ease; }
.footer-glass-pill:hover .footer-pill-icon { color: var(--mf-fg); }

/* The main action: the page's filled primary */
.footer-accent-pill {
  color: var(--mf-primary-ink);
  border-radius: var(--mf-r);
  background: var(--mf-primary);
  border: 1px solid color-mix(in oklch, var(--mf-primary) 80%, var(--mf-fg));
  box-shadow: 0 12px 34px -12px color-mix(in oklch, var(--mf-primary) 70%, transparent),
    inset 0 1px 0 color-mix(in oklch, white 25%, transparent);
  transition: background 0.4s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.4s cubic-bezier(0.16, 1, 0.3, 1);
}
.footer-accent-pill:hover {
  background: color-mix(in oklch, var(--mf-primary) 88%, var(--mf-fg));
  box-shadow: 0 22px 44px -12px color-mix(in oklch, var(--mf-primary) 80%, transparent),
    inset 0 1px 0 color-mix(in oklch, white 30%, transparent);
}

.cinematic-footer-wrapper :is(a, button):focus-visible {
  outline: 2px solid var(--mf-primary);
  outline-offset: 3px;
}

/* Giant background word */
.footer-giant-bg-text {
  font-family: var(--font-display, inherit);
  font-size: 26vw;
  line-height: 0.75;
  font-weight: 900;
  letter-spacing: -0.05em;
  color: transparent;
  /* a variable font's overlapping contours show through a stroke: hosts using one can set --mf-giant-stroke: 0 */
  -webkit-text-stroke: var(--mf-giant-stroke, 1px) color-mix(in oklch, var(--mf-fg) 6%, transparent);
  background: linear-gradient(180deg, color-mix(in oklch, var(--mf-fg) 11%, transparent) 0%, transparent 60%);
  -webkit-background-clip: text;
  background-clip: text;
}

/* Heading (sized here, not by utilities, so a host's own h2 rule can't win) */
.footer-heading {
  margin: 0;
  font-family: var(--font-display, inherit);
  font-weight: var(--display-weight, 800);
  font-stretch: var(--display-stretch, 100%);
  letter-spacing: var(--display-tracking-xl, -0.04em);
  font-size: clamp(3rem, 9.5vw, 8rem);
  line-height: 1.02;
  padding-bottom: 0.12em; /* room for descenders above the lead */
  text-align: center;
  text-wrap: balance;
}
.footer-text-glow {
  background: linear-gradient(180deg, var(--mf-fg) 0%, color-mix(in oklch, var(--mf-fg) 40%, transparent) 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
  filter: drop-shadow(0px 0px 20px color-mix(in oklch, var(--mf-fg) 15%, transparent));
}
.footer-cursor {
  display: inline-block;
  width: 0.42em;
  height: 0.8em;
  margin-left: 0.1em;
  vertical-align: -0.04em;
  background: var(--mf-primary);
  animation: footer-blink 1.1s steps(1, end) infinite;
}
.footer-lead {
  margin: 0;
  max-width: 44ch;
  color: var(--mf-muted);
  font-size: clamp(1rem, 1.35vw, 1.25rem);
  line-height: 1.5;
  text-align: center;
  text-wrap: pretty;
}
.footer-meta {
  color: var(--mf-muted);
  font-size: 0.75rem;
  font-weight: 500;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.footer-meta b { color: var(--mf-fg); font-weight: 700; letter-spacing: 0.02em; text-transform: none; font-size: 0.875rem; }
.footer-heart { color: var(--mf-heart); }

/* Pinned to the viewport only while its curtain is on (or about to come on) screen. The rest of the time it
   sits in the curtain's own box, so it measures where it shows, and an off-screen link focused by keyboard
   scrolls the page to it. Both places are clipped out of view when it switches. */
.cinematic-footer-wrapper { position: absolute; bottom: 0; left: 0; }
.cinematic-footer-wrapper[data-active] { position: fixed; }

/* Off screen: hold the loops and drop the costly blurs */
.cinematic-footer-wrapper:not([data-active]) :is(.animate-footer-breathe, .animate-footer-scroll-marquee, .animate-footer-heartbeat, .footer-cursor) {
  animation-play-state: paused;
}
.cinematic-footer-wrapper:not([data-active]) :is(.footer-glass-pill, .footer-marquee) {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

@media (prefers-reduced-motion: reduce) {
  .animate-footer-breathe, .animate-footer-scroll-marquee, .animate-footer-heartbeat, .footer-cursor { animation: none; }
  .footer-glass-pill, .footer-accent-pill { transition: none; }
}
`;

// -------------------------------------------------------------------------
// 2. MAGNETIC BUTTON PRIMITIVE
// -------------------------------------------------------------------------
type MagneticCommon = { className?: string; children?: React.ReactNode };
export type MagneticButtonProps =
  | (MagneticCommon & React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string })
  | (MagneticCommon & React.ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined });

/** A link (with href) or a button that leans toward the pointer and springs back. Fine pointers only, and
 *  never under reduced motion. */
export const MagneticButton = React.forwardRef<HTMLElement, MagneticButtonProps>(function MagneticButton(
  { className, children, ...props },
  forwardedRef,
) {
  const localRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = localRef.current;
    if (!el || reducedMotion() || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left - r.width / 2;
      const y = e.clientY - r.top - r.height / 2;
      gsap.to(el, {
        x: x * 0.4,
        y: y * 0.4,
        rotationX: -y * 0.15,
        rotationY: x * 0.15,
        scale: 1.05,
        transformPerspective: 600,
        ease: "power2.out",
        duration: 0.4,
        overwrite: "auto",
      });
    };
    const leave = () => {
      gsap.to(el, { x: 0, y: 0, rotationX: 0, rotationY: 0, scale: 1, ease: "elastic.out(1, 0.3)", duration: 1.2, overwrite: "auto" });
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      gsap.killTweensOf(el);
      gsap.set(el, { clearProps: "transform" });
    };
  }, []);

  const setRef = (node: HTMLElement | null) => {
    localRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  const cls = cn("cursor-pointer will-change-transform", className);
  if (props.href !== undefined) {
    return (
      <a ref={setRef} className={cls} {...(props as React.AnchorHTMLAttributes<HTMLAnchorElement>)}>
        {children}
      </a>
    );
  }
  const { type = "button", ...rest } = props as React.ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <button ref={setRef} type={type} className={cls} {...rest}>
      {children}
    </button>
  );
});

// -------------------------------------------------------------------------
// 3. MAIN COMPONENT
// -------------------------------------------------------------------------
export type FooterLink = {
  label: string;
  href: string;
  /** An icon before the label (e.g. a lucide-react icon). Primary links only. */
  icon?: React.ReactNode;
  /** Fill it with the primary colour: the one main action. Primary links only. */
  accent?: boolean;
};

export type CinematicFooterProps = {
  /** The big line in the middle. */
  heading?: React.ReactNode;
  /** A block cursor blinking after the heading. */
  cursor?: boolean;
  /** One line under the heading. */
  lead?: React.ReactNode;
  /** Phrases for the tilted band at the top; they repeat to fill it. */
  marquee?: string[];
  /** The large links under the heading. */
  primaryLinks?: FooterLink[];
  /** The small links under those. */
  secondaryLinks?: FooterLink[];
  /** The outlined word behind everything. */
  giantText?: string;
  /** Bottom left. */
  copyright?: React.ReactNode;
  /** Bottom centre: "Crafted with ♥ by {credit}". Leave out to hide it. */
  credit?: string;
  /** Bottom right: a back-to-top button. */
  backToTop?: boolean;
  id?: string;
  className?: string;
};

function MarqueeItem({ items }: { items: string[] }) {
  return (
    <div className="flex shrink-0 items-center gap-12 px-6">
      {items.map((t, i) => (
        <React.Fragment key={i}>
          <span className="whitespace-nowrap">{t}</span>
          <span className={i % 2 ? "footer-sep-b" : "footer-sep-a"}>✦</span>
        </React.Fragment>
      ))}
    </div>
  );
}

export function CinematicFooter({
  heading = "Ready to begin?",
  cursor = false,
  lead,
  marquee = [],
  primaryLinks = [],
  secondaryLinks = [],
  giantText,
  copyright,
  credit,
  backToTop = true,
  id,
  className,
}: CinematicFooterProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const giantTextRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const leadRef = useRef<HTMLParagraphElement>(null);
  const linksRef = useRef<HTMLDivElement>(null);

  // Scroll-scrubbed parallax and reveal.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper || reducedMotion()) return;

    const ctx = gsap.context(() => {
      if (giantTextRef.current) {
        gsap.fromTo(
          giantTextRef.current,
          { y: "10vh", scale: 0.8, opacity: 0 },
          {
            y: "0vh",
            scale: 1,
            opacity: 1,
            ease: "power1.out",
            scrollTrigger: { trigger: wrapper, start: "top 80%", end: "bottom bottom", scrub: 1 },
          },
        );
      }
      gsap.fromTo(
        [headingRef.current, leadRef.current, linksRef.current].filter(Boolean),
        { y: 50, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          stagger: 0.15,
          ease: "power3.out",
          scrollTrigger: { trigger: wrapper, start: "top 40%", end: "bottom bottom", scrub: 1 },
        },
      );
    }, wrapper);

    // Content above can change height after load (images, other islands): re-measure the triggers.
    let t = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(t);
      t = window.setTimeout(() => ScrollTrigger.refresh(), 150);
    });
    ro.observe(document.body);

    return () => {
      clearTimeout(t);
      ro.disconnect();
      ctx.revert();
    };
  }, []);

  // Pin the footer and run its loops only while the curtain is near the screen, and uncover it fully when a
  // keyboard user tabs into it (once pinned, focusing a link wouldn't scroll the page by itself).
  useEffect(() => {
    const wrapper = wrapperRef.current;
    const footer = footerRef.current;
    if (!wrapper || !footer) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) footer.setAttribute("data-active", "");
        else footer.removeAttribute("data-active");
      },
      { rootMargin: "100px 0px" },
    );
    io.observe(wrapper);
    const reveal = () => {
      if (wrapper.getBoundingClientRect().bottom > window.innerHeight + 1) wrapper.scrollIntoView({ block: "end" });
    };
    wrapper.addEventListener("focusin", reveal);
    return () => {
      io.disconnect();
      wrapper.removeEventListener("focusin", reveal);
    };
  }, []);

  const scrollToTop = () => window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: STYLES }} />

      {/* The curtain: it sits in the flow and its clip-path shows the fixed footer only inside its own box. */}
      <div
        ref={wrapperRef}
        id={id}
        className={cn("relative h-svh w-full", className)}
        style={{ clipPath: "polygon(0% 0, 100% 0%, 100% 100%, 0 100%)" }}
      >
        <footer
          ref={footerRef}
          className="cinematic-footer-wrapper flex h-svh w-full flex-col justify-between overflow-hidden"
        >
          {/* Ambient light and grid */}
          <div className="footer-aurora animate-footer-breathe pointer-events-none absolute left-1/2 top-1/2 z-0 h-[60vh] w-[80vw] rounded-[50%] blur-[80px]" />
          <div className="footer-bg-grid pointer-events-none absolute inset-0 z-0" />

          {giantText ? (
            <div
              ref={giantTextRef}
              aria-hidden="true"
              className="footer-giant-bg-text pointer-events-none absolute -bottom-[5vh] left-1/2 z-0 -translate-x-1/2 select-none whitespace-nowrap"
            >
              {giantText}
            </div>
          ) : null}

          {/* 1. Tilted marquee */}
          {marquee.length ? (
            <div
              aria-hidden="true"
              className="footer-marquee absolute left-0 z-10 w-full -rotate-2 scale-110 overflow-hidden py-3 md:py-4 top-[calc(var(--mf-top,0px)+1.25rem)] md:top-[calc(var(--mf-top,0px)+2.5rem)]"
            >
              <div className="animate-footer-scroll-marquee flex w-max text-xs md:text-sm">
                <MarqueeItem items={marquee} />
                <MarqueeItem items={marquee} />
              </div>
            </div>
          ) : null}

          {/* 2. Centre */}
          <div
            className={cn(
              "relative z-10 mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-6",
              marquee.length
                ? "pt-[calc(var(--mf-top,0px)+5.5rem)] md:pt-[calc(var(--mf-top,0px)+7rem)]"
                : "pt-[calc(var(--mf-top,0px)+2rem)]",
            )}
          >
            <h2 ref={headingRef} className="footer-heading">
              <span className="footer-text-glow">{heading}</span>
              {cursor ? <span className="footer-cursor" aria-hidden="true" /> : null}
            </h2>
            {lead ? (
              <p ref={leadRef} className="footer-lead mt-6 md:mt-8">
                {lead}
              </p>
            ) : null}

            <div ref={linksRef} className="mt-8 flex w-full flex-col items-center gap-4 md:mt-12 md:gap-6">
              {primaryLinks.length ? (
                <div className="flex w-full flex-wrap justify-center gap-3 md:gap-4">
                  {primaryLinks.map((l) => (
                    <MagneticButton
                      key={l.label + l.href}
                      href={l.href}
                      className={cn(
                        "flex items-center gap-3 px-7 py-4 text-sm font-semibold md:px-10 md:py-5 md:text-base",
                        l.accent ? "footer-accent-pill" : "footer-glass-pill footer-glass-pill--lg",
                      )}
                    >
                      {l.icon ? (
                        <span className={cn("flex [&>svg]:size-5 md:[&>svg]:size-6", !l.accent && "footer-pill-icon")} aria-hidden="true">
                          {l.icon}
                        </span>
                      ) : null}
                      {l.label}
                    </MagneticButton>
                  ))}
                </div>
              ) : null}

              {secondaryLinks.length ? (
                <nav aria-label="Footer" className="mt-1 flex w-full flex-wrap justify-center gap-2 md:mt-2 md:gap-4">
                  {secondaryLinks.map((l) => (
                    <MagneticButton
                      key={l.label + l.href}
                      href={l.href}
                      className="footer-glass-pill px-4 py-2 text-xs font-medium md:px-6 md:py-3 md:text-sm"
                    >
                      {l.label}
                    </MagneticButton>
                  ))}
                </nav>
              ) : null}
            </div>
          </div>

          {/* 3. Bottom bar */}
          <div className="relative z-20 flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-3 px-6 pb-6 md:flex-nowrap md:px-12 md:pb-8">
            {credit ? (
              <div className="order-1 flex w-full justify-center md:order-2 md:w-auto">
                <p className="footer-glass-pill footer-meta flex cursor-default items-center gap-2 px-5 py-2.5 md:px-6 md:py-3">
                  <span>Crafted with</span>
                  <Heart className="footer-heart animate-footer-heartbeat size-3.5 md:size-4" fill="currentColor" strokeWidth={0} role="img" aria-label="love" />
                  <span>by</span>
                  <b>{credit}</b>
                </p>
              </div>
            ) : null}
            <p className="footer-meta order-2 md:order-1 md:flex-1">{copyright}</p>
            <div className="order-3 flex md:flex-1 md:justify-end">
              {backToTop ? (
                <MagneticButton
                  onClick={scrollToTop}
                  aria-label="Back to top"
                  className="footer-glass-pill group flex size-11 items-center justify-center md:size-12"
                >
                  <ArrowUp className="size-5 transition-transform duration-300 group-hover:-translate-y-1" aria-hidden="true" />
                </MagneticButton>
              ) : null}
            </div>
          </div>
        </footer>
      </div>
    </>
  );
}
