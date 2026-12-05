# Config reference

Everything candidates see comes from [`termer.config.js`](../termer.config.js). The Worker reads it to build the script, to check intake answers, and to seed roles. `checkConfig` runs at startup (and in `npm test`) and explains any mistake in plain words.

After editing, run `npm run preview` to read the finished script, and `npm test` to check it.

## company, role

```js
company: { name: "Termer", website: "", prompt: "termer" },
role: { title: "Backend Engineer", details: "Remote · arena challenge · 15–40 minutes" },
```

| Key | Required | Notes |
| --- | --- | --- |
| `company.name` | yes | Shown in the banner and the script header. |
| `company.website` | no | Shown in the banner and by `site`. `""` hides both. |
| `company.prompt` | yes | One short word: the shell prompt (`termer ~ $`). |
| `role.title` | yes | Banner title, after the company name. |
| `role.details` | no | One dim line under the title. Put pay and location here for a real opening. |

## logo, intro

`logo` is optional ASCII art printed in the accent colour. Make one at patorjk.com/software/taag. `intro` is a list of lines shown under the banner.

## pages

```js
pages: [{ command: "how", summary: "how the challenge works", body: `...` }],
helpFooter: "There are a few more. Engineers usually find them.",
```

Each page is a command in the front shell. `help` lists them automatically, along with `challenge`, `practice` (if enabled), `site`, `clear` and `exit`. Commands are one lowercase word and can't reuse built-ins (`challenge`, `practice`, `start`, `help`, `site`, `web`, `website`, `clear`, `exit`, `quit`, `logout`).

## hiddenCommands

```js
{ run: "whoami", reply: "Someone who reads the manual. Noted." },
{ run: ["ls -a", "ls -la"], reply: "...", id: "ls-a" },
{ run: "sudo*", reply: "No root here." },
```

Not listed in `help`. `run` can be a list; a trailing `*` matches anything after it. The `id` (default: the first `run`) is recorded with the session, so the dashboard shows which ones a candidate found.

## questions (intake)

Asked before a hiring challenge, never in practice mode. Answers are checked as candidates type, and again on the server (a test keeps the two in agreement).

| Key | Notes |
| --- | --- |
| `key` | Lowercase, unique. Reserved: `id mode role idem pow consent os shell term cols commands eggs total status notes`. |
| `type` | `text` (junk-checked prose), `name`, `email` (exactly one; one hiring attempt per email per role), `links`, `choice` (2–9 options, one key press). |
| `label` | Shown on the review screen and in the dashboard. |
| `prompt`, `hint` | The question, and an optional dim line under it. |
| `max`, `min`, `words` | Character limit (required for non-choice), minimum characters, minimum words. |
| `required` | Default `true`. |
| `prose` | `text` only. Default `true`: refuse placeholders, keyboard mashing, random letters, duplicate answers. |
| `options` | `choice` only. |

## nextSteps, closing, idPrefix

`nextSteps` are printed after a hiring session closes; the first one is a promise, so only write one you'll keep. `closing` is a final line. `idPrefix` (1–8 capital letters or digits) prefixes the receipt candidates get when a session closes (`TRM-7K2M9QXD`).

## arena

All optional. Defaults shown.

```js
arena: {
  defaultRole: "backend",
  roles: [{
    id: "backend", name: "Backend / SRE engineer", stack: "nginx, linux services, config files", seniority: "mid",
    faultClasses: ["networking", "process", "file_config"], difficulty: 2,
    weights: { exploration: 1.25, decomposition: 1, self_verification: 1.25, delegation_quality: 1, recovery: 1, root_cause_quality: 1.5 },
  }],
  practice: true,
  timeLimitMinutes: 45,
  askCalls: 20, askTokens: 20000,
  sessionBudgetUsd: 0.5,
  hintAfterFailedSubmits: 3,
  retentionDays: 90,
  sessionsPerHourPerIp: 6,
  powDigits: 2,
  shadowPercent: 10,
  autoPromoteChallenges: false,
  autoPromoteJudge: false,
  improverBudgetUsd: 2,
  consent: [ /* lines; {retention} is replaced with retentionDays */ ],
}
```

| Key | Notes |
| --- | --- |
| `roles` | Seeded into D1 on first use (existing roles aren't overwritten; edit them in the dashboard). `faultClasses` ⊆ `networking`, `process`, `file_config`. `difficulty` 1–5 is the target. `weights` drive the overall score (weighted mean of applicable dimensions). |
| `practice` | Enables `practice`: unlimited sessions, adaptive difficulty (Elo per fault class), a personal report, no human review. |
| `byok` | Default `true`. When the deployment has no `ANTHROPIC_API_KEY`, the client asks for an optional key of the candidate's own, which powers `ask` and the judge for that session only (sealed in the session's Durable Object, deleted once scored). Env override: `BYOK`. |
| `timeLimitMinutes` | The session closes itself at the limit (a Durable Object alarm) and is judged. |
| `askCalls`, `askTokens` | Per-session assistant budget. |
| `sessionBudgetUsd` | Hard cap on LLM spend per session. `ask` stops at the cap minus a judge reserve; if the cap is hit, the judge falls back to heuristic scores and the session goes to review. |
| `hintAfterFailedSubmits` | Hints unlock after this many failed submits, or when a loop is detected. Using a hint caps Exploration at 3 and marks the session assisted. |
| `retentionDays` | Sessions older than this are purged by the daily improver run. |
| `sessionsPerHourPerIp`, `powDigits` | Abuse limits. `powDigits` hex zeros of SHA-256 proof-of-work; 0 turns it off. |
| `shadowPercent` | Share of sessions also scored by candidate judge versions, for comparison before promotion. |
| `autoPromoteChallenges` | `false`: generated challenges that pass validation wait for a human to approve them. |
| `autoPromoteJudge` | `false`: improved judge versions that pass the κ gate wait for a human to promote them. |
| `improverBudgetUsd` | LLM spend cap per improver run. |

## checks, theme, messages

`checks.extraJunk` and `checks.extraDisposableDomains` add single words to the built-in refusal lists; `checks.maxLinks` (1–20, default 8) limits a links answer. `theme` sets 256-colour codes for `accent`, `error` and `success`. `messages` overrides fixed lines: `begin`, `notFound`, `goodbye`, `firstQuestion`, `reviewTitle`, `reviewHint`, `stopped`, `practiceEmail` (each one line).

## Environment

| Name | Required | Notes |
| --- | --- | --- |
| `TERMER_SECRET` | yes | Signs session tokens, report links and proof-of-work puzzles. Without it the arena refuses to start sessions. |
| `ADMIN_TOKEN` | for the dashboard | Bearer token for `/admin` and `/api/*`. |
| `ANTHROPIC_API_KEY` | no | Real agents. Without it: mock mode. |
| `ANTHROPIC_BASE_URL` | no | Route Claude calls through a proxy (e.g. Cloudflare AI Gateway). |
| `LLM_MODE` | no | `mock` forces mock mode even with a key. |
| `MODEL_ASK`, `MODEL_GENERATE`, `MODEL_JUDGE`, `MODEL_IMPROVE` | no | Per-tier model overrides. |
| `RESULTS_WEBHOOK_URL` | no | Receives `{ event: "session.scored", ... }` JSON for every scored session. |
| `SESSION_BUDGET_USD`, `ARENA_POW_DIGITS`, `ARENA_SESSIONS_PER_HOUR`, `RETENTION_DAYS`, `SHADOW_PERCENT`, `AUTO_PROMOTE_CHALLENGES`, `AUTO_PROMOTE_JUDGE`, `IMPROVER_BUDGET_USD`, `ARENA_TIME_LIMIT_MINUTES` | no | Override the matching `arena` settings without a redeploy of the config. |
