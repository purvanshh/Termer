// Every LLM call goes through here: model routing, cost accounting, a circuit breaker and
// refusal handling live in one place.
//
// Tiers (PRD §8.5): `ask` is cheap and frequent, `generate` is mid, `judge` and `improve`
// need the strongest model. Override any tier with MODEL_ASK / MODEL_GENERATE / MODEL_JUDGE /
// MODEL_IMPROVE. Without ANTHROPIC_API_KEY (or with LLM_MODE=mock) Termer runs in mock mode:
// every agent has a deterministic fallback, so the whole product works offline and in tests.

import Anthropic from "@anthropic-ai/sdk";

export const TIERS = {
  ask: "claude-haiku-5-5",
  generate: "claude-sonnet-5-5",
  judge: "claude-opus-5-5",
  improve: "claude-opus-5-5",
};
const EFFORT = { ask: "low", generate: "medium", judge: "medium", improve: "high" };

// USD per million tokens: [input, output]. Cache reads are billed at a tenth of input.
export const PRICES = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-5": [2, 10],
  "claude-opus-5-5": [4, 20],
  "claude-opus-4-8": [5, 25],
  "claude-sonnet-5": [2, 10],
};
// Models without server-side refusal fallbacks.
const NO_FALLBACK = new Set(["claude-haiku-5-5"]);

export class LLMError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

// Circuit breaker, per isolate and tier: 3 failures within 60s opens it for 30s. A session on the
// candidate's own key (opts.isolated) gets breakers of its own, so a bad key can't switch the AI off for
// everyone else.
const breakers = new Map();
function breaker(tier, own) {
  const map = own || breakers;
  if (!map.has(tier)) map.set(tier, { fails: [], openUntil: 0 });
  return map.get(tier);
}
export function breakerState() {
  return Object.fromEntries([...breakers].map(([t, b]) => [t, { open: Date.now() < b.openUntil, recent_failures: b.fails.length }]));
}
function recordFailure(tier, own) {
  const b = breaker(tier, own);
  const now = Date.now();
  b.fails = b.fails.filter((t) => now - t < 60_000);
  b.fails.push(now);
  if (b.fails.length >= 3) { b.openUntil = now + 30_000; b.fails = []; }
}

export function costOf(model, usage = {}) {
  const [pin, pout] = PRICES[model] || PRICES["claude-opus-5-5"];
  const input = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) * 1.25 + (usage.cache_read_input_tokens || 0) * 0.1;
  return (input * pin + (usage.output_tokens || 0) * pout) / 1e6;
}

// opts.fetch lets tests drive the real SDK path against a fake server.
export function makeLLM(env = {}, opts = {}) {
  const key = env.ANTHROPIC_API_KEY;
  const mode = env.LLM_MODE === "mock" || !key ? "mock" : "live";
  const client = mode === "live" ? new Anthropic({ apiKey: key, maxRetries: opts.maxRetries ?? 2, timeout: 120_000,
    ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}), ...(opts.fetch ? { fetch: opts.fetch } : {}) }) : null;
  const model = (tier) => env[`MODEL_${tier.toUpperCase()}`] || TIERS[tier];
  const own = opts.isolated ? new Map() : null;

  // call({ tier, system, messages, schema, maxTokens, mock }) → { text, json, model, usage, cost_usd, tokens }
  //   system: string or content blocks (put stable text first so it caches)
  //   schema: JSON schema → structured output, parsed into `json`
  //   mock:   () => { text?, json? } used in mock mode
  async function call({ tier, system, messages, schema, maxTokens = 8000, mock }) {
    const m = model(tier);
    if (mode === "mock") {
      const r = (await mock?.()) || { text: "" };
      return { text: r.text ?? JSON.stringify(r.json ?? {}), json: r.json ?? null, model: "mock", usage: {}, cost_usd: 0, tokens: 0, mock: true };
    }
    const b = breaker(tier, own);
    if (Date.now() < b.openUntil) throw new LLMError("circuit_open", `${tier} circuit open`);

    const params = {
      model: m,
      max_tokens: maxTokens,
      system,
      messages,
      output_config: { effort: EFFORT[tier] || "medium", ...(schema ? { format: { type: "json_schema", schema } } : {}) },
    };
    let res;
    const t0 = Date.now();
    try {
      res = NO_FALLBACK.has(m)
        ? await client.messages.create(params)
        : await client.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
    } catch (e) {
      recordFailure(tier, own);
      if (e instanceof Anthropic.RateLimitError) throw new LLMError("rate_limited", e.message);
      if (e instanceof Anthropic.AuthenticationError) throw new LLMError("auth", e.message);
      if (e instanceof Anthropic.BadRequestError) throw new LLMError("bad_request", e.message);
      if (e instanceof Anthropic.APIError) throw new LLMError(`api_${e.status ?? "error"}`, e.message);
      throw new LLMError("network", String(e?.message || e));
    }
    b.fails = [];
    const used = res.model || m;
    const cost = costOf(PRICES[used] ? used : m, res.usage);
    const tokensUsed = (res.usage?.input_tokens || 0) + (res.usage?.output_tokens || 0) + (res.usage?.cache_read_input_tokens || 0);
    console.log(JSON.stringify({ evt: "llm_call", tier, model: used, ms: Date.now() - t0, tokens: tokensUsed, cost_usd: Number(cost.toFixed(5)), stop: res.stop_reason }));

    if (res.stop_reason === "refusal") throw new LLMError("refusal", res.stop_details?.explanation || "the model declined");
    const text = res.content.filter((c) => c.type === "text").map((c) => c.text).join("");
    let json = null;
    if (schema) {
      if (res.stop_reason === "max_tokens") throw new LLMError("truncated", "structured output was cut off");
      try { json = JSON.parse(text); } catch { throw new LLMError("bad_json", "structured output didn't parse"); }
    }
    return { text, json, model: used, usage: res.usage, cost_usd: cost, tokens: tokensUsed };
  }

  return { mode, model, call };
}
