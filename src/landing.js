// The page browsers see. The product itself is the terminal; this page just gets people there.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function landingPage({ config, run, runWindows }) {
  const title = `${config.company.name} · ${config.role.title}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(config.company.name)} · terminal challenge</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 32 32%22%3E%3Crect width=%2232%22 height=%2232%22 rx=%227%22 fill=%22%23101513%22/%3E%3Ctext x=%225%22 y=%2222%22 font-family=%22monospace%22 font-size=%2216%22 fill=%22%233fd0a4%22%3E%3E_%3C/text%3E%3C/svg%3E">
<meta name="description" content="A terminal-native engineering challenge. Open a terminal and run: ${esc(run)}">
<style>
:root { --bg:#f6f5f1; --fg:#1d1f1e; --dim:#6b6f6c; --line:#dcdad3; --card:#ffffff; --accent:#0f8a6a; --term:#111614; --termfg:#d8e4dd; --termdim:#7d8a83; }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1110; --fg:#e4ebe7; --dim:#8c9792; --line:#24302b; --card:#131918; --accent:#3fd0a4; --term:#080b0a; --termfg:#d8e4dd; --termdim:#6f7c75; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--fg); font: 16px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 860px; margin: 0 auto; padding: 56px 16px 40px; }
.brand { font: 600 13px/1 ui-monospace, "SF Mono", Menlo, monospace; letter-spacing:.08em; text-transform:uppercase; color:var(--accent); }
h1 { font-size: clamp(30px, 6vw, 46px); line-height:1.08; margin: 14px 0 12px; letter-spacing:-.02em; }
.lede { color: var(--dim); font-size: 18px; max-width: 620px; margin:0 0 32px; }
.term { background:var(--term); color:var(--termfg); border-radius:12px; padding:18px 20px; font: 15px/1.6 ui-monospace, "SF Mono", Menlo, Consolas, monospace; box-shadow: 0 1px 0 var(--line), 0 18px 40px -24px rgba(0,0,0,.45); overflow-x:auto; }
.term .p { color: var(--termdim); user-select:none; }
.row { display:flex; gap:12px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
.row + .row { margin-top: 10px; }
.cmd { white-space: nowrap; }
button { font: 600 13px ui-monospace, Menlo, monospace; background: transparent; color: var(--termfg); border:1px solid #33413b; border-radius:8px; padding:7px 12px; cursor:pointer; }
button:hover { border-color: var(--accent); color: var(--accent); }
.demo { margin-top: 14px; color: var(--termdim); font-size: 13.5px; white-space: pre; }
.demo b { color: var(--termfg); font-weight: 500; }
.demo .ok { color: #59d39b; }
.grid { display:grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin: 36px 0 10px; }
@media (max-width: 620px) { .grid { grid-template-columns: 1fr; } }
.card { background: var(--card); border:1px solid var(--line); border-radius: 12px; padding: 18px; }
.card h3 { margin: 0 0 6px; font-size: 15px; }
.card p { margin: 0; color: var(--dim); font-size: 14.5px; }
.note { color: var(--dim); font-size: 14px; margin-top: 26px; }
code { font-family: ui-monospace, Menlo, monospace; font-size: .92em; }
footer { margin-top: 48px; padding-top: 18px; border-top:1px solid var(--line); color: var(--dim); font-size: 13px; display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; }
footer a { color: inherit; }
</style>
</head>
<body>
<main>
  <div class="brand">Termer by purvansh</div>
  <h1>${esc(title)}</h1>
  <p class="lede">A broken system, a terminal and up to 45 minutes. No CV, no take-home. We look at how you work: how you inspect, verify, delegate and recover.</p>

  <div class="term">
    <div class="row"><span class="cmd"><span class="p">$ </span><span class="c">${esc(run)}</span></span><button class="copy" type="button">copy</button></div>
    ${runWindows ? `<div class="row row--win"><span class="cmd"><span class="p">PS&gt; </span><span class="c">${esc(runWindows)}</span></span><button class="copy" type="button">copy</button></div>` : ""}
    <div class="demo"><span class="p">termer ~ $</span> <b>challenge</b>
<span class="p">arena $</span> <b>curl -i http://shop.internal/</b>
HTTP/1.1 502 Bad Gateway
<span class="p">arena $</span> <b>logs nginx</b>
connect() failed (111: Connection refused) while connecting to upstream
<span class="p">arena $</span> <b>submit</b>
<span class="ok">PASS ✓  The system is healthy.</span></div>
  </div>
  <p class="note">macOS and Linux: the first line, in any terminal. Windows: the second, in PowerShell. Want to read the script first? Run it without <code>| bash</code> (or <code>| iex</code>). It installs nothing and reads none of your files.</p>

  <div class="grid">
    <div class="card"><h3>Simulated, but real debugging</h3><p>A deterministic model of services and config files. Same state in, same output out, every time.</p></div>
    <div class="card"><h3>A verifier, then a judge</h3><p><code>submit</code> decides whether you fixed it. Six process dimensions decide how well, each with cited evidence.</p></div>
    <div class="card"><h3>Use the AI, or don't</h3><p><code>ask</code> is a built-in assistant. You're judged on your prompts and on whether you checked its answers.</p></div>
    <div class="card"><h3>Humans decide</h3><p>Every hiring session is reviewed by a person. Time is recorded but never scored.</p></div>
  </div>

  <footer><span>Termer by purvansh</span><span>Recruiters: <a href="/admin">dashboard</a></span></footer>
</main>
<script>
for (const b of document.querySelectorAll(".copy")) b.addEventListener("click", async (e) => {
  try { await navigator.clipboard.writeText(b.closest(".row").querySelector(".c").textContent); b.textContent = "copied"; setTimeout(() => (b.textContent = "copy"), 1500); }
  catch { b.textContent = "select + copy"; }
});
</script>
</body>
</html>`;
}
