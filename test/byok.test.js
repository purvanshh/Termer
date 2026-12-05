// Bring your own key (src/arena/byok.js): which AI a session gets, and that the key stays sealed and private.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import config from "../termer.config.js";
import { aiEnv, byokAllowed, checkKey, looksLikeKey, seal, unseal, aiLine } from "../src/arena/byok.js";
import { renderScript, renderPowerShell } from "../src/render.js";
import { ArenaSession } from "../src/arena/do.js";
import { TEMPLATES, instantiate } from "../src/arena/challenges.js";

const KEY = "sk-ant-api03-" + "x".repeat(40);
const SECRET = "test-secret-" + "y".repeat(20);

// The slice of the Durable Object storage API the session uses, in memory
function memoryStorage() {
  const m = new Map();
  return {
    m,
    async get(k) { return Array.isArray(k) ? new Map(k.filter((x) => m.has(x)).map((x) => [x, structuredClone(m.get(x))])) : structuredClone(m.get(k)); },
    async put(k, v) { if (typeof k === "string") m.set(k, structuredClone(v)); else for (const [a, b] of Object.entries(k)) m.set(a, structuredClone(b)); },
    async delete(k) { return m.delete(k); },
    async list({ prefix }) { return new Map([...m].filter(([k]) => k.startsWith(prefix))); },
    async setAlarm() {}, async deleteAlarm() {}, async deleteAll() { m.clear(); },
  };
}
const sessionDO = (env) => {
  const storage = memoryStorage();
  return { storage, s: new ArenaSession({ storage, waitUntil() {} }, env) };
};
const spec = instantiate(TEMPLATES[0].id, 7);
const info = (ai) => ({ sid: "11111111-2222-3333-4444-555555555555", mode: "practice", origin: "https://t", report_token: "r", ai, ai_note: "" });

test("precedence: forced mock, then the operator's key, then the candidate's, else deterministic", () => {
  assert.equal(aiEnv({ LLM_MODE: "mock", ANTHROPIC_API_KEY: "op" }, KEY).source, "deterministic");
  const op = aiEnv({ ANTHROPIC_API_KEY: "op" }, KEY);
  assert.equal(op.source, "operator");
  assert.equal(op.env.ANTHROPIC_API_KEY, "op", "a cohort is judged alike: the operator's key wins");
  const mine = aiEnv({}, KEY);
  assert.equal(mine.source, "byok");
  assert.equal(mine.env.ANTHROPIC_API_KEY, KEY);
  assert.equal(aiEnv({}, null).source, "deterministic");
  assert.equal(byokAllowed({}, { byok: true }), true);
  assert.equal(byokAllowed({ ANTHROPIC_API_KEY: "op" }, { byok: true }), false);
  assert.equal(byokAllowed({}, { byok: false }), false);
  assert.equal(byokAllowed({ LLM_MODE: "mock" }, {}), false);
});

test("key shape and the free check with Anthropic", async () => {
  assert.ok(looksLikeKey(KEY));
  for (const bad of ["", "sk-1234", "sk-ant-short", `${KEY} extra`, "sk-ant-$(rm -rf ~)aaaaaaaaaaaaaaaaaaaaaa"]) assert.ok(!looksLikeKey(bad), bad);
  const seen = [];
  const fake = (status) => async (url, init) => { seen.push({ url, key: init.headers["x-api-key"] }); return new Response("{}", { status }); };
  assert.equal(await checkKey(KEY, { fetch: fake(200) }), "ok");
  assert.equal(await checkKey(KEY, { fetch: fake(401) }), "rejected");
  assert.equal(await checkKey(KEY, { fetch: fake(529) }), "unreachable");
  assert.equal(await checkKey(KEY, { fetch: async () => { throw new Error("offline"); } }), "unreachable");
  assert.ok(seen.every((x) => x.url === "https://api.anthropic.com/v1/models?limit=1" && x.key === KEY), "only Anthropic's free models list sees it");
});

test("sealed at rest: round-trips with the secret, unreadable without it", async () => {
  const sealed = await seal(SECRET, KEY);
  assert.ok(!JSON.stringify(sealed).includes("sk-ant"));
  assert.equal(await unseal(SECRET, sealed), KEY);
  assert.equal(await unseal("another-secret-entirely", sealed), null);
  assert.equal(await unseal(SECRET, null), null);
});

test("the session keeps the key sealed, uses it for its own calls, and says which AI it has", async () => {
  const { storage, s } = sessionDO({ TERMER_SECRET: SECRET });
  const r = await (await s.init({ info: info("byok"), spec, byok: KEY })).json();
  assert.ok(r.welcome.includes("your Anthropic key powers"));
  const dump = JSON.stringify([...storage.m]);
  assert.ok(!dump.includes(KEY), "never stored in plain text");
  assert.ok(storage.m.has("byok"));
  assert.ok(!JSON.stringify(storage.m.get("info")).includes("sk-ant"), "not in the session record");
  const ai = await s.ai();
  assert.equal(ai.source, "byok");
  assert.equal(ai.isolated, true, "a bad key can't trip the shared circuit breaker");
  assert.equal(ai.env.ANTHROPIC_API_KEY, KEY);
});

test("no key, or no secret to seal it with: deterministic, and nothing kept", async () => {
  const a = sessionDO({ TERMER_SECRET: SECRET });
  const ra = await (await a.s.init({ info: info("deterministic"), spec })).json();
  assert.ok(ra.welcome.includes("runs deterministic"));
  assert.equal((await a.s.ai()).source, "deterministic");
  const b = sessionDO({});
  await b.s.init({ info: info("byok"), spec, byok: KEY });
  assert.ok(!b.storage.m.has("byok"));
  assert.equal(b.storage.m.get("info").ai, "deterministic");
  assert.match(aiLine("deterministic", "rejected"), /Anthropic rejected that key/);
});

test("clients ask for a key only when the Worker would use one, and bash never puts it on a command line", () => {
  const sh = readFileSync(new URL("../src/termer.sh", import.meta.url), "utf8");
  const ps = readFileSync(new URL("../src/termer.ps1", import.meta.url), "utf8");
  assert.match(renderScript(sh, config, "https://t", { byok: true }), /^BYOK=1$/m);
  assert.match(renderScript(sh, config, "https://t", { byok: false }), /^BYOK=0$/m);
  assert.ok(sh.includes('"api_key@-"') && !/api_key=\$APIKEY/.test(sh), "sent on stdin, not as a curl argument (ps would show it)");
  assert.ok(sh.includes("read -r -s"), "typed hidden");
  assert.ok(ps.includes("Read-Host -AsSecureString"), "typed hidden on Windows too");
  const data = (out) => JSON.parse(out.match(/= @'\n(.*)\n'@ \| ConvertFrom-Json/)[1]);
  assert.equal(data(renderPowerShell(ps, config, "https://t", { byok: true })).byok, true);
  assert.equal(data(renderPowerShell(ps, config, "https://t", { byok: false })).byok, false);
});
