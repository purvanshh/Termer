import { test } from "node:test";
import assert from "node:assert/strict";
import { instantiate } from "../src/arena/challenges.js";
import { readConfig, writeConfig, startService, stopService, http, parseAddr, normPath, listDir, prepareWorld } from "../src/arena/world.js";
import { evaluate } from "../src/arena/verify.js";
import { clone } from "../src/arena/util.js";

const world = () => clone(instantiate("net-edge-502", 7).world);
const app = (w) => Object.keys(w.services).find((s) => w.services[s].kind === "app");

test("paths normalise", () => {
  assert.equal(normPath("etc//nginx/../nginx/./nginx.conf"), "/etc/nginx/nginx.conf");
  assert.equal(normPath("/"), "/");
});

test("addresses parse, and invalid ones are rejected", () => {
  assert.deepEqual(parseAddr("127.0.0.1:8080"), { host: "127.0.0.1", port: 8080 });
  assert.deepEqual(parseAddr("8080"), { host: "127.0.0.1", port: 8080 });
  assert.deepEqual(parseAddr('"0.0.0.0:80"'), { host: "0.0.0.0", port: 80 });
  assert.equal(parseAddr("80800"), null);
  assert.equal(parseAddr("host:abc"), null);
});

test("config keys are views over file lines; set rewrites the line and keeps indentation", () => {
  const w = world();
  assert.match(readConfig(w, "nginx.upstream"), /^127\.0\.0\.1:\d+$/);
  assert.equal(writeConfig(w, "nginx.upstream", "127.0.0.1:9999"), null);
  assert.equal(readConfig(w, "nginx.upstream"), "127.0.0.1:9999");
  assert.match(w.files["/etc/nginx/nginx.conf"], /\n      proxy_pass http:\/\/127\.0\.0\.1:9999;\n/);
});

test("services read config only when they start", () => {
  const w = world();
  const a = app(w);
  const port = parseAddr(readConfig(w, `${a}.listen`)).port;
  assert.equal(http(w, "http://shop.internal/").status, 502);
  startService(w, a);
  writeConfig(w, "nginx.upstream", `127.0.0.1:${port}`);
  assert.equal(http(w, "http://shop.internal/").status, 502, "nginx still has the old upstream loaded");
  startService(w, "nginx");
  assert.equal(http(w, "http://shop.internal/").status, 200);
});

test("connection errors, unknown hosts, https and db endpoints behave like curl", () => {
  const w = world();
  assert.match(http(w, "http://localhost:4444/").error, /Connection refused/);
  assert.match(http(w, "http://nope.example/").error, /Could not resolve host/);
  assert.match(http(w, "https://shop.internal/").error, /TLS/);
  assert.match(http(w, "http://127.0.0.1:5432/").error, /Empty reply/);
});

test("port conflicts fail with address already in use", () => {
  const w = clone(instantiate("proc-port-squatter", 3).world);
  const a = Object.keys(w.services).find((s) => !s.startsWith("legacy") && w.services[s].kind === "app");
  const r = startService(w, a);
  assert.equal(r.ok, false);
  assert.match(r.output, /address already in use/);
  const legacy = Object.keys(w.services).find((s) => s.startsWith("legacy"));
  stopService(w, legacy);
  assert.equal(startService(w, a).ok, true);
});

test("start checks: tabs in YAML name the line", () => {
  const spec = instantiate("cfg-tab-yaml", 5);
  const w = clone(spec.world);
  const a = Object.keys(w.services).find((s) => w.services[s].kind === "app");
  const r = startService(w, a);
  assert.match(r.output, /yaml: line 3: found character that cannot start any token/);
});

test("ls hides dotfiles unless -a", () => {
  const w = prepareWorld({ files: { "/a/.hidden": "x", "/a/b.txt": "y", "/a/c/d": "z" }, bindings: {}, services: {} });
  assert.equal(listDir(w, "/a").output, "b.txt  c/");
  assert.equal(listDir(w, "/a", { all: true }).output, ".  ..  .hidden  b.txt  c/");
  assert.match(listDir(w, "/nope").output, /No such file/);
});

test("the verifier probes a copy: checking never changes the world", () => {
  const spec = instantiate("net-edge-502", 7);
  const w = clone(spec.world);
  const before = JSON.stringify(w);
  evaluate(spec.expected_state, w);
  assert.equal(JSON.stringify(w), before);
});
