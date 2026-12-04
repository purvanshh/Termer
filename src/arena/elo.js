// Self-calibrating difficulty. Every finished session is a "match" between a candidate and a
// challenge: candidates get a skill rating per fault class, challenges get a difficulty rating.
// Ratings start from the authored difficulty and drift toward what outcomes actually show, so the
// product learns which challenges are hard without anyone re-labelling them.

export const K = 32;
export const BASE = 1000;

export function initialChallengeRating(difficulty) {
  return BASE + 150 * ((difficulty || 2) - 2);
}

export function expected(candidate, challenge) {
  return 1 / (1 + 10 ** ((challenge - candidate) / 400));
}

// outcome: 1 = passed unassisted, 0.6 = passed with hints, 0 = never passed
export function outcomeOf({ passed, hints_used }) {
  if (!passed) return 0;
  return hints_used ? 0.6 : 1;
}

export function update(candidate, challenge, outcome, k = K) {
  const e = expected(candidate, challenge);
  const delta = k * (outcome - e);
  return { candidate: Math.round(candidate + delta), challenge: Math.round(challenge - delta), expected: e };
}

// Practice mode: pick the fault class the candidate is weakest in (or hasn't tried), then the
// challenge whose rating is closest to a small stretch above their skill.
export function pickForPractice(challenges, skill = {}, { stretch = 50 } = {}) {
  if (!challenges.length) return null;
  const classes = [...new Set(challenges.map((c) => c.fault_class))];
  const untried = classes.filter((c) => !skill[c]);
  const target = untried.length ? untried[0] : classes.sort((a, b) => (skill[a]?.rating ?? BASE) - (skill[b]?.rating ?? BASE))[0];
  const rating = (skill[target]?.rating ?? BASE) + stretch;
  const pool = challenges.filter((c) => c.fault_class === target);
  return pool.sort((a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating) || (a.plays || 0) - (b.plays || 0))[0];
}

// Hiring mode: rotate among live challenges that match the role, least-played first, so no single
// challenge is overexposed (leakage) and difficulty stays near the role's target.
export function pickForRole(challenges, role) {
  const fcs = role?.fault_classes?.length ? role.fault_classes : null;
  const target = initialChallengeRating(role?.difficulty || 2);
  const pool = challenges.filter((c) => !fcs || fcs.includes(c.fault_class));
  if (!pool.length) return null;
  return pool.sort((a, b) => (Math.abs(a.rating - target) > 150) - (Math.abs(b.rating - target) > 150) || (a.plays || 0) - (b.plays || 0))[0];
}
