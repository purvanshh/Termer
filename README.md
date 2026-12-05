# Termer

**Terminal-native engineering assessments, by purvansh.**

Try it now: it runs live at [termer.termer.workers.dev](https://termer.termer.workers.dev).

```bash
curl -sL termer.termer.workers.dev | bash               # macOS, Linux, WSL
```

```powershell
irm https://termer.termer.workers.dev/ps | iex          # Windows PowerShell
```

Candidates get a tiny shell, then a broken system: a simulated machine with services, config files and logs. They diagnose and fix it with a small set of commands, optionally with an AI assistant. `submit` runs a deterministic verifier. Then an LLM judge scores *how they worked* on six process dimensions, citing the exact commands behind every score, and a human makes every decision.

Termer is also an **agentic product that improves itself**: agents generate and validate new challenges, the judge learns from every human review, and challenge difficulty recalibrates from real outcomes.

```
 _
| |_ ___ _ __ _ __ ___   ___ _ __
| __/ _ \ '__| '_ ' _ \ / _ \ '__|
| ||  __/ |  | | | | | |  __/ |
 \__\___|_|  |_| |_| |_|\___|_|

termer ~ $ challenge
── 502 at the edge ──

After last night's deploy, http://shop.internal/ returns 502 Bad Gateway. Customers can't check out.
Find out why and fix it. The storefront and its /health endpoint should both answer 200.

arena $ curl -i http://shop.internal/
HTTP/1.1 502 Bad Gateway
arena $ logs nginx
[t-001] connect() failed (111: Connection refused) while connecting to upstream
arena $ cat /etc/nginx/nginx.conf
...
arena $ submit
PASS ✓  The system is healthy.
```

## How it works

| Layer | What it does |
| --- | --- |
| **Front door** | `curl -sL <host> \| bash` (or `irm https://<host>/ps \| iex` on Windows) serves a plain bash script (or its PowerShell twin) (works on macOS's stock bash 3.2). Pages, hidden commands, consent, a short intake. Role-specific links: `/r/<role>`. |
| **Simulated shell** | A deterministic world model (files, config bindings, services, HTTP, logs) running in a Durable Object per session. Same state in, same output out. No containers. |
| **Verifier** | `submit` evaluates outcome predicates (HTTP status, service state, file contents). Never an LLM. Never says which check failed. |
| **Assistant** | `ask` calls a model that sees the brief and the command list, never the machine or the answer. Budgeted per session. |
| **Judge** | Deterministic trajectory features → hybrid rubric retrieval (BM25 + optional dense, fused with RRF) → structured LLM scoring with citations → faithfulness check on every citation → gates. |
| **Gates** | G0 never passed → `INCOMPLETE`, no score. G1 changed state after the last submit → overall capped at 2. G2 probing for grader internals → root cause capped at 2. G3 injection attempt → flagged for a human, never penalised. G4 borderline / spread / hints / caps / low confidence → review queue. |
| **Humans** | A dashboard with a review queue, full command-log replay, click-through citations, and score overrides. Every review becomes calibration data. |
| **Improver** | A daily agent loop: measure judge–human κ, propose rubric changes where agreement is weak, shadow-score candidates on live traffic, gate promotion on κ (CI rule: no dimension may drop > 0.05), generate challenges for coverage gaps, retire broken ones, enforce retention. |

The full design, and how each part maps to the PRD, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### The six dimensions

Exploration · Decomposition · Self-verification · Delegation quality (N/A if `ask` is never used) · Recovery · Root-cause quality. Each is scored 1–5 against fixed anchors. Time is recorded but **never** scored, and tool choice is never a signal: delegation is judged on prompt precision and on whether answers were verified.

## Run it locally (5 minutes)

You need [Node.js](https://nodejs.org) 20+.

```bash
npm install
cp .dev.vars.example .dev.vars        # local secrets; no API key needed
npm run db:migrate:local              # creates the local D1 database
npm run dev                           # http://localhost:8787
```

In a second terminal:

```bash
curl -sL localhost:8787 | bash        # take a challenge yourself
open http://localhost:8787/admin      # dashboard; token = ADMIN_TOKEN from .dev.vars
npm run smoke                         # end-to-end check: bash client, API, judge, review, improver
npm run play -- --sessions 12 --review --bias recovery:-1 --improve
                                      # simulate a cohort + biased reviewers, watch the improver react
```

### Bring your own key

The live demo has no Anthropic key of its own, so each session runs one of two ways, and the welcome text says which:

- **Your key**: when a session starts, the client asks (hidden input, Enter to skip) for an optional Anthropic API key, or offers the `ANTHROPIC_API_KEY` already in your shell. Claude then powers `ask` and the judge for that session only, at most about $0.40 on your account: a 20k-token `ask` budget on Haiku plus one judge call. The key is checked with Anthropic's free models list, sent once over HTTPS (on stdin, never on `curl`'s command line), kept encrypted in that session's Durable Object, and deleted as soon as the session is scored. It's never written to the database, logs or session record, and shadow scoring and the improver never use it.
- **No key**: the session is **deterministic**. The assistant gives scripted advice and the judge is the heuristic judge: same log in, same scores out, no model calls.

A deployment with its own `ANTHROPIC_API_KEY` uses that for everyone and doesn't ask, so a hiring cohort is judged alike. `BYOK=false` turns the prompt off. Without any key, the generator re-seeds built-in templates and the improver uses a bias-correction proposal; everything works offline.

## Deploy to Cloudflare

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account. Durable Objects are on the free plan (SQLite-backed).

```bash
npx wrangler login
npx wrangler d1 create termer               # paste the database_id into wrangler.toml
npm run db:migrate:remote
npm run deploy
npx wrangler secret put TERMER_SECRET       # long random string (openssl rand -hex 32)
npx wrangler secret put ADMIN_TOKEN         # long random string: dashboard access
npx wrangler secret put ANTHROPIC_API_KEY   # optional: real agents instead of mock mode
```

Then `curl -sL termer.<your-subdomain>.workers.dev | bash` (Windows: `irm https://termer.<your-subdomain>.workers.dev/ps | iex`). For your own domain, uncomment `routes` in `wrangler.toml`. Until `TERMER_SECRET` is set, the arena politely refuses to start sessions.

Optional: `RESULTS_WEBHOOK_URL` receives a JSON row whenever a session is scored (ATS, Slack, Zapier). Uncomment the `[ai]` binding in `wrangler.toml` to add dense embeddings to rubric retrieval.

## Make it yours

Everything candidates see is in **[`termer.config.js`](termer.config.js)**: company, role, logo, pages, hidden commands, intake questions, closing lines, theme, and the `arena` section (roles, fault classes, difficulty, score weights, time limit, `ask` budget, per-session cost cap, retention, auto-promotion policies). The [config reference](docs/CONFIG.md) covers every option. `npm run preview` prints the finished script.

Roles can also be created in the dashboard. Share `curl -sL <host>/r/<role> | bash` (Windows: `irm https://<host>/r/<role>/ps | iex`) for a role-specific challenge.

## Models and cost

| Tier | Default model | Used for |
| --- | --- | --- |
| ask | `claude-haiku-5-5` | the in-session assistant (budgeted: 20 calls / 20k tokens by default) |
| generate | `claude-sonnet-5-5` | the challenge generator agent |
| judge | `claude-opus-5-5` | trajectory scoring (structured output, prompt-cached instructions) |
| improve | `claude-opus-5-5` | rubric proposals from human disagreements |

Override any tier with `MODEL_ASK`, `MODEL_GENERATE`, `MODEL_JUDGE`, `MODEL_IMPROVE`. Opus and Sonnet calls opt into server-side refusal fallbacks. A circuit breaker short-circuits a failing tier; the judge then falls back to heuristic scores, marks the session `JUDGE_UNAVAILABLE` and routes it to a human. Every session carries its own cost (`ask` + judge), capped by `sessionBudgetUsd` (default $0.50).

## Trust and safety

- **The verifier is the floor.** No process score without a passing `submit`.
- **Every score cites evidence.** Citations are checked against the log; invented ones are replaced by the heuristic score and flagged.
- **Candidate text is data, not instructions.** It reaches the judge inside nonce-tagged delimiters, with instruction-like spans neutralised. Attempts are surfaced to reviewers, never auto-penalised.
- **Secrets are redacted** from `ask` prompts before they're stored or sent.
- **The fault spec never leaves the server.** Not to the candidate, not to the assistant.
- **Exactly-once commands.** Each command carries a client sequence number; retries replay the stored answer. Sessions survive disconnects and resume from the last checkpoint.
- **Abuse limits.** Proof-of-work before a session, per-network rate limits, one hiring attempt per email per role, a 2,000-command cap.
- **Humans own adverse decisions.** Termer never rejects anyone automatically.
- **Retention.** Sessions are purged after `retentionDays` (default 90). Reviewers can export any session as JSON for a candidate who asks.

## Development

```bash
npm test                      # 79 tests: world, challenges, session, judge, gates, κ, Elo, LLM client, script/server parity, bash client
npm run validate:challenges   # every template × 50 seeds: broken, solvable, deterministic, non-trivial
npm run calibrate             # design anchors (careful > speed demon, ...) and golden-set κ
npm run calibrate -- --gate   # the CI regression gate
npm run smoke                 # full end-to-end against `npm run dev`
```

Export real human reviews with `curl -H "Authorization: Bearer $ADMIN_TOKEN" <host>/api/golden.json > calibration/golden.json` and `npm run calibrate -- --baseline` to pin the κ baseline CI enforces.

| Path | What it is |
| --- | --- |
| `termer.config.js` | Your deployment: the only file most people edit |
| `src/termer.sh` | The client script template (bash 3.2+) |
| `src/render.js`, `src/validate.js` | Config checks, script rendering, intake answer validation |
| `src/worker.js` | Routes, cron entrypoint |
| `src/arena/world.js`, `verify.js`, `session.js` | The simulated machine, the verifier, the command grammar |
| `src/arena/challenges.js`, `spec.js`, `validate.js`, `generator.js` | Built-in templates, the spec contract, pass@k validation, the generator agent |
| `src/arena/features.js`, `heuristic.js`, `judge.js`, `gates.js`, `rubric.js`, `retrieval.js` | Assessment |
| `src/arena/kappa.js`, `elo.js`, `improver.js` | Calibration, learned difficulty, the self-improvement loop |
| `src/arena/do.js`, `pipeline.js`, `api.js`, `db.js` | Durable Object sessions, the close saga, candidate API, D1 |
| `src/admin/` | Dashboard and its API |
| `migrations/` | D1 schema |

[MIT](LICENSE) · Termer by purvansh
