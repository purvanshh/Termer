# Termer

**Terminal-native engineering assessments, by purvansh.**

```
curl -sL termer.example.com | bash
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
| **Front door** | `curl -sL <host> \| bash` serves a plain bash script (works on macOS's stock bash 3.2). Pages, hidden commands, consent, a short intake. Role-specific links: `/r/<role>`. |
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

Without `ANTHROPIC_API_KEY`, Termer runs in **mock mode**: the assistant gives canned advice, the judge is the deterministic heuristic judge, the generator re-seeds built-in templates, and the improver uses a bias-correction proposal. Everything works offline; add a key for the real agents.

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

Then `curl -sL termer.<your-subdomain>.workers.dev | bash`. For your own domain, uncomment `routes` in `wrangler.toml`. Until `TERMER_SECRET` is set, the arena politely refuses to start sessions.

Optional: `RESULTS_WEBHOOK_URL` receives a JSON row whenever a session is scored (ATS, Slack, Zapier). Uncomment the `[ai]` binding in `wrangler.toml` to add dense embeddings to rubric retrieval.
