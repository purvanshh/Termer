// The simulated machine. It is fiction, but it is consistent and deterministic:
// same state + same command → same output, every time. No containers, no Linux.
//
// A world is plain JSON:
//   files     { "/etc/nginx/nginx.conf": "..." }       the only source of truth for config
//   bindings  { "nginx.upstream": { file, template } }  config keys are views over file lines
//   services  { name: Service }                        simulated processes
//   hosts     { "shop.internal": "127.0.0.1" }         optional name resolution
//   clock     logical time, bumped on every state change (used in log lines)
//
// Service:
//   kind      "proxy" | "app" | "db" | "worker" | "cache"
//   listen    a config key (e.g. "app.listen") or a literal "host:port"
//   upstream  proxies only: config key holding the upstream address
//   checks    start-time conditions, each { type, ..., error }
//   reach     addresses the service needs at runtime: [{ key, error, at?: "start" | "runtime" }]
//   routes    { "/health": { status, body } }  and/or  response: { status, body }
//   running, logs[], loaded{}  (loaded = the config snapshot taken at the last start)

export const MAX_FILES = 64;
export const MAX_FILE_BYTES = 8000;

// ── paths ──
export function normPath(p) {
  const parts = [];
  for (const seg of String(p || "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return "/" + parts.join("/");
}

function isDir(world, p) {
  const prefix = p === "/" ? "/" : p + "/";
  return Object.keys(world.files).some((f) => f.startsWith(prefix));
}

// ── config views ──
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function bindingRegex(template) {
  const [before, after] = template.split("{value}");
  return new RegExp(`^(\\s*)${escapeRe(before)}(.*?)${escapeRe(after ?? "")}\\s*$`);
}

export function readConfig(world, key) {
  const b = world.bindings?.[key];
  if (!b) return undefined;
  const content = world.files[b.file];
  if (content === undefined) return undefined;
  const re = bindingRegex(b.template);
  for (const line of content.split("\n")) {
    const m = line.match(re);
    if (m) return m[2].trim();
  }
  return undefined;
}

export function writeConfig(world, key, value) {
  const b = world.bindings[key];
  const content = world.files[b.file];
  if (content === undefined) return `${b.file} doesn't exist, so ${key} can't be set. Create it with write.`;
  const re = bindingRegex(b.template);
  const lines = content.split("\n");
  const i = lines.findIndex((l) => re.test(l));
  if (i < 0) return `no line for ${key} in ${b.file}. Edit the file with write.`;
  const indent = lines[i].match(re)[1];
  lines[i] = indent + b.template.replace("{value}", value);
  world.files[b.file] = lines.join("\n");
  return null;
}

export function configKeys(world) {
  return Object.keys(world.bindings || {});
}

// ── addresses ──
const unquote = (s) => String(s ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const normHost = (h) => (LOCAL.has(h) ? "127.0.0.1" : h || "127.0.0.1");

export function parseAddr(v) {
  let s = unquote(v).replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
  if (!s) return null;
  let host = "127.0.0.1";
  let port;
  if (/^\d+$/.test(s)) port = Number(s);
  else {
    const i = s.lastIndexOf(":");
    if (i < 0) return null;
    host = s.slice(0, i) || "0.0.0.0";
    if (!/^\d+$/.test(s.slice(i + 1))) return null;
    port = Number(s.slice(i + 1));
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (!/^[a-zA-Z0-9.\-[\]:]+$/.test(host)) return null;
  return { host, port };
}

const fmtAddr = (a) => `${a.host}:${a.port}`;

function addrMatches(listen, target, world) {
  if (!listen || !target || listen.port !== target.port) return false;
  if (listen.host === "0.0.0.0" || listen.host === "*") return true;
  const resolve = (h) => normHost(world.hosts?.[h] || h);
  return resolve(listen.host) === resolve(target.host);
}

function overlaps(a, b) {
  if (!a || !b || a.port !== b.port) return false;
  if (a.host === "0.0.0.0" || b.host === "0.0.0.0") return true;
  return normHost(a.host) === normHost(b.host);
}

// The value a service sees for a key: its start-time snapshot while running.
function seen(world, svc, key) {
  if (svc.running && svc.loaded && key in svc.loaded) return svc.loaded[key];
  return readConfig(world, key);
}

function listenAddr(world, svc) {
  const v = world.bindings?.[svc.listen] ? seen(world, svc, svc.listen) : svc.listen;
  return parseAddr(v);
}

function findListener(world, target, except) {
  for (const [name, svc] of Object.entries(world.services)) {
    if (!svc.running || name === except) continue;
    if (addrMatches(listenAddr(world, svc), target, world)) return [name, svc];
  }
  return null;
}

// ── service lifecycle ──
function log(world, svc, line) {
  svc.logs = svc.logs || [];
  svc.logs.push(`[t+${String(world.clock).padStart(3, "0")}] ${line}`);
  if (svc.logs.length > 200) svc.logs.splice(0, svc.logs.length - 200);
}

function lineOf(content, text) {
  const i = String(content ?? "").split("\n").findIndex((l) => l.includes(text));
  return i < 0 ? "?" : String(i + 1);
}

function fill(msg, vars) {
  return String(msg || "").replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}

// Returns an error string if the check fails, otherwise null.
function runCheck(world, c) {
  const content = c.path !== undefined ? world.files[c.path] : undefined;
  const value = c.key !== undefined ? readConfig(world, c.key) : undefined;
  const vars = { path: c.path, key: c.key, value: value ?? "", text: c.text };
  switch (c.type) {
    case "file_exists":
      return content === undefined ? fill(c.error || "open {path}: no such file or directory", vars) : null;
    case "file_contains":
      if (content === undefined) return fill(`open {path}: no such file or directory`, vars);
      return content.includes(c.text) ? null : fill(c.error || "{path}: missing {text}", vars);
    case "file_not_contains":
      if (content === undefined) return fill(`open {path}: no such file or directory`, vars);
      return content.includes(c.text) ? fill(c.error || "{path}: unexpected {text}", { ...vars, line: lineOf(content, c.text) }) : null;
    case "config_present":
      return value === undefined || value === "" ? fill(c.error || "missing required setting {key}", vars) : null;
    case "config_matches": {
      if (value === undefined) return fill(c.error || "missing required setting {key}", vars);
      let re;
      try { re = new RegExp(c.pattern); } catch { return null; }
      return re.test(unquote(value)) ? null : fill(c.error || "invalid value for {key}: {value}", vars);
    }
    default:
      return null;
  }
}

function reachError(world, svc, r, name) {
  const v = seen(world, svc, r.key);
  const addr = parseAddr(v);
  const vars = { key: r.key, value: v ?? "", addr: addr ? fmtAddr(addr) : String(v ?? "") };
  if (!addr) return fill(r.error || "invalid address for {key}: {value}", vars);
  if (!findListener(world, addr, name)) return fill(r.error || "dial tcp {addr}: connect: connection refused", vars);
  return null;
}

export function startService(world, name) {
  const svc = world.services[name];
  if (!svc) return { ok: false, output: `run: no such service: ${name}. Try ps.` };
  world.clock++;
  const wasRunning = svc.running;
  if (wasRunning) log(world, svc, "received SIGTERM, shutting down");
  svc.running = false;

  const fail = (err) => {
    log(world, svc, `error: ${err}`);
    log(world, svc, "exited with status 1");
    return { ok: false, output: `${name} failed to start: ${err}\n(see: logs ${name})` };
  };

  for (const c of svc.checks || []) {
    const err = runCheck(world, c);
    if (err) return fail(err);
  }
  const addr = listenAddr(world, { ...svc, running: false });
  if (!addr) {
    const raw = world.bindings?.[svc.listen] ? readConfig(world, svc.listen) : svc.listen;
    return fail(`invalid listen address "${raw ?? ""}"${world.bindings?.[svc.listen] ? ` (${svc.listen})` : ""}`);
  }
  for (const [other, o] of Object.entries(world.services)) {
    if (other === name || !o.running) continue;
    if (overlaps(listenAddr(world, o), addr)) return fail(`listen tcp ${fmtAddr(addr)}: bind: address already in use`);
  }
  for (const r of svc.reach || []) {
    if (r.at !== "start") continue;
    const err = reachError(world, { ...svc, running: false }, r, name);
    if (err) return fail(err);
  }
  const loaded = {};
  for (const k of [svc.listen, svc.upstream, ...(svc.reach || []).map((r) => r.key)]) {
    if (k && world.bindings?.[k]) loaded[k] = readConfig(world, k);
  }
  svc.loaded = loaded;
  svc.running = true;
  log(world, svc, `listening on ${fmtAddr(addr)}`);
  if (svc.upstream) log(world, svc, `upstream ${loaded[svc.upstream] ?? "(unset)"}`);
  return { ok: true, output: `${name} ${wasRunning ? "restarted" : "started"} on ${fmtAddr(addr)}` };
}

export function stopService(world, name) {
  const svc = world.services[name];
  if (!svc) return { ok: false, output: `stop: no such service: ${name}. Try ps.` };
  if (!svc.running) return { ok: true, output: `${name} is not running`, unchanged: true };
  world.clock++;
  svc.running = false;
  log(world, svc, "received SIGTERM, shutting down");
  return { ok: true, output: `${name} stopped` };
}

// ── HTTP ──
export function parseUrl(raw) {
  let s = String(raw || "").trim();
  if (!s) return null;
  if (!/^[a-z]+:\/\//i.test(s)) s = "http://" + s;
  const m = s.match(/^(https?):\/\/([^/:?#]+)(?::(\d+))?([^?#]*)?/i);
  if (!m) return null;
  const port = m[3] ? Number(m[3]) : m[1].toLowerCase() === "https" ? 443 : 80;
  return { scheme: m[1].toLowerCase(), host: m[2], port, path: m[4] || "/" };
}

// Takes the config snapshot for services that are already running when the world boots.
export function prepareWorld(world) {
  world.clock = world.clock || 0;
  world.hosts = world.hosts || {};
  for (const svc of Object.values(world.services)) {
    svc.logs = svc.logs || [];
    svc.running = !!svc.running;
    if (svc.running && !svc.loaded) {
      svc.loaded = {};
      for (const k of [svc.listen, svc.upstream, ...(svc.reach || []).map((r) => r.key)]) {
        if (k && world.bindings?.[k]) svc.loaded[k] = readConfig(world, k);
      }
    }
  }
  return world;
}

function respond(world, name, svc, path, depth) {
  if (svc.http === false || svc.kind === "db") return { status: 0, error: "curl: (52) Empty reply from server" };
  if (svc.kind === "proxy" && svc.upstream) {
    const upRaw = seen(world, svc, svc.upstream);
    const up = parseAddr(upRaw);
    const hit = up && depth < 4 ? findListener(world, up, name) : null;
    if (!hit || hit[1].http === false || hit[1].kind === "db") {
      log(world, svc, `connect() failed (111: Connection refused) while connecting to upstream ${upRaw ?? "(unset)"}`);
      return { status: 502, body: "<html><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></html>", server: "nginx" };
    }
    const r = respond(world, hit[0], hit[1], path, depth + 1);
    return { ...r, server: r.server || "nginx" };
  }
  for (const r of svc.reach || []) {
    if (r.at === "start") continue;
    const err = reachError(world, svc, r, name);
    if (err) {
      log(world, svc, `GET ${path} 503 (${err})`);
      return { status: 503, body: JSON.stringify({ error: err }) };
    }
  }
  const route = svc.routes?.[path] || svc.response;
  if (!route) return { status: 404, body: "not found" };
  return { status: route.status ?? 200, body: route.body ?? "" };
}

const REASONS = { 200: "OK", 201: "Created", 204: "No Content", 301: "Moved Permanently", 302: "Found", 400: "Bad Request",
  401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 500: "Internal Server Error", 502: "Bad Gateway",
  503: "Service Unavailable", 504: "Gateway Timeout" };

// Returns { status, body, server } or { error } (connection refused). status 0 means no response.
export function http(world, rawUrl) {
  const u = parseUrl(rawUrl);
  if (!u) return { status: 0, error: `curl: (3) URL rejected: Malformed input to a URL function` };
  if (u.scheme === "https") return { status: 0, error: `curl: (35) TLS is not set up in this environment. Use http://` };
  const target = { host: u.host, port: u.port };
  if (!LOCAL.has(u.host) && !world.hosts?.[u.host] && !/^\d+\.\d+\.\d+\.\d+$/.test(u.host)) {
    return { status: 0, error: `curl: (6) Could not resolve host: ${u.host}` };
  }
  const hit = findListener(world, target);
  if (!hit) return { status: 0, error: `curl: (7) Failed to connect to ${u.host} port ${u.port}: Connection refused` };
  return respond(world, hit[0], hit[1], u.path, 0);
}

export function statusLine(status) {
  return `HTTP/1.1 ${status} ${REASONS[status] || ""}`.trim();
}

// ── listing helpers used by commands ──
export function listDir(world, path, { all = false, long = false } = {}) {
  const p = normPath(path);
  if (world.files[p] !== undefined) return { ok: true, output: long ? lsLine(p.split("/").pop(), world.files[p]) : p };
  if (p !== "/" && !isDir(world, p)) return { ok: false, output: `ls: cannot access '${path}': No such file or directory` };
  const prefix = p === "/" ? "/" : p + "/";
  const names = new Map();
  for (const f of Object.keys(world.files)) {
    if (!f.startsWith(prefix)) continue;
    const rest = f.slice(prefix.length);
    const [head, ...tail] = rest.split("/");
    names.set(head, tail.length ? "dir" : f);
  }
  const entries = [...names.entries()].filter(([n]) => all || !n.startsWith(".")).sort(([a], [b]) => a.localeCompare(b));
  if (long) {
    const rows = entries.map(([n, kind]) => (kind === "dir" ? `drwxr-xr-x  -     ${n}/` : lsLine(n, world.files[kind])));
    return { ok: true, output: (all ? ["drwxr-xr-x  -     ./", "drwxr-xr-x  -     ../"] : []).concat(rows).join("\n") };
  }
  const shown = entries.map(([n, kind]) => (kind === "dir" ? n + "/" : n));
  return { ok: true, output: (all ? [".", "..", ...shown] : shown).join("  ") };
}

function lsLine(name, content) {
  return `-rw-r--r--  ${String(content.length).padEnd(5)} ${name}`;
}

export function walk(world, path) {
  const p = normPath(path);
  if (world.files[p] !== undefined) return [p];
  const prefix = p === "/" ? "/" : p + "/";
  return Object.keys(world.files).filter((f) => f.startsWith(prefix)).sort();
}

export function isDirectory(world, path) {
  const p = normPath(path);
  return world.files[p] === undefined && (p === "/" || isDir(world, p));
}

export function psTable(world) {
  const rows = [["NAME", "STATUS", "LISTEN"]];
  for (const [name, svc] of Object.entries(world.services)) {
    const a = svc.running ? listenAddr(world, svc) : null;
    rows.push([name, svc.running ? "running" : "stopped", a ? fmtAddr(a) : "-"]);
  }
  const w0 = Math.max(...rows.map((r) => r[0].length)) + 2;
  return rows.map((r) => r[0].padEnd(w0) + r[1].padEnd(10) + r[2]).join("\n");
}

// A canonical, comparable snapshot of what matters for verification and determinism.
export function worldFingerprint(world) {
  const services = {};
  for (const [n, s] of Object.entries(world.services)) services[n] = { running: !!s.running, loaded: s.loaded || {} };
  return { files: world.files, services };
}
