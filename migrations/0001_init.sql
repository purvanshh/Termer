-- Termer schema (D1 / SQLite). Session state lives in Durable Objects; everything that spans
-- sessions lives here.

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  stack TEXT,
  seniority TEXT,
  fault_classes TEXT NOT NULL DEFAULT '[]',   -- JSON array
  difficulty INTEGER NOT NULL DEFAULT 2,
  weights TEXT,                                -- JSON {dimension: weight}
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS challenges (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,                        -- builtin | generated | evolved | canned_fallback
  template_id TEXT,                            -- builtin: instantiated per session with a fresh seed
  parent_id TEXT,
  fault_class TEXT NOT NULL,
  difficulty INTEGER NOT NULL,
  title TEXT NOT NULL,
  spec TEXT,                                   -- JSON; null for builtin templates
  status TEXT NOT NULL DEFAULT 'draft',        -- draft | validated | live | retired | rejected
  validation TEXT,                             -- JSON report from validateChallenge
  rating REAL NOT NULL DEFAULT 1000,           -- Elo difficulty, learned from outcomes
  plays INTEGER NOT NULL DEFAULT 0,
  passes INTEGER NOT NULL DEFAULT 0,
  hinted INTEGER NOT NULL DEFAULT 0,
  health TEXT,                                 -- JSON from the improver: too_easy / too_hard / ambiguous
  reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_challenges_status ON challenges(status, fault_class);

CREATE TABLE IF NOT EXISTS candidates (
  id TEXT PRIMARY KEY,                         -- sha256(email) or anonymous
  email TEXT,
  name TEXT,
  skill TEXT NOT NULL DEFAULT '{}',            -- JSON {fault_class: {rating, plays}}
  sessions INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE,
  mode TEXT NOT NULL,                          -- hiring | practice
  candidate_id TEXT,
  role_id TEXT,
  challenge_id TEXT,
  challenge_seed INTEGER,
  fault_class TEXT,
  difficulty INTEGER,
  status TEXT NOT NULL DEFAULT 'ACTIVE',       -- ACTIVE | COMPLETED | INCOMPLETE | FLAGGED
  passed INTEGER NOT NULL DEFAULT 0,
  submits INTEGER NOT NULL DEFAULT 0,
  first_pass_seq INTEGER,
  hints_used INTEGER NOT NULL DEFAULT 0,
  ask_count INTEGER NOT NULL DEFAULT 0,
  ask_tokens INTEGER NOT NULL DEFAULT 0,
  cost_ask REAL NOT NULL DEFAULT 0,
  cost_judge REAL NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  flags TEXT NOT NULL DEFAULT '[]',
  judge_status TEXT NOT NULL DEFAULT 'pending', -- pending | done | unavailable | deferred | skipped
  review_status TEXT NOT NULL DEFAULT 'none',   -- none | required | reviewed
  review_reasons TEXT NOT NULL DEFAULT '[]',
  overall REAL,
  rubric_hash TEXT,
  judge_version TEXT,
  close_reason TEXT,
  elapsed_minutes REAL,
  intake TEXT,                                 -- JSON: intake answers (hiring)
  front TEXT,                                  -- JSON: front-door signals (hidden commands found, commands typed, os)
  ip_hash TEXT,
  created_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_review ON sessions(review_status, created_at);
CREATE INDEX IF NOT EXISTS idx_sessions_created ON sessions(created_at);

CREATE TABLE IF NOT EXISTS command_events (
  session_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  ts TEXT NOT NULL,
  type TEXT NOT NULL,                          -- cmd | ask | hint | submit | explain | quit
  content TEXT NOT NULL,
  output TEXT,
  state_changed INTEGER NOT NULL DEFAULT 0,
  loop_hash TEXT,
  meta TEXT,
  PRIMARY KEY (session_id, seq)
);

CREATE TABLE IF NOT EXISTS judge_results (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  judge_version TEXT NOT NULL,
  rubric_hash TEXT NOT NULL,
  input_hash TEXT,
  shadow INTEGER NOT NULL DEFAULT 0,           -- 1 = a candidate judge version scoring in shadow
  judge TEXT,                                  -- llm | heuristic | gate
  status TEXT,
  scores TEXT,                                 -- JSON (after gates)
  raw_scores TEXT,
  overall REAL,
  gates TEXT,
  caps TEXT,
  rationale TEXT,
  flags TEXT,
  review TEXT,
  features TEXT,
  confidence REAL,
  faithfulness REAL,
  summary TEXT,
  cost_usd REAL NOT NULL DEFAULT 0,
  model TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_judge_session ON judge_results(session_id, shadow);
CREATE INDEX IF NOT EXISTS idx_judge_input ON judge_results(input_hash);

CREATE TABLE IF NOT EXISTS calibration_labels (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  rater TEXT NOT NULL,
  source TEXT NOT NULL,                        -- override | label | golden
  scores TEXT NOT NULL,                        -- JSON {dimension: 1-5 | null}
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_labels_session ON calibration_labels(session_id);

CREATE TABLE IF NOT EXISTS overrides (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  before TEXT,
  after TEXT,
  decision TEXT,                               -- advance | hold | reject (human-owned)
  reason_code TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS judge_versions (
  id TEXT PRIMARY KEY,
  parent_id TEXT,
  status TEXT NOT NULL,                        -- active | candidate | promotable | rejected | retired
  clauses TEXT NOT NULL,                       -- JSON
  addendum TEXT NOT NULL DEFAULT '',
  weights TEXT,
  rubric_hash TEXT,
  kappa TEXT,                                  -- JSON kappaReport on the labeled set
  comparison TEXT,                             -- JSON compareReports vs the active version
  rationale TEXT,
  created_by TEXT NOT NULL,                    -- seed | improver | human
  created_at TEXT NOT NULL,
  promoted_at TEXT
);

CREATE TABLE IF NOT EXISTS improvement_runs (
  id TEXT PRIMARY KEY,
  trigger TEXT NOT NULL,                       -- cron | manual
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  summary TEXT,
  actions TEXT,                                -- JSON list of what it did
  metrics TEXT,                                -- JSON snapshot
  cost_usd REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
