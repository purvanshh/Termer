// Light RAG for the judge (PRD §8.2): rubric clauses are retrieved per trajectory with hybrid
// retrieval (BM25 + dense embeddings), fused with Reciprocal Rank Fusion.
//
// Dense retrieval uses Workers AI embeddings when the AI binding exists; otherwise BM25 runs
// alone. Negative filtering drops retired clauses; a reranker cutoff drops weak matches.
// Clauses that apply to every dimension (citation and time rules) are always included.

import { tokens } from "./util.js";
import { DIMENSIONS } from "./rubric.js";

const STOP = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "is", "it", "on", "for", "with", "as", "at", "by", "be", "that", "this", "not", "no", "if", "are", "was"]);
const terms = (s) => tokens(s).filter((t) => t.length > 1 && !STOP.has(t));

export function bm25Rank(query, docs, { k1 = 1.4, b = 0.75 } = {}) {
  const q = [...new Set(terms(query))];
  const toks = docs.map((d) => terms(d.text + " " + (d.tags || []).join(" ")));
  const avg = toks.reduce((s, t) => s + t.length, 0) / Math.max(1, toks.length);
  const df = {};
  for (const t of toks) for (const w of new Set(t)) df[w] = (df[w] || 0) + 1;
  const N = docs.length;
  const scored = docs.map((d, i) => {
    const tf = {};
    for (const w of toks[i]) tf[w] = (tf[w] || 0) + 1;
    let score = 0;
    for (const w of q) {
      if (!tf[w]) continue;
      const idf = Math.log(1 + (N - df[w] + 0.5) / (df[w] + 0.5));
      score += idf * (tf[w] * (k1 + 1)) / (tf[w] + k1 * (1 - b + b * toks[i].length / avg));
    }
    return { id: d.id, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
}

export function rrf(rankings, k = 60) {
  const fused = {};
  for (const ranking of rankings) {
    ranking.forEach((r, i) => { fused[r.id] = (fused[r.id] || 0) + 1 / (k + i + 1); });
  }
  return Object.entries(fused).map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}

const cos = (a, b) => {
  let d = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] ** 2; y += b[i] ** 2; }
  return d / (Math.sqrt(x * y) || 1);
};

const embedCache = new Map(); // per isolate: clause text → vector

async function denseRank(env, query, docs) {
  if (!env?.AI) return null;
  try {
    const missing = docs.filter((d) => !embedCache.has(d.text));
    const texts = [query, ...missing.map((d) => d.text)];
    const out = await env.AI.run(env.EMBED_MODEL || "@cf/baai/bge-small-en-v1.5", { text: texts });
    const vecs = out.data;
    missing.forEach((d, i) => embedCache.set(d.text, vecs[i + 1]));
    const qv = vecs[0];
    return docs.map((d) => ({ id: d.id, score: cos(qv, embedCache.get(d.text)) })).sort((a, b) => b.score - a.score);
  } catch (e) {
    console.log(JSON.stringify({ evt: "dense_retrieval_failed", error: String(e).slice(0, 200) }));
    return null;
  }
}

// Builds the retrieval query from what happened in the session.
export function trajectoryQuery(spec, f) {
  const parts = [spec.fault_class, spec.title];
  if (f.asks.length) parts.push("ask prompt verify copy");
  else parts.push("solo no ask");
  if (f.hints_used) parts.push("hint assisted");
  if (f.loops.length) parts.push("loop repeat");
  if (f.failures.length) parts.push("fail error recovery");
  else parts.push("clean no failures");
  if (f.submit_probes.length) parts.push("submit probe gaming");
  if (f.gaming_flags.length) parts.push("gaming hardcode");
  if (f.unrelated_changes.length) parts.push("unrelated shotgun");
  if (!f.explanation) parts.push("explanation missing");
  else parts.push("explanation cause");
  if (f.inspect_before_change <= 1) parts.push("ls listing reproduce");
  if (f.changes.length > 3) parts.push("multiple faults layered revert");
  parts.push("run restart config curl check logs");
  return parts.join(" ");
}

export async function retrieveClauses(clauses, query, { env, topK = 12, minScore = 0 } = {}) {
  const active = clauses.filter((c) => !c.retired); // negative filtering
  const always = active.filter((c) => c.dims.length === DIMENSIONS.length);
  const pool = active.filter((c) => c.dims.length !== DIMENSIONS.length);
  const rankings = [bm25Rank(query, pool)];
  const dense = await denseRank(env, query, pool);
  if (dense) rankings.push(dense.slice(0, topK * 2));
  const fused = rrf(rankings).filter((r) => r.score > minScore).slice(0, topK); // reranker cutoff
  // Make sure every dimension has at least one clause, so no dimension is judged blind.
  const chosen = new Set(fused.map((r) => r.id));
  for (const d of DIMENSIONS) {
    if (![...chosen].some((id) => pool.find((c) => c.id === id)?.dims.includes(d))) {
      const fallback = pool.find((c) => c.dims.includes(d));
      if (fallback) chosen.add(fallback.id);
    }
  }
  return { clauses: [...always, ...pool.filter((c) => chosen.has(c.id))], dense: !!dense };
}
