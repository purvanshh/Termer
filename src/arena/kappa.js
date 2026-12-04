// Agreement statistics. The product's credibility is its inter-rater agreement number.

import { DIMENSIONS, PRIMARY } from "./rubric.js";
import { round } from "./util.js";

// Quadratic-weighted Cohen's kappa for two raters on an ordinal 1..k scale.
// Pairs where either rating is null/undefined are skipped.
export function weightedKappa(a, b, k = 5) {
  const pairs = a.map((x, i) => [x, b[i]]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const n = pairs.length;
  if (n < 2) return null;
  const O = Array.from({ length: k }, () => Array(k).fill(0));
  const ha = Array(k).fill(0), hb = Array(k).fill(0);
  for (const [x, y] of pairs) {
    const i = Math.round(x) - 1, j = Math.round(y) - 1;
    O[i][j]++; ha[i]++; hb[j]++;
  }
  let num = 0, den = 0;
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      const w = ((i - j) ** 2) / ((k - 1) ** 2);
      num += w * O[i][j];
      den += w * (ha[i] * hb[j]) / n;
    }
  }
  if (den === 0) return num === 0 ? 1 : 0; // both raters constant
  return 1 - num / den;
}

// rows: [{ judge: {dim: n|null}, human: {dim: n|null} }]
// κ on a handful of sessions is noise, so nothing is reported below `minSessions`.
export const MIN_SESSIONS = 5;
export function kappaReport(rows, { minSessions = MIN_SESSIONS } = {}) {
  const per = {};
  for (const d of DIMENSIONS) {
    const n = rows.filter((r) => Number.isFinite(r.judge?.[d]) && Number.isFinite(r.human?.[d])).length;
    const k = n >= minSessions ? weightedKappa(rows.map((r) => r.judge?.[d]), rows.map((r) => r.human?.[d])) : null;
    const bias = n ? round(rows.reduce((s, r) => s + (Number.isFinite(r.judge?.[d]) && Number.isFinite(r.human?.[d]) ? r.judge[d] - r.human[d] : 0), 0) / n, 2) : null;
    per[d] = { kappa: k === null ? null : round(k, 3), n, bias };
  }
  // Overall: pool every (judge, human) pair across dimensions.
  const ja = [], ha = [];
  for (const r of rows) for (const d of DIMENSIONS) {
    if (Number.isFinite(r.judge?.[d]) && Number.isFinite(r.human?.[d])) { ja.push(r.judge[d]); ha.push(r.human[d]); }
  }
  const overall = rows.length >= minSessions ? weightedKappa(ja, ha) : null;
  const prim = PRIMARY.map((d) => per[d].kappa).filter((x) => x !== null);
  return {
    overall: overall === null ? null : round(overall, 3),
    primary_min: prim.length ? Math.min(...prim) : null,
    per_dimension: per,
    n_sessions: rows.length,
  };
}

// The CI regression gate rule (PRD §10.3), also used to decide whether a candidate judge
// version is promotable: it must not drop overall κ by more than `maxDrop`, nor any dimension
// by more than `maxDrop`, and to be promoted it must improve overall by at least `minGain`.
export function compareReports(candidate, baseline, { maxDrop = 0.05, minGain = 0.02 } = {}) {
  const problems = [];
  if (candidate.overall === null) problems.push("no overall κ (too few labels)");
  if (baseline.overall !== null && candidate.overall !== null && candidate.overall < baseline.overall - maxDrop) {
    problems.push(`overall κ dropped ${round(baseline.overall - candidate.overall, 3)} (> ${maxDrop})`);
  }
  for (const d of DIMENSIONS) {
    const c = candidate.per_dimension[d]?.kappa, b = baseline.per_dimension[d]?.kappa;
    if (c !== null && b !== null && c !== undefined && b !== undefined && c < b - maxDrop) problems.push(`${d} κ dropped ${round(b - c, 3)}`);
  }
  const gain = candidate.overall !== null && baseline.overall !== null ? round(candidate.overall - baseline.overall, 3) : null;
  return { regression: problems.length > 0, problems, gain, promotable: problems.length === 0 && gain !== null && gain >= minGain };
}
