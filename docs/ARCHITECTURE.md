# Termer architecture

Termer v0 proves the assessment loop cheaply: everything runs on Cloudflare Workers, Durable Objects and D1. There are no containers, no PTYs and no orchestrator. The environment is fiction; the assessment is real.

```
candidate terminal ── curl -sL host | bash
        │
        ▼
Worker (src/worker.js)
  ├─ GET /, /r/<role>        render termer.sh from termer.config.js
  ├─ /arena/*                candidate API (src/arena/api.js)
  │     pow → session (intake, rate limit, idempotency, challenge selection) → commands → report
  ├─ /admin, /api/*          dashboard + admin API (src/admin/)
  └─ cron                    improver (src/arena/improver.js)
        │
        ▼
ArenaSession Durable Object (src/arena/do.js)        one per session, single writer
  working state in memory → checkpoint after every command (state + event + idempotency record)
  alarm: time limit, then the close saga
        │
        ▼
close saga (src/arena/pipeline.js)                   idempotent steps, retried with backoff
  flush log → D1  →  judge (memoised)  →  publish (session row, review queue, webhook)  →  learn (shadow judges, Elo)
        │
        ▼
D1 (migrations/0001_init.sql)
  roles · challenges · candidates · sessions · command_events · judge_results
  calibration_labels · overrides · judge_versions · improvement_runs · rate_limits
```

## The simulated machine

`src/arena/world.js` is a deterministic state machine:

- **Files** are the only source of truth for config.
- **Bindings** make config keys (`nginx.upstream`) views over single file lines (`proxy_pass http://{value};`). `set` rewrites the line; `write` replaces the file; both stay consistent.
- **Services** have a listen address (a binding), optional upstream (proxies), start checks (file exists/contains/doesn't contain, config present/matches a pattern), runtime dependencies (`reach`), routes and logs. They load config **only when started**, so "I changed the config but didn't restart" is a real, observable mistake.
- **HTTP** resolves hosts, finds the listener, proxies, and fails the way curl does (connection refused, 502, 503 with the dependency error, empty reply from a database port).
- A logical clock stamps log lines. No randomness, no wall-clock time: the same commands always give the same outputs, which makes replay, validation and memoised judging possible.

`src/arena/session.js` is the command grammar on top (the tool allowlist): `help ls cat grep ps logs curl set write run stop ask hint submit explain history quit`. It also records the command log, loop fingerprints (same command 3× in a window of 10 with no state change), hint gating, the `ask` budget and trust-boundary flags.

## Challenges

A challenge spec (`src/arena/spec.js`) is a world, a brief, outcome predicates (`expected_state`), a reference fix, a reference solver, a hint ladder and the root cause (which only the judge sees).

- **Built-in templates** (`src/arena/challenges.js`) are functions of a seed, so every session gets its own variant (service names, ports). Five ship: `net-edge-502`, `net-db-moved`, `proc-port-squatter`, `cfg-tab-yaml`, `cfg-missing-secrets` across the three v0 fault classes. They are also the static fallback.
- **Generated challenges** come from the generator agent (`src/arena/generator.js`), which answers in a strict JSON schema describing the world DSL.
- **Validation** (`src/arena/validate.js`) is programmatic: the spec is well-formed; the broken state fails the verifier; restarting everything doesn't fix it; the reference fix passes k = 5 times with an identical final state (pass@k + determinism); the solver reaches a passing submit; the brief doesn't leak fix values. Failures go back to the model for up to three attempts (retry budget); after that, the draft is discarded and a built-in template is used instead (compensating action).
- **Approval boundary:** generated challenges are stored as `validated` and need a human to go `live`, unless `autoPromoteChallenges` is on.
- **Selection** (`src/arena/elo.js`): hiring rotates least-played live challenges near the role's target difficulty; practice picks the candidate's weakest fault class at a small stretch above their rating.

## Assessment

1. **Features** (`src/arena/features.js`): facts from the log. Inspections before the first change (distinct commands), whether the symptom was reproduced, relevant reads, change bursts and whether each was followed by a check, submits and probes (submits with no change in between), failures and whether new evidence followed, loops, per-`ask` prompt precision and verification, reverts, explanation coverage of the root-cause keywords, gaming and injection flags.
2. **G0:** never passed → `INCOMPLETE`. No LLM call is made.
3. **Retrieval** (`src/arena/retrieval.js`): a query is built from the trajectory (fault class, asks, failures, loops, hints...). Supplementary rubric clauses are ranked with BM25 and, if the Workers AI binding is present, dense embeddings; rankings are fused with RRF, cut off at top-k, retired clauses are excluded, and every dimension is guaranteed at least one clause. Citation and time rules are always included.
4. **Judge** (`src/arena/judge.js`): stable instructions and anchors in a prompt-cached system block; the challenge truth (minus the reference fix), retrieved clauses, features, the compacted log (repeats collapsed, long middles elided and tracked) and the explanation in the user turn. Candidate text sits inside `<candidate_data id="nonce">` blocks with instruction-like spans neutralised (`src/arena/guard.js`). The model answers in a strict schema: per dimension a score, rationale and citations (`seq` + evidence).
5. **Faithfulness:** every citation must point at a real `seq`. A score without a valid citation is replaced by the heuristic score, flagged, and sent to a human.
6. **Gates** (`src/arena/gates.js`): hint → Exploration ≤ 3; G2 → Root cause ≤ 2; Delegation N/A without `ask`; G1 (state changed after the last submit, or the final state no longer passes) → overall ≤ 2; G3 → review, no penalty; G4 → review on borderline overall (2.5–3.5), a 1 and a 5, hints, caps, unfaithful citations, low confidence, or judge fallback.
7. **Determinism:** current Claude models don't take a temperature, so determinism is enforced by memoising on `input_hash = sha256(rubric hash + model + judge input)`. Re-judging an unchanged trajectory under an unchanged rubric reuses the stored result.

The **heuristic judge** (`src/arena/heuristic.js`) scores directly from features with citations. It is the mock-mode judge, the fallback when the LLM fails or the cost cap is hit, and a sanity check for the LLM judge. `src/arena/archetypes.js` holds scripted candidates (careful, delegator, speed demon, shotgun, looper, gamer, injector, late tinkerer, give-up); the tests and `npm run calibrate --gate` require design anchors like careful > speed demon to hold.

## Self-improvement

The improver (`src/arena/improver.js`) runs daily and from the dashboard:

| Step | What happens | Guard rail |
| --- | --- | --- |
| Calibrate | Pair the latest human label of each reviewed session with the active judge's scores; compute quadratic-weighted κ per dimension and overall, and the judge's bias (judge − human). | κ isn't reported below 5 labeled sessions. |
| Alert | Override rate over 30 days; > 15% raises an alert. | — |
| Evaluate | Replay labeled sessions through each candidate judge version (shadow results are reused). Apply the CI gate: no dimension may drop more than 0.05 κ, overall must gain ≥ 0.02. | Promotion needs a human unless `autoPromoteJudge`. |
| Propose | Where a dimension's κ is below target or its bias ≥ 0.5, the improve-tier model studies the disagreements (judge rationale vs reviewer notes) and proposes up to five clause edits plus an optional addendum. The result is a new candidate version, shadow-scored on `shadowPercent` of live sessions. | Dimension anchors are human-owned and can't be edited. After a rejection, it waits for enough new labels before proposing again. Mock mode uses a deterministic bias-correction proposal. |
| Health | Per live challenge: pass rate, hint rate, learned Elo rating → `too_easy` / `too_hard`. Generated challenges with 0% passes over 10+ plays are retired. | Built-ins are never auto-retired. |
| Generate | Fill coverage gaps (fewer than two live challenges per role fault class near its difficulty) and evolve one too-easy challenge into a harder variant. Everything passes pass@5 validation. | Approval boundary; per-run budget. |
| Retention | Purge sessions (D1 rows and Durable Object storage) past `retentionDays`. | — |

Every action is written to `improvement_runs` and shown on the dashboard. Difficulty also self-calibrates continuously: every finished session updates the challenge's and the candidate's Elo ratings.

## PRD coverage

| Area | Implemented as |
| --- | --- |
| Agent handoff, saga orchestration | shell → session DO → close saga (flush → judge → publish → learn) |
| Idempotency, exactly-once | idempotency key on session creation; client sequence numbers on commands; `INSERT OR IGNORE` on the log; memoised judging |
| Durable execution, checkpointed state, working vs durable state, replay vs resume | DO storage checkpoint after every command; reconnect resumes; `rejudge` replays the stored log |
| Tool allowlist, irreversible steps | the command grammar; `quit` and the time limit close the session for good |
| Loop detection, escalation policy | sliding-window fingerprint; hints after 3 failed submits or a loop, capping Exploration |
| Human-in-the-loop gate, approval boundary | review queue (G4); generated challenges and judge versions need approval |
| Compensating transaction, side-effect isolation, retry budget | discard failed drafts → built-in fallback; separate saga steps; bounded retries |
| Hybrid retrieval, reranker cutoff, negative filtering, citation grounding | `retrieval.js`; faithfulness check |
| LLM-as-judge calibration, inter-rater agreement, golden-set drift, CI regression gate | `kappa.js`, the improver, `npm run calibrate -- --gate`, `/api/golden.json` |
| Pass@k reliability, trajectory eval, slice analysis, online eval signals | `validate.js`; the judge; dashboard slices (fault class, solo vs assisted); override-rate alerts |
| Faithfulness vs relevance | invalid citations are a hard failure (replaced + reviewed) |
| Shadow prompt rollout, regression attribution | shadow judge results per version; per-dimension κ and bias comparisons |
| Prompt injection boundary | nonce-delimited data blocks, neutralisation, flags, no auto-penalty |
| Model routing, circuit breaker, per-request cost budget, token budget, trace attribution, context compaction | `llm.js` tiers + breaker; `sessionBudgetUsd`; `ask` budget; `judge_version` + `rubric_hash` + per-session cost on every score; log compaction |
| Observability | structured JSON logs (`llm_call`, `session_created`, `session_published`, `saga_retry`, ...) |

Deferred to v1, as planned: real Linux environments, PTY recording, monitoring external coding agents, MCP, OpenTelemetry, concurrency and dependency fault classes, query rewrite and embedding-drift monitoring.
