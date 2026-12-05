// The roles section's panels: a slow liquid-metal ground (components/ui/liquid-metal-shader.tsx) behind each
// role's terminal fragment, in place of the lit sand. Six panels sit on two screens; only the ones on screen
// draw. Before a shader mounts, and wherever WebGL is refused, the panel keeps the page's still metal.
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { LiquidMetalShader } from "@/components/ui/liquid-metal-shader";

const isDark = () => document.documentElement.classList.contains("dark");

// Warm silver from the page's stone palette: a bright metal on the evening grade, a softer pewter on the light one
const TONES = {
  dark: { baseColor: "#2a2925", metalColor: "#bebaaf", highlightColor: "#faf7f0" },
  light: { baseColor: "#5f5c55", metalColor: "#c9c6bd", highlightColor: "#ffffff" },
};
// A still frame of the same metal under the canvas: what a refused shader (or a lost context) shows
const STILL = {
  dark: { background: "#2a2925 url(/metal/metal-dark.jpg) center / cover no-repeat" },
  light: { background: "#8a877f url(/metal/metal-light.jpg) center / cover no-repeat" },
};
// Each panel pours its own metal: a different grain, flow and speed, so no two read as the same picture
const POURS = [
  { scale: 0.86, distortion: 0.62, speed: 0.3 },
  { scale: 1.12, distortion: 0.5, speed: 0.36 },
  { scale: 0.98, distortion: 0.7, speed: 0.27 },
  { scale: 1.2, distortion: 0.56, speed: 0.33 },
  { scale: 0.9, distortion: 0.66, speed: 0.29 },
  { scale: 1.05, distortion: 0.52, speed: 0.35 },
];

// Mounting: every panel's shader starts once, as the section comes near, and stays. Creating and tearing
// down WebGL contexts while the page scrolls compiles a shader mid-scroll, a visible hitch (worst in Safari).
// Each shader pauses itself while its panel is off screen, so a parked context costs memory, not frames.
const hosts = [...document.querySelectorAll<HTMLElement>("#roles [data-metal]")];
const listeners = new Map<HTMLElement, (on: boolean) => void>();
const section = document.getElementById("roles");
const io = new IntersectionObserver((entries) => {
  if (!entries.some((e) => e.isIntersecting)) return;
  io.disconnect();
  for (const set of listeners.values()) set(true);
}, { rootMargin: "50% 0px" });
if (section) io.observe(section);

function MetalGround({ host, index }: { host: HTMLElement; index: number }) {
  const [live, setLive] = useState(false);
  const [dark, setDark] = useState(isDark);

  useEffect(() => {
    listeners.set(host, setLive);
    const mo = new MutationObserver(() => setDark(isDark()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      listeners.delete(host);
      mo.disconnect();
    };
  }, [host]);

  if (!live) return null;
  const pour = POURS[index % POURS.length]!;
  return <LiquidMetalShader className="metal__surface" style={dark ? STILL.dark : STILL.light} {...(dark ? TONES.dark : TONES.light)} {...pour} pixelRatio={0.5} />;
}

hosts.forEach((host, index) => {
  host.classList.add("is-live");
  // alternate panels pour the other way, so the row never mirrors one picture
  if (index % 2) host.classList.add("metal--flip");
  createRoot(host).render(<MetalGround host={host} index={index} />);
});
