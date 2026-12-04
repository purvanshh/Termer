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
