// Termer by purvansh: terminal-native engineering assessments on Cloudflare Workers.
//
//   GET  /  /r/<role>        → the interactive script (curl -sL <host> | bash); browsers get the landing page
//   GET  /ps  /r/<role>/ps   → the same for Windows PowerShell (irm https://<host>/ps | iex)
//   /arena/*                 → candidate API: sessions, commands, practice reports (src/arena/api.js)
//   GET  /admin              → the dashboard; /api/* is its JSON API (src/admin/api.js)
//   GET  /health             → "ok"
//   cron                     → the improver: calibration, judge evolution, challenge generation, retention
//
// Your pages, questions, roles and policies live in termer.config.js, not here.

import config from "../termer.config.js";
import TEMPLATE from "./termer.sh";
import PS_TEMPLATE from "./termer.ps1";
import DASHBOARD from "./admin/dashboard.html";
import { checkConfig, renderPowerShell, renderScript, runCommand, runCommandWindows } from "./render.js";
import { arenaSettings } from "./arena/settings.js";
import { byokAllowed } from "./arena/byok.js";
import { handleArena, text } from "./arena/api.js";
import { handleAdmin } from "./admin/api.js";
import { landingPage } from "./landing.js";
import { ensureSeeded } from "./arena/db.js";
import { runImprover } from "./arena/improver.js";

export { ArenaSession } from "./arena/do.js";

checkConfig(config);

const scripts = new Map(); // rendered script per client + origin + role

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    // The script gets piped into bash, so never serve it over plain http.
    if (url.protocol === "http:" && !local) {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    const origin = url.origin;
    const settings = arenaSettings(config, env);
    const p = url.pathname;

    const roleMatch = p.match(/^\/r\/([a-z][a-z0-9-]{0,30})(\/ps)?\/?$/);
    const psPath = p === "/ps" || p === "/ps/" || p === "/termer.ps1" || !!roleMatch?.[2];
    if (request.method === "GET" && (p === "/" || p === "/termer.sh" || psPath || roleMatch)) {
      const role = roleMatch ? roleMatch[1] : "";
      const accept = request.headers.get("accept") || "";
      if (accept.includes("text/html") && !psPath) {
        return new Response(landingPage({ config, run: runCommand(origin, role), runWindows: runCommandWindows(origin, role), origin }), { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      // PowerShell's irm says so in its user agent, so `irm <host> | iex` gets the PowerShell client too
      const ps = psPath || /PowerShell/i.test(request.headers.get("user-agent") || "");
      // only the role id the path names (a fixed pattern) and our own origin go into the cache key
      const key = `${ps ? "ps" : "sh"}|${origin}|${role}`;
      if (!scripts.has(key)) {
        if (scripts.size > 64) scripts.clear();
        const byok = byokAllowed(env, settings);
        scripts.set(key, ps ? renderPowerShell(PS_TEMPLATE, config, origin, { role, settings, byok }) : renderScript(TEMPLATE, config, origin, { role, settings, byok }));
      }
      return text(scripts.get(key));
    }
    if (p.startsWith("/arena/")) return handleArena(request, env, ctx, url);
    if (p === "/admin" || p === "/admin/") {
      return new Response(DASHBOARD, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY",
        "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'" } });
    }
    if (p.startsWith("/api/")) return handleAdmin(request, env, ctx, url);
    if (p === "/health") return text("ok\n");
    return text(`Nothing here. To start: ${runCommand(origin)}  (Windows PowerShell: ${runCommandWindows(origin)})\n`, 404);
  },

  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    const settings = arenaSettings(config, env);
    await ensureSeeded(env, settings);
    ctx.waitUntil(runImprover(env, { trigger: "cron", settings }).catch((e) => console.log(JSON.stringify({ evt: "improver_failed", error: String(e?.stack || e).slice(0, 500) }))));
  },
};
