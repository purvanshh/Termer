// Bring your own key (BYOK): a candidate may give their own Anthropic API key when a session starts.
// It powers the `ask` assistant and the judge for that one session, and nothing else.
//
// Which AI a session gets, in order:
//   LLM_MODE=mock                → deterministic (the operator forced it)
//   the operator's own key set   → the operator's key (BYOK is ignored, so a cohort is judged alike)
//   the candidate gave a key     → their key, for their session only
//   otherwise                    → deterministic: canned assistant, heuristic judge, no spend
//
// The key is never written to D1, logs, events or the session record. The session's Durable Object keeps
// it sealed (AES-GCM, with a key derived from TERMER_SECRET) only until the session has been judged, then
// deletes it. Shadow scoring and the improver never use it: they run on the operator's settings.

const KEY_SHAPE = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;
export const looksLikeKey = (k) => KEY_SHAPE.test(String(k || ""));

export function byokAllowed(env, settings) {
  return settings?.byok !== false && env.LLM_MODE !== "mock" && !env.ANTHROPIC_API_KEY;
}

// The env a session's model calls run with, and where its AI comes from
export function aiEnv(env, key) {
  if (env.LLM_MODE === "mock") return { env, source: "deterministic" };
  if (env.ANTHROPIC_API_KEY) return { env, source: "operator" };
  if (key) return { env: { ...env, ANTHROPIC_API_KEY: key }, source: "byok" };
  return { env, source: "deterministic" };
}

// Is the key accepted by Anthropic? Listing models is free. "unreachable" keeps the key: the model calls
// themselves fall back to the deterministic judge if they fail, so a network blip costs nothing.
export async function checkKey(key, { fetch: f = fetch, baseURL = "https://api.anthropic.com" } = {}) {
  try {
    const r = await f(`${baseURL}/v1/models?limit=1`, {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      signal: AbortSignal.timeout(6000),
    });
    if (r.ok) return "ok";
    if (r.status === 401 || r.status === 403) return "rejected";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function sealingKey(secret) {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`termer-byok:${secret}`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(secret, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealingKey(secret), enc.encode(plain));
  return { iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

export async function unseal(secret, sealed) {
  if (!sealed?.iv || !sealed?.ct) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(sealed.iv) }, await sealingKey(secret), unb64(sealed.ct));
    return new TextDecoder().decode(pt);
  } catch {
    return null; // TERMER_SECRET rotated, or the record is damaged: the session continues deterministically
  }
}

// One line for the welcome text, so the candidate knows which AI they're working with
export function aiLine(source, note) {
  if (source === "byok") return "AI: your Anthropic key powers `ask` and the judge for this session (at most about $0.40: one judge call and a small `ask` budget; the key is deleted once you're scored).";
  if (source === "operator") return "AI: Claude powers `ask` and the judge.";
  const why = note === "rejected" ? "Anthropic rejected that key, so " : note === "shape" ? "That didn't look like an Anthropic key (sk-ant-...), so " : "";
  return `AI: ${why}this session runs deterministic: a scripted \`ask\` assistant and the heuristic judge. Bring an Anthropic key next time for Claude.`;
}
