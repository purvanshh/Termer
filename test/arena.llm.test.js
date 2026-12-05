// Drives the real Anthropic SDK path in llm.js against a fake server: request shape, structured
// output parsing, cost, refusals, error mapping and the circuit breaker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeLLM, breakerState } from "../src/arena/llm.js";

function fakeServer(respond) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    calls.push({ url: String(url), body, headers });
    const { status = 200, json } = respond(body, calls.length);
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json", "request-id": "req_test" } });
  };
  return { fetch, calls };
}
const message = (text, extra = {}) => ({
  id: "msg_1", type: "message", role: "assistant", model: extra.model || "claude-opus-5-5", stop_reason: extra.stop_reason || "end_turn", stop_sequence: null,
  content: [{ type: "text", text }], usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0 }, ...extra.more,
});

test("judge tier: beta endpoint with refusal fallbacks, effort and a JSON schema; parses structured output and prices it", async () => {
  const srv = fakeServer(() => ({ json: message('{"ok":true}') }));
  const llm = makeLLM({ ANTHROPIC_API_KEY: "sk-test" }, { fetch: srv.fetch, maxRetries: 0 });
  assert.equal(llm.mode, "live");
  const schema = { type: "object", additionalProperties: false, required: ["ok"], properties: { ok: { type: "boolean" } } };
  const r = await llm.call({ tier: "judge", system: [{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }], messages: [{ role: "user", content: "hi" }], schema, maxTokens: 16000 });
  const req = srv.calls[0];
  assert.match(req.url, /\/v1\/messages/);
  assert.equal(req.body.model, "claude-opus-5-5");
  assert.equal(req.body.fallbacks, "default");
  assert.match(req.headers["anthropic-beta"], /server-side-fallback-2026-07-01/);
  assert.deepEqual(req.body.output_config, { effort: "medium", format: { type: "json_schema", schema } });
  assert.equal(req.body.temperature, undefined, "no sampling params on current models");
  assert.equal(req.body.thinking, undefined, "Opus 5.5 thinking is always on; never sent");
  assert.deepEqual(r.json, { ok: true });
  // 1000 in × $4 + 500 out × $20 + 2000 cache reads × $0.40, per million
  assert.ok(Math.abs(r.cost_usd - (1000 * 4 + 500 * 20 + 2000 * 0.4) / 1e6) < 1e-9);
});

test("ask tier: Haiku on the plain endpoint, no fallbacks, low effort", async () => {
  const srv = fakeServer(() => ({ json: message("check ps", { model: "claude-haiku-5-5" }) }));
  const llm = makeLLM({ ANTHROPIC_API_KEY: "sk-test" }, { fetch: srv.fetch, maxRetries: 0 });
  const r = await llm.call({ tier: "ask", system: "s", messages: [{ role: "user", content: "q" }] });
  assert.equal(srv.calls[0].body.model, "claude-haiku-5-5");
  assert.equal(srv.calls[0].body.fallbacks, undefined);
  assert.equal(srv.calls[0].body.output_config.effort, "low");
  assert.equal(r.text, "check ps");
});

test("refusals and truncated structured output raise typed errors", async () => {
  const refuse = makeLLM({ ANTHROPIC_API_KEY: "sk-test" }, { fetch: fakeServer(() => ({ json: message("", { stop_reason: "refusal" }) })).fetch, maxRetries: 0 });
  await assert.rejects(refuse.call({ tier: "generate", system: "s", messages: [{ role: "user", content: "x" }] }), (e) => e.code === "refusal");
  const cut = makeLLM({ ANTHROPIC_API_KEY: "sk-test" }, { fetch: fakeServer(() => ({ json: message('{"ok":', { stop_reason: "max_tokens" }) })).fetch, maxRetries: 0 });
  await assert.rejects(cut.call({ tier: "generate", system: "s", messages: [{ role: "user", content: "x" }], schema: { type: "object" } }), (e) => e.code === "truncated");
});

test("rate limits map to rate_limited, and three failures open the tier's circuit", async () => {
  const srv = fakeServer(() => ({ status: 429, json: { type: "error", error: { type: "rate_limit_error", message: "slow down" } } }));
  const llm = makeLLM({ ANTHROPIC_API_KEY: "sk-test" }, { fetch: srv.fetch, maxRetries: 0 });
  for (let i = 0; i < 3; i++) await assert.rejects(llm.call({ tier: "improve", system: "s", messages: [{ role: "user", content: "x" }] }), (e) => e.code === "rate_limited");
  assert.equal(breakerState().improve.open, true);
  const before = srv.calls.length;
  await assert.rejects(llm.call({ tier: "improve", system: "s", messages: [{ role: "user", content: "x" }] }), (e) => e.code === "circuit_open");
  assert.equal(srv.calls.length, before, "an open circuit doesn't call the API");
});
