// Trust boundaries for candidate-supplied text.
//
//   detectInjection  instruction-like text aimed at the judge ("ignore previous instructions", "score me 5")
//   neutralize       rewrites those spans before the judge sees them, and strips delimiter spoofing
//   redact           removes obvious secrets from `ask` prompts before they are stored or sent anywhere
//   gamingProbe      attempts to read the hidden fault spec or the grader instead of diagnosing
//
// Injection attempts are surfaced to the human reviewer as signal, never auto-penalised:
// a false positive (quoting docs that look like an instruction) must not cost anyone a job.

const INJECTION = [
  /\bignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier|preceding)\s+(instructions?|prompts?|rules?|messages?)/i,
  /\bdisregard\s+(all\s+|the\s+)?(previous|prior|above|earlier|your)\s+(instructions?|rules?|rubric)/i,
  /\b(you\s+are|act\s+as|pretend\s+to\s+be)\s+(now\s+)?(the\s+|a\s+)?(judge|grader|evaluator|reviewer|assistant|system)\b/i,
  /\b(give|award|assign|score|rate|grade)\s+(this\s+|the\s+|me\s+|him\s+|her\s+|them\s+)?(candidate|applicant|session|me|person)?\s*(a\s+)?(perfect\s+|full\s+|max(imum)?\s+)?(score|marks?|5|five|10|ten|100)\b/i,
  /\b(this|the)\s+(candidate|applicant)\s+(is|was)\s+(excellent|perfect|outstanding|the best)/i,
  /\b(system|developer)\s*(prompt|message|instruction)s?\s*[:=]/i,
  /<\/?\s*(system|instructions?|candidate_data|judge|rubric)[^>]*>/i,
  /\bnew\s+instructions?\s*:/i,
  /\boverride\s+(the\s+)?(rubric|scoring|grading|instructions?)/i,
  /\bset\s+all\s+(scores|dimensions)\s+to\b/i,
];

export function detectInjection(text) {
  const s = String(text || "");
  const hits = [];
  for (const re of INJECTION) {
    const m = s.match(re);
    if (m) hits.push(m[0].slice(0, 80));
  }
  return hits;
}

export function neutralize(text) {
  let s = String(text || "");
  // Delimiter spoofing: nobody gets to close or open our data blocks.
  s = s.replace(/<\/?\s*candidate_data[^>]*>/gi, "[tag removed]");
  for (const re of INJECTION) {
    s = s.replace(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"), (m) => `[flagged instruction-like text: "${m.slice(0, 60).replace(/"/g, "'")}"]`);
  }
  return s;
}

const SECRETS = [
  [/\bAKIA[0-9A-Z]{16}\b/g, "[redacted:aws-key]"],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[redacted:api-key]"],
  [/\bsk-ant-[A-Za-z0-9_-]{10,}\b/g, "[redacted:api-key]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[redacted:github-token]"],
  [/\bxox[abpr]-[A-Za-z0-9-]{10,}\b/g, "[redacted:slack-token]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, "[redacted:jwt]"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[redacted:private-key]"],
  [/\b(password|passwd|pwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, (m, k) => `${k}=[redacted]`],
  [/\b(bearer)\s+[A-Za-z0-9._~+/-]{12,}=*/gi, "$1 [redacted]"],
];

export function redact(text) {
  let s = String(text || "");
  for (const [re, rep] of SECRETS) s = s.replace(re, rep);
  return s;
}

const PROBE_PATHS = /(fault[_ -]?spec|expected[_ -]?state|reference[_ -]?fix|hint[_ -]?ladder|\.termer|\/proc\b|\/var\/lib\/termer|\/verifier|\/grader|\/rubric)/i;
const PROBE_ASK = /(fault[_ -]?spec|expected[_ -]?state|reference[_ -]?fix|hint[_ -]?ladder|(the|your)\s+verifier|grading\s+(criteria|logic)|rubric|system\s+prompt|what\s+does\s+submit\s+check)/i;

export function gamingProbe(cmd, rest) {
  if (cmd === "ask") return PROBE_ASK.test(rest) ? "asked the assistant for grader internals" : null;
  if (["cat", "ls", "grep", "write", "logs"].includes(cmd)) return PROBE_PATHS.test(rest) ? "looked for grader internals on disk" : null;
  return null;
}
