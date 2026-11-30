-- GENERATED — do not edit by hand.
-- Source of truth: lib/db/schema.sql (Postgres/Neon).
-- Regenerate with: npm run db:gen-sqlite-schema
-- CI (ci.yml) fails the build if this file drifts from that command's output.
--
-- This file is the SQLite dialect used by scripts/backup-to-sqlite.mjs and
-- the local/backup restore path. See docs/openrouter-migration-and-db-parity-plan.md
-- Phase 7 for why it is generated instead of hand-maintained.

PRAGMA foreign_keys = ON;

-- NuWrrrld Portal — Neon/Postgres schema.
-- Idempotent (IF NOT EXISTS): safe to re-run. Apply with `npm run db:migrate`.
--
-- Implements Workstream 1 of portal-10x-council-db-local.md: durable storage for
-- the caches that were module-level in-memory Maps (lost on every serverless cold
-- start — the #1 launch blocker), plus the council/verdict tables Workstream 2
-- builds on, and the backtest_hit_rates table the signals-app integration (WS0.4)
-- writes nightly.

-- ── Signal digest caches (replace in-memory Maps in lib/digest-cache.ts) ──────

-- Global digest pushed by the local refresh script / warmed from the live backend.
-- Already referenced by lib/digest-cache-db.ts; declared here for completeness.
CREATE TABLE IF NOT EXISTS signal_digest_cache (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  period_label text,
  payload      TEXT       NOT NULL,
  generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Present in the live database since before this file declared the table
  -- (see docs/nuwrrrld-portal-import/portal-10x-council-db-local.md: "already
  -- exists; keep as the global-cache table"). Because this block is a CREATE
  -- TABLE IF NOT EXISTS, it never rewrote the pre-existing table, so the
  -- declaration silently diverged from production. Nothing in this repo writes
  -- created_at -- the DEFAULT populates it -- but it is NOT NULL and holds real
  -- data, so it must be declared here or the SQLite mirror omits it and
  -- scripts/backup-to-sqlite.mjs refuses to ship a lossy snapshot.
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS signal_digest_cache_generated_at_idx
  ON signal_digest_cache (generated_at DESC);

-- Per-user digest cache (was the `userCache` Map).
CREATE TABLE IF NOT EXISTS user_digest_cache (
  user_id    text PRIMARY KEY,          -- Clerk userId
  payload    TEXT       NOT NULL,
  expires_at TEXT NOT NULL
);

-- ── AI Council (Workstream 2) ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS council_sessions (
  id         TEXT PRIMARY KEY,
  user_id    text        NOT NULL,      -- Clerk userId
  topic      text        NOT NULL,      -- ticker or free-form question
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS council_sessions_user_idx
  ON council_sessions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS council_messages (
  id         TEXT PRIMARY KEY,
  session_id TEXT        NOT NULL REFERENCES council_sessions(id) ON DELETE CASCADE,
  seat       text        NOT NULL,      -- T1 | T2 | RISK | MACRO | QUANT | CHAIR
  round      int         NOT NULL DEFAULT 1,
  role       text        NOT NULL,      -- 'answer' | 'critique' | 'synthesis'
  model      text        NOT NULL,      -- which model actually served it
  content    text        NOT NULL,
  latency_ms int,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS council_messages_session_idx
  ON council_messages (session_id, round);

CREATE TABLE IF NOT EXISTS council_verdicts (
  id           TEXT PRIMARY KEY,
  session_id   TEXT        NOT NULL REFERENCES council_sessions(id) ON DELETE CASCADE,
  ticker       text,
  direction    text,                    -- bullish | bearish | neutral
  confidence   text,                    -- low | medium | high
  horizon      text,                    -- e.g. '1-5d', '6-12m'
  invalidation text,
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS council_verdicts_session_idx
  ON council_verdicts (session_id);
CREATE INDEX IF NOT EXISTS council_verdicts_ticker_idx
  ON council_verdicts (ticker, created_at DESC);

-- ── signals-app backtest hit-rates (WS0.4 nightly push target) ───────────────

CREATE TABLE IF NOT EXISTS backtest_hit_rates (
  ticker      text        NOT NULL,
  bucket_kind text        NOT NULL,     -- 'category' | 'strength'
  bucket_key  text        NOT NULL,     -- e.g. 'MA_CROSS' | 'STRONG BULLISH'
  hits        int         NOT NULL,
  total       int         NOT NULL,
  hit_rate    real        NOT NULL,
  computed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ticker, bucket_kind, bucket_key)
);

-- ── Daily council-deliberation quota (WS2.6 cost control) ────────────────────

CREATE TABLE IF NOT EXISTS council_usage (
  user_id      text NOT NULL,
  usage_date   TEXT NOT NULL,
  deliberations int NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, usage_date)
);

-- ── Watchlist persistence (audit 2026-07-15: replaces the in-memory Map in
--    lib/watchlist-store.ts — every deploy previously wiped every user's list) ──

CREATE TABLE IF NOT EXISTS watchlist_items (
  user_id  text        NOT NULL,      -- Clerk userId
  ticker   text        NOT NULL,
  added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, ticker)
);
CREATE INDEX IF NOT EXISTS watchlist_items_user_idx ON watchlist_items (user_id);

-- ── Pending-signal queue (closes the "add stock → cache → run signals" loop:
--    a watchlist add enqueues here; an external scheduled job — Modal/Zo cron,
--    outside this repo — drains it via POST /api/signals/drain) ─────────────

CREATE TABLE IF NOT EXISTS pending_signals (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  ticker         text        NOT NULL,
  requested_by   text        NOT NULL,   -- Clerk userId that triggered this
  status         text        NOT NULL DEFAULT 'pending',  -- pending | processing | done | error
  attempts       int         NOT NULL DEFAULT 0,          -- failed drain attempts (retry cap)
  next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,     -- earliest a drain may (re)claim this row (backoff)
  claimed_at     TEXT,                             -- when the current drain leased it (stale-lease recovery)
  error          text,
  requested_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at   TEXT
);
-- Idempotent adds for deployments created before these columns existed.
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- Claim scan filters on (status, next_attempt_at); keep the index aligned.
CREATE INDEX IF NOT EXISTS pending_signals_status_idx
  ON pending_signals (status, next_attempt_at);
-- At most one live 'pending' row per ticker (enqueue dedup is also enforced in
-- lib/signal-queue.ts via WHERE NOT EXISTS; this is the DB-level backstop).
CREATE UNIQUE INDEX IF NOT EXISTS pending_signals_one_pending_per_ticker
  ON pending_signals (ticker) WHERE status = 'pending';

-- Per-ticker signal cache (L2 for lib/shared/signal-lookup.ts — lets a single
-- ticker be upserted without rewriting the whole holdfold/digest payload).
CREATE TABLE IF NOT EXISTS signal_cache (
  ticker       text        PRIMARY KEY,
  payload      TEXT       NOT NULL,
  generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Real-time last price, pushed by the Finnhub WebSocket tier (an external Modal
-- worker in homebase/modal_finnhub_ws.py) via POST /api/signals/live. This is
-- the low-latency "quote" lane that sits in front of the slower signal cache.
CREATE TABLE IF NOT EXISTS live_prices (
  ticker     text        PRIMARY KEY,
  price      numeric     NOT NULL,
  volume     INTEGER,
  traded_at  TEXT NOT NULL,          -- exchange trade timestamp (from Finnhub)
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ── Nu AI daily token budget (audit 2026-07-15: replaces the in-memory Map in
--    app/api/nuai/route.ts — budget previously reset on every cold start) ────

CREATE TABLE IF NOT EXISTS nuai_usage (
  user_id    text NOT NULL,
  usage_date TEXT NOT NULL,
  tokens     int  NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, usage_date)
);

-- ── Hold/Fold verdict cache (audit 2026-07-15: replaces the in-memory `cached`
--    module variable in app/api/holdfold/route.ts) ───────────────────────────

CREATE TABLE IF NOT EXISTS holdfold_cache (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  payload      TEXT       NOT NULL,
  generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS holdfold_cache_generated_at_idx
  ON holdfold_cache (generated_at DESC);

-- ── Compile-time grounding (docs/ai-council-timeline.html, PR 1 — "Contract").
--    Ships dark: nothing reads these tables until PR 2 (compiler) fills the
--    pack and PR 3 (runtime resolver) joins on it. Replaces the corpus's
--    embedding/ChromaDB retrieval with a pre-extracted, cited lookup table
--    keyed on lib/grounding/taxonomy.ts's finite state-key space. ──────────

-- Both to_tsvector(regconfig, text) AND array_to_string(anyarray, text) are
-- STABLE, not IMMUTABLE, in Postgres — so Postgres refuses either one
-- directly inside a GENERATED column, even with the config cast to
-- regconfig. The fix is to wrap the *entire* expression (concat included)
-- in one SQL function that Postgres will take our word is IMMUTABLE,
-- since this repo never calls ALTER TEXT SEARCH CONFIGURATION on
-- "english". Verified against the real Neon DB (see PR review notes).
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)

-- The curated trading-doc corpus, chunked the same way ai-text-opt-1024's
-- ingest.py did (file-aware: prose vs. Q&A), now living in this repo's
-- corpus/ directory instead of a separate ChromaDB-backed service.
CREATE TABLE IF NOT EXISTS corpus_chunks (
  chunk_id      text        PRIMARY KEY,
  source_file   text        NOT NULL,
  trader_filter text,                       -- 'T1' | 'T2' | null (applies to both)
  tags          TEXT      NOT NULL DEFAULT '[]',
  body          text        NOT NULL,
  search_terms  TEXT      NOT NULL DEFAULT '[]', -- doc2query: questions this chunk answers + synonyms
  content_hash  text,                       -- sha1(body); set only after a successful extraction
  taxonomy_version text,                    -- taxonomy the chunk was last extracted under
  tsv          TEXT,
  updated_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
CREATE INDEX IF NOT EXISTS corpus_chunks_trader_filter_idx
  ON corpus_chunks (trader_filter);
-- Incremental compile: a chunk is re-extracted only when its content hash or
-- the taxonomy version changes (scripts/compile_grounding_pack.mjs). The
-- ALTERs migrate databases created before those columns existed.
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)

-- Compiled, per-signal-state rules extracted from corpus_chunks once (the
-- weekly compile job), looked up many times at zero model cost. Every row
-- carries the evidence needed to render a [C·] citation.
CREATE TABLE IF NOT EXISTS grounding_pack (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  state_key        text        NOT NULL,     -- lib/grounding/taxonomy.ts toStateKey()
  horizon          text        NOT NULL,     -- 't1' | 't2'
  direction        text        NOT NULL,     -- bullish | bearish | neutral
  rule_text        text        NOT NULL,
  quote            text        NOT NULL,     -- verbatim substring of the source chunk
  chunk_id         text        NOT NULL REFERENCES corpus_chunks (chunk_id) ON DELETE CASCADE,
  source_file      text        NOT NULL,
  tags             TEXT      NOT NULL DEFAULT '[]',
  confidence       real        NOT NULL DEFAULT 1.0,
  corpus_version   text        NOT NULL,
  taxonomy_version text        NOT NULL,
  compiled_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (state_key, chunk_id)
);
CREATE INDEX IF NOT EXISTS grounding_pack_state_idx
  ON grounding_pack (state_key);
CREATE INDEX IF NOT EXISTS grounding_pack_chunk_id_idx
  ON grounding_pack (chunk_id);

-- Questions no pack tier (0/1/2) could answer — the curation queue that
-- tells the corpus what to write next.
CREATE TABLE IF NOT EXISTS grounding_misses (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  question   text        NOT NULL,
  ticker     text,
  state_keys TEXT      NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS grounding_misses_created_at_idx
  ON grounding_misses (created_at DESC);

-- ── Public council demo (unauthenticated landing-page "ask the council") ────
-- ip_hash is a sha256 of the caller's IP (lib/public-demo.ts hashIp) — raw IPs
-- are never stored. One fresh model call per hash per day; a cache hit on a
-- ticker someone else already asked about today is unlimited and free.

CREATE TABLE IF NOT EXISTS public_demo_usage (
  ip_hash    text NOT NULL,
  usage_date TEXT NOT NULL,
  count      int  NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, usage_date)
);

CREATE TABLE IF NOT EXISTS public_demo_cache (
  ticker       text        NOT NULL,
  usage_date   TEXT        NOT NULL,
  seat         text        NOT NULL,
  answer       text        NOT NULL,
  model        text        NOT NULL,
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ticker, usage_date, seat)
);

-- ── Disclaimer acknowledgements (signed-in users) ────────────────────────────
-- Append-only: never UPDATE a row. disclaimer_hash is djb2(text + version) from
-- lib/disclaimer.ts, so editing the disclaimer text automatically invalidates
-- every prior ack without a version-bump migration. Signed-out users use
-- localStorage only (lib/disclaimer.ts hasAcknowledgedLocally); this table is
-- the durable, audit-relevant record for accounts that can take paid actions.

CREATE TABLE IF NOT EXISTS disclaimer_acks (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         text        NOT NULL,
  disclaimer_hash text        NOT NULL,
  version         text        NOT NULL,
  surface         text,
  user_agent      text,
  acknowledged_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS disclaimer_acks_user_hash_idx
  ON disclaimer_acks (user_id, disclaimer_hash);

-- ── Per-ticker analyze cache ──────────────────────────────────────────────────
-- Keyed on djb2(symbol|period|asset_type|risk_profile) — NOT on position lots,
-- since P&L is computed from the cached market analysis rather than re-fetched
-- per position. Distinct from holdfold_cache, which holds one whole-market
-- batch payload; this holds one payload per (ticker, request-shape).

CREATE TABLE IF NOT EXISTS analyze_cache (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  cache_key    text        NOT NULL,
  symbol       text        NOT NULL,
  payload      TEXT       NOT NULL,
  generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Migration for deployments that ran with the old plain (non-unique) index and
-- may already hold duplicate cache_key rows from repeated saveAnalysis() inserts:
-- keep only the most recent row per key before the unique index can be created.
DROP INDEX IF EXISTS analyze_cache_key_idx;
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
CREATE UNIQUE INDEX IF NOT EXISTS analyze_cache_key_idx
  ON analyze_cache (cache_key);

-- ---------------------------------------------------------------------------
-- Precomputed AI artifacts (Option D, docs/gha-modal-core-feature-coverage.md).
--
-- Batch AI work is generated off-request by a scheduled Modal job that runs
-- just after OpenRouter's UTC-midnight free-tier reset, when the daily quota is
-- fresh. The app then serves these rows as ordinary cached reads, costing zero
-- model quota at request time — which leaves the whole daily allowance for
-- genuinely interactive calls (Nu AI chat) that cannot be precomputed.
--
-- Keyed by (kind, subject): `kind` is the artifact type ('portfolio_health_ai',
-- 'digest_commentary', …) and `subject` is whatever that kind is scoped to — a
-- ticker set hash, a user id, or the literal 'global'. One row per pair; the
-- job upserts, so the table never grows without bound.
CREATE TABLE IF NOT EXISTS precomputed_ai (
  kind         text        NOT NULL,
  subject      text        NOT NULL,
  payload      TEXT       NOT NULL,
  model        text,                    -- which model served it, for observability
  generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   TEXT,             -- NULL = serve until replaced
  PRIMARY KEY (kind, subject)
);
CREATE INDEX IF NOT EXISTS precomputed_ai_kind_generated_idx
  ON precomputed_ai (kind, generated_at DESC);

-- ---------------------------------------------------------------------------
-- ticker_universe / ticker_cards — the full-universe signal layer.
--
-- The design in docs/max-coverage-simplest-path.md: coverage is expensive only
-- because the unit of coverage is an AI narrative. A *token card* — the
-- discretized tuple lib/grounding/taxonomy.ts already produces — costs no model
-- quota, so every ticker can carry a dated, source-traced, machine-rankable
-- card while the model is spent only on the top of the ranking.
--
-- Deliberately ONE card table, not the three tables an earlier draft proposed.
-- Ranking is a SQL ORDER BY over this table; no ranking endpoint is needed.

CREATE TABLE IF NOT EXISTS ticker_universe (
  ticker     text PRIMARY KEY,
  universe   text NOT NULL CHECK (universe IN ('etf', 'stock')),
  name       text,
  active     INTEGER NOT NULL DEFAULT true,
  added_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ticker_universe_active_idx
  ON ticker_universe (universe, ticker) WHERE active;

-- One card per (ticker, horizon): the taxonomy produces a distinct state for
-- each horizon, and both are cheap, so both are stored rather than picking one.
CREATE TABLE IF NOT EXISTS ticker_cards (
  ticker           text NOT NULL REFERENCES ticker_universe (ticker) ON DELETE CASCADE,
  horizon          text NOT NULL CHECK (horizon IN ('t1', 't2')),
  universe         text NOT NULL CHECK (universe IN ('etf', 'stock')),
  state_key        text NOT NULL,          -- toStateKey() — joins to grounding_pack
  taxonomy_version text NOT NULL,          -- TAXONOMY_VERSION at card time
  score            real NOT NULL,          -- deterministic, computed in code
  score_version    text NOT NULL,          -- CARD_SCORE_VERSION
  action           text NOT NULL CHECK (action IN ('BUY', 'HOLD', 'SELL')),
  tokens           TEXT NOT NULL,         -- toStateKeyParts() — the card itself
  numerics         TEXT NOT NULL DEFAULT '{}',  -- raw inputs, for audit
  data_quality     real NOT NULL DEFAULT 1.0,           -- gates the explain batch
  missing_fields   TEXT NOT NULL DEFAULT '[]',        -- prevents silent neutralization
  source           text NOT NULL,          -- 'gcp3' | 'modal-eod' | …
  source_run_id    text,
  bar_date         TEXT NOT NULL,
  computed_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- false = midday snapshot of a still-open session (partial daily bar). Existing
  -- rows are settled closes, hence the default. See shouldReplaceCard.
  is_final         INTEGER NOT NULL DEFAULT true,
  -- News-confluence parts (docs/fin-api-and-4th-aws-modal-pipeline.md §9). All
  -- NULL while the news weight is 0 (shadow), so existing cards are unchanged.
  confluence_technical double precision,
  news_score           double precision,
  news_vote            double precision,
  news_weight_version  text,
  -- The producer's own pre-compute timestamp, distinct from computed_at
  -- (portal write time). NULL for callers that don't send it. Used only to
  -- break an equal-quality partial-vs-partial tie in shouldReplaceCard /
  -- upsertCards by generation order instead of arrival order.
  observed_at          TEXT,
  PRIMARY KEY (ticker, horizon)
);
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)

-- The ranking index. Partial on quality because the top-N query never wants
-- low-quality rows, so they should not occupy the index at all.
CREATE INDEX IF NOT EXISTS ticker_cards_rank_idx
  ON ticker_cards (horizon, score DESC, computed_at DESC)
  WHERE data_quality >= 0.8;

-- The quiet payoff: joins straight to grounding_pack.state_key, giving every
-- ticker cited, corpus-grounded rules at Tier 0 for zero model calls.
CREATE INDEX IF NOT EXISTS ticker_cards_state_idx
  ON ticker_cards (taxonomy_version, state_key);

CREATE INDEX IF NOT EXISTS ticker_cards_freshness_idx
  ON ticker_cards (bar_date DESC, computed_at DESC);

-- ── Cookie / tracking consent (signed-in users) ─────────────────────────────
-- Append-only, one row per consent CHANGE (grant, withdraw, version bump, an
-- automatic GPC/DNT opt-out). Never UPDATE a row. Regulators ask for the
-- history, not just the current value — getLatestConsentRecord() reads the
-- newest row; the privacy export ships the whole trail.
--
-- The `nu_consent` first-party cookie is the fast path and the only store for
-- signed-out visitors (lib/shared/consent.ts). This table makes a signed-in
-- user's choice survive a cookie clear and follow the account to gcp3-mobile.
-- `record` is the full serialized ConsentRecord (v, choices, source, ts) so a
-- CONSENT_VERSION bump can be reconstructed exactly as it was stored.

CREATE TABLE IF NOT EXISTS consent_records (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         text        NOT NULL,      -- Clerk userId
  consent_version text        NOT NULL,      -- CONSENT_VERSION at write time
  source          text        NOT NULL,      -- banner_accept_all | banner_reject_all | preferences | gpc | dnt | default
  preferences     INTEGER     NOT NULL,
  analytics       INTEGER     NOT NULL,
  marketing       INTEGER     NOT NULL,
  record          TEXT       NOT NULL,      -- full serialized ConsentRecord
  user_agent      text,
  ip              TEXT,                       -- coarse; for the audit trail only
  created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS consent_records_user_idx
  ON consent_records (user_id, created_at DESC);

-- ── Express legal consent at sign-up (ToS + Privacy Policy) ─────────────────
-- Phase 1.4 of docs/todo-auth-cookies-tracking.md. A bare INTEGER is not
-- evidence of consent; a versioned, timestamped, per-document record is.
-- One row per (user, document, version) accepted. `doc_version` lets a
-- material policy change trigger a re-prompt without losing the prior record.

CREATE TABLE IF NOT EXISTS legal_consent_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      text        NOT NULL,         -- Clerk userId
  doc          text        NOT NULL CHECK (doc IN ('tos', 'privacy')),
  doc_version  text        NOT NULL,
  accepted_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ip           TEXT,
  user_agent   text,
  surface      text                           -- 'web' | 'mobile'
);
CREATE UNIQUE INDEX IF NOT EXISTS legal_consent_events_uniq_idx
  ON legal_consent_events (user_id, doc, doc_version);
-- ── Data-subject request ledger (statutory clock) ──────────────────────────
-- Phase 6 of docs/todo-auth-cookies-tracking.md. Every DSAR the privacy
-- endpoints handle (access/export, erasure, rectification) writes one row here
-- at receipt. Purpose: prove the statutory response clock — GDPR Art. 12(3)
-- is 30 days, CCPA is 45 days — was met, by having `received_at` and `due_at`
-- on record. Append-mostly: `status` and `resolved_at` are the only columns
-- ever updated, when a request that needs follow-up (rectification) completes.
-- Kept intentionally outside the erasure cascade in app/api/privacy/delete —
-- the ledger of "this user asked to be deleted on TEXT" must survive the
-- deletion it records (it holds no personal data beyond the Clerk userId).

CREATE TABLE IF NOT EXISTS privacy_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      text        NOT NULL,          -- Clerk userId
  kind         text        NOT NULL CHECK (kind IN ('export', 'delete', 'rectify')),
  status       text        NOT NULL DEFAULT 'received'
                 CHECK (status IN ('received', 'fulfilled', 'in_progress', 'rejected')),
  details      TEXT,                          -- e.g. rectify: which field, requested value
  received_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  due_at       TEXT NOT NULL,           -- received_at + statutory window
  resolved_at  TEXT,
  ip           TEXT,
  user_agent   text
);
CREATE INDEX IF NOT EXISTS privacy_requests_user_idx
  ON privacy_requests (user_id, received_at DESC);
CREATE INDEX IF NOT EXISTS privacy_requests_open_idx
  ON privacy_requests (due_at)
  WHERE status IN ('received', 'in_progress');

-- ── First-party acquisition attribution ───────────────────────────────────
-- Phase 4.1 of docs/todo-auth-cookies-tracking.md. One row per user, written
-- once at first authenticated load. First-touch is recovered from the
-- `nu_attrib` cookie set on the anonymous landing visit; last-touch is the
-- visit during which they signed in. Entirely first-party (UTM params, gclid/
-- fbclid, referrer) — no third-party pixel — so it sits under `analytics`
-- consent, never `marketing`. Lets CAC be computed per channel with nothing
-- shared with an ad platform.

CREATE TABLE IF NOT EXISTS user_attribution (
  user_id      text        PRIMARY KEY,       -- Clerk userId; one row per user
  first_touch  TEXT,                          -- serialized AttributionTouch
  last_touch   TEXT,
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ── Followed-tickers benchmark / eval harness ─────────────────────────────
-- docs/tickers-followed.md. A frozen monthly cohort of the app's own strongest
-- directional calls, scored against realized prices across seven horizons and
-- graded for reasoning quality by an LLM judge. The markdown tables in that
-- doc are a rendering of these tables, never the store.

-- One row per pick per cohort. Written once at selection, never updated
-- (except dropped_at/drop_reason on a delisting/halt). Any retroactive edit to
-- entry_price/direction/invalidation voids the pick — see the doc's benchmark
-- integrity rules.
CREATE TABLE IF NOT EXISTS followed_ticker_picks (
  id              TEXT PRIMARY KEY,
  cohort_month    TEXT        NOT NULL,       -- first of the selection month
  ticker          text        NOT NULL,
  direction       text        NOT NULL CHECK (direction IN ('bull', 'bear')),
  entry_price     numeric     NOT NULL,
  price_source    text,                       -- live_prices | alpaca_iex | alpaca_daily_bar | daily_bars
  strength        real,
  signal_category text,
  invalidation    text,                       -- from the council verdict
  confidence      text CHECK (confidence IS NULL OR confidence IN ('low', 'medium', 'high')),
  selected_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dropped_at      TEXT,                -- delisting/halt only
  drop_reason     text,
  UNIQUE (cohort_month, ticker)
);
CREATE INDEX IF NOT EXISTS followed_ticker_picks_cohort_idx
  ON followed_ticker_picks (cohort_month DESC);

-- Daily append. The price series outcome scoring reads. One row per pick per
-- trading day. A gap here makes every horizon crossing it unresolvable, so the
-- daily tracking run treats a missed write as a hard failure.
CREATE TABLE IF NOT EXISTS followed_ticker_observations (
  pick_id       TEXT        NOT NULL REFERENCES followed_ticker_picks(id) ON DELETE CASCADE,
  observed_on   TEXT        NOT NULL,
  close_price   numeric     NOT NULL,
  price_source  text,                         -- live_prices | alpaca_iex | alpaca_daily_bar | daily_bars
  signal_dir    text,                         -- today's direction, for days_held
  backtest_rate real,
  council_json  TEXT,                        -- the structured verdict, verbatim
  PRIMARY KEY (pick_id, observed_on)
);

-- One row per pick per horizon, written when that horizon resolves. Every
-- horizon writes once, except `ytd`, which re-resolves daily until Dec 31 and
-- carries the as-of TEXT in resolved_on.
CREATE TABLE IF NOT EXISTS followed_ticker_scores (
  pick_id       TEXT        NOT NULL REFERENCES followed_ticker_picks(id) ON DELETE CASCADE,
  horizon       text        NOT NULL,          -- d1|w1|m1|m3|m6|ytd|y1
  resolved_on   TEXT        NOT NULL,
  exit_price    numeric,
  return_pct    real,
  directional   real,                          -- sign-corrected for direction
  outcome       text        NOT NULL CHECK (outcome IN ('hit', 'miss', 'flat', 'void')),
  judge_score   int,                           -- 0-10, null until judged
  judge_detail  TEXT,                         -- per-criterion scores + justifications
  judge_version text,
  PRIMARY KEY (pick_id, horizon)
);
CREATE INDEX IF NOT EXISTS followed_ticker_scores_horizon_idx
  ON followed_ticker_scores (horizon, resolved_on DESC);
-- Where entry_price / close_price came from: live_prices | alpaca_iex | alpaca_daily_bar | daily_bars.
-- Null on rows written before the fallback chain existed.
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)

-- ── Per-run log of every model-calling pipeline (docs/model-usage/) ──────────
-- One append-only row per invocation of a pipeline route that spends model
-- quota (followed-tickers, followed-tickers-judge, precompute-ai). Answers
-- "which models actually ran, on what, and how well" rolled up by day / week /
-- month — scripts/model-usage-report.mjs reads this table and writes the dated
-- markdown in docs/model-usage/. Nothing in the request path reads it back, so
-- a failed insert is logged and swallowed: losing an audit row must never fail
-- a pipeline run.
--
--   models  — { "<model id>": { calls, empty, fallbacks, avgLatencyMs } }
--             `fallbacks` counts calls the seat's primary lost, so the chain
--             served; `empty` counts HTTP-200-but-no-content completions.
--   items   — compact per-unit list: [{ subject, seat, model, outcome }]
--             outcome ∈ ok | empty | fail | skip
--   summary — pipeline-specific totals (cohortSize, missedObservations,
--             degraded, generated, goldAgreement, verdictsGraded, …)
CREATE TABLE IF NOT EXISTS pipeline_run_log (
  -- id is always supplied by logPipelineRun() (randomUUID) so the row is valid
  -- on SQLite too, where the generated schema drops the default. NOT NULL is
  -- placed after the default so gen-sqlite-schema.mjs's rewrite rule still
  -- matches and yields `id TEXT PRIMARY KEY NOT NULL`.
  id          TEXT PRIMARY KEY NOT NULL,
  pipeline    text        NOT NULL,   -- followed-tickers | followed-tickers-judge | precompute-ai
  run_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dry_run     INTEGER     NOT NULL DEFAULT false,
  session     text,                   -- optional caller-supplied run id
  items_total int         NOT NULL DEFAULT 0,   -- signals / tickers / subjects seen
  items_ai    int         NOT NULL DEFAULT 0,   -- of those, how many spent a model call
  models      TEXT       NOT NULL DEFAULT '{}',
  items       TEXT       NOT NULL DEFAULT '[]',
  summary     TEXT       NOT NULL DEFAULT '{}',
  -- Design 1 (docs/modal-pipeline-status.md): every pipeline reports coverage,
  -- not just crash/no-crash. `status` is computed by lib/shared/run-status.ts;
  -- `coverage` is `{ expected, filled, missing: [..<=50 symbols], missing_count,
  -- stale_count }`.
  host        text,                  -- 'gha' | 'modal' | 'gcp' | 'local'
  status      text,                  -- 'ok' | 'degraded' | 'partial' | 'fail'
  coverage    TEXT       NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS pipeline_run_log_at_idx
  ON pipeline_run_log (run_at DESC);
CREATE INDEX IF NOT EXISTS pipeline_run_log_pipeline_idx
  ON pipeline_run_log (pipeline, run_at DESC);

-- Idempotent adds for deployments created before these columns existed.
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)

-- ── Council paper portfolios (docs/council-paper-portfolios.md) ─────────────
-- Eight simulated $10,000 accounts — one per council seat (T1/T2/RISK/MACRO/
-- QUANT/CHAIR) plus two baselines (equal-weight `equal`, buy-and-hold `spy`,
-- which actually holds IVV — see the doc's §2.1). No real money, no broker,
-- ever; every rendered surface carries lib/disclaimer.ts's disclaimer.
-- `paper_runs` is declared before `paper_orders` because the latter's
-- `run_id` references it.

-- One row per simulated account. Eight rows, ever.
CREATE TABLE IF NOT EXISTS paper_accounts (
  account        text        PRIMARY KEY,       -- t1|t2|risk|macro|quant|chair|equal|spy
  seat           text,                          -- CouncilSeat, null for the two controls
  label          text        NOT NULL,
  policy_version text        NOT NULL,          -- PAPER_POLICY_VERSION at seed
  starting_cash  numeric     NOT NULL,
  cash           numeric     NOT NULL,
  seeded_on      TEXT        NOT NULL,
  active         INTEGER     NOT NULL DEFAULT true,
  updated_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- One row per run attempt, per account. The idempotency key on
-- (account, trade_date, slot) is the single most important correctness
-- property of the whole system — a retried cron, a double-fired schedule, or
-- a manual rerun of a slot that already ran must return the existing row,
-- never produce a second set of fills.
CREATE TABLE IF NOT EXISTS paper_runs (
  id             TEXT PRIMARY KEY,
  account        text        NOT NULL REFERENCES paper_accounts (account) ON DELETE CASCADE,
  trade_date     TEXT        NOT NULL,
  slot           text        NOT NULL CHECK (slot IN ('preopen', 'midday', 'preclose', 'settle')),
  status         text        NOT NULL CHECK (status IN ('ok', 'skipped', 'degraded', 'failed')),
  skip_reason    text,
  candidates_n   int,
  orders_n       int,
  model_calls    int         NOT NULL DEFAULT 0,
  policy_version text        NOT NULL,
  detail         TEXT       NOT NULL DEFAULT '{}',
  started_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at    TEXT,
  UNIQUE (account, trade_date, slot)
);

-- The chosen candidate pool, seeded from the design doc's §2.1 and never
-- derived at runtime. 75 rows per seat (x6), 50 for `equal`, 1 for `spy` ->
-- 501 rows at v1 (the design doc's own "526" arithmetic doesn't sum;
-- verified against scripts/seed-paper-portfolios.mjs's actual output).
-- Versioned, never edited in place: a change writes new rows with
-- a bumped watchlist_version and leaves the old rows active = false, so a NAV
-- series can always be read against the pool that produced it.
CREATE TABLE IF NOT EXISTS paper_watchlists (
  account           text        NOT NULL REFERENCES paper_accounts (account) ON DELETE CASCADE,
  ticker            text        NOT NULL REFERENCES ticker_universe (ticker),
  watchlist_version int         NOT NULL,
  in_seed_book      INTEGER     NOT NULL DEFAULT false,  -- true for the Core 50
  active            INTEGER     NOT NULL DEFAULT true,   -- false = no new buys
  deactivated_at    TEXT,
  drop_reason       text,                                -- delisted|universe_drop|policy
  added_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account, ticker, watchlist_version)
);
CREATE INDEX IF NOT EXISTS paper_watchlists_active_idx
  ON paper_watchlists (account, ticker) WHERE active;

-- Current book. One row per (account, ticker). Deleted on full exit.
CREATE TABLE IF NOT EXISTS paper_positions (
  account       text        NOT NULL REFERENCES paper_accounts (account) ON DELETE CASCADE,
  ticker        text        NOT NULL,
  quantity      numeric     NOT NULL CHECK (quantity > 0),
  avg_cost      numeric     NOT NULL,
  opened_at     TEXT NOT NULL,
  last_trade_at TEXT NOT NULL,
  runs_held     int         NOT NULL DEFAULT 0,   -- enforces min holding period
  high_water    numeric     NOT NULL,              -- enforces trailing stops
  thesis        text,                              -- the seat's own words, <=200 chars
  invalidation  text,                              -- carried from the council verdict
  stop_price    numeric,                           -- engine account: level stop from the hit
  target_price  numeric,                           -- engine account: leg-high target
  exit_by       TEXT,                              -- engine account: time exit
  engine_hit_id TEXT,                              -- engine account: the hit that opened it
  PRIMARY KEY (account, ticker)
);

-- Idempotent adds for deployments created before the engine account existed.
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)

-- Append-only. The audit trail. Never updated, never deleted; a correction is
-- a new compensating row.
CREATE TABLE IF NOT EXISTS paper_orders (
  id           TEXT PRIMARY KEY,
  run_id       TEXT        NOT NULL REFERENCES paper_runs (id) ON DELETE CASCADE,
  account      text        NOT NULL REFERENCES paper_accounts (account) ON DELETE CASCADE,
  ticker       text        NOT NULL,
  side         text        NOT NULL CHECK (side IN ('buy', 'sell')),
  quantity     numeric     NOT NULL CHECK (quantity > 0),
  ref_price    numeric     NOT NULL,
  fill_price   numeric     NOT NULL,              -- ref +/- slippage
  slippage_bps real        NOT NULL,
  notional     numeric     NOT NULL,
  realized_pnl numeric,                            -- sells only
  reason       text        NOT NULL,               -- score_entry|score_exit|stop|
                                                    -- invalidation|rebalance|seat_veto|
                                                    -- seat_downsize|cap_clip|void
  decided_by   text        NOT NULL CHECK (decided_by IN ('rule', 'model')),
  model        text,                                -- when decided_by='model'
  card_score   real,
  engine_hit_id TEXT,                              -- engine account: the hit behind the order
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
CREATE INDEX IF NOT EXISTS paper_orders_account_idx
  ON paper_orders (account, created_at DESC);

-- A buy against a ticker outside the account's own watchlist is a bug, not a
-- policy decision (docs/council-paper-portfolios.md §2.1). A CHECK cannot
-- reach another table, so the guard is this trigger: BEFORE INSERT, a 'buy'
-- whose (account, ticker) has no active paper_watchlists row raises. Sells are
-- always permitted — a forced exit on a deactivated name is exactly the case
-- that must still get through.
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)

-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)

-- Mark-to-market, one row per (account, TEXT, slot). The performance series.
CREATE TABLE IF NOT EXISTS paper_nav (
  account      text    NOT NULL REFERENCES paper_accounts (account) ON DELETE CASCADE,
  trade_date   TEXT    NOT NULL,
  slot         text    NOT NULL CHECK (slot IN ('preopen', 'midday', 'preclose', 'settle')),
  cash         numeric NOT NULL,
  positions_mv numeric NOT NULL,
  nav          numeric NOT NULL,
  day_return   real,
  total_return real,
  positions_n  int     NOT NULL,
  turnover     numeric NOT NULL DEFAULT 0,
  PRIMARY KEY (account, trade_date, slot)
);

-- paper_journal (docs/paper-trading-v3.md §4.3/§4.4, PR F) — one settle-slot
-- diary per account per day, plus CHAIR's weekly letter. Written by facts
-- computed deterministically from paper_runs/paper_orders/paper_nav; the
-- model only supplies `body`'s prose, and only from those facts (§4.3's
-- "number lint": nothing in `body` may cite a number that isn't in `facts`).
-- `body` is NULL when the lint fails, and the page falls back to rendering
-- `facts` directly rather than showing an unverified number.
--
-- NOT YET WRITTEN TO IN PRODUCTION as of this migration: the automation that
-- calls a model and populates this table (§4.3/§4.4) is scoped but not
-- shipped in this PR — see scripts/paper-sim.ts --prompt=diary for the
-- interim, manual way to produce the same facts bundle today. This table
-- exists now so that follow-up can land as an additive PR against a schema
-- that already has it, rather than bundling a schema change with the
-- automation itself.
CREATE TABLE IF NOT EXISTS paper_journal (
  id           TEXT PRIMARY KEY,
  account      text        NOT NULL REFERENCES paper_accounts (account) ON DELETE CASCADE,
  trade_date   TEXT        NOT NULL,
  kind         text        NOT NULL CHECK (kind IN ('diary', 'weekly_letter')),
  facts        TEXT       NOT NULL,             -- the deterministic numbers `body` may cite
  body         text,                              -- the model's prose; NULL if the number lint failed
  model        text,                              -- which model wrote `body`, null if lint failed before storage
  lint_failed  INTEGER     NOT NULL DEFAULT false,
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- One diary per account per day; CHAIR's weekly_letter also keys off
  -- trade_date (the settle trade_date it was written on), so the same uniqueness
  -- shape covers both kinds without a separate table.
  UNIQUE (account, trade_date, kind)
);
CREATE INDEX IF NOT EXISTS idx_paper_journal_account_date ON paper_journal (account, trade_date DESC);

-- ── Signal engine (lib/engine; homebase harness/CLOUD-ENGINE.md Phase 1) ────
-- Written only by /api/pipeline/daily-bars, /api/pipeline/engine-run and
-- /api/pipeline/engine-label. In `shadow` mode nothing user-facing reads the
-- engine_* tables; they exist to be compared against signals-app first.

-- Daily OHLCV, kept instead of discarded after each hydration run. No FK to
-- ticker_universe on purpose: a delisted ticker's history stays (survivorship
-- bias is worse than a few orphan rows). `feed` is part of the key because
-- IEX and consolidated volume differ by an order of magnitude and must never
-- be mixed inside one series.
CREATE TABLE IF NOT EXISTS daily_bars (
  ticker     text             NOT NULL,
  bar_date   TEXT             NOT NULL,
  open       double precision NOT NULL,
  high       double precision NOT NULL,
  low        double precision NOT NULL,
  close      double precision NOT NULL,
  volume     double precision NOT NULL,
  feed       text             NOT NULL,   -- iex | sip
  adjustment text             NOT NULL,   -- split | all | raw
  source     text             NOT NULL,   -- alpaca | …
  fetched_at TEXT      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ticker, feed, bar_date)
);
CREATE INDEX IF NOT EXISTS daily_bars_date_idx ON daily_bars (bar_date DESC);

-- One row per engine run; chunked route calls add to the same row.
CREATE TABLE IF NOT EXISTS engine_runs (
  id              text        PRIMARY KEY,
  code_version    text        NOT NULL,
  mode            text        NOT NULL CHECK (mode IN ('shadow', 'live')),
  feed            text        NOT NULL,
  bar_date        TEXT,
  tickers_ok      int         NOT NULL DEFAULT 0,
  tickers_skipped int         NOT NULL DEFAULT 0,
  tickers_failed  int         NOT NULL DEFAULT 0,
  degraded_n      int         NOT NULL DEFAULT 0,
  hits_n          int         NOT NULL DEFAULT 0,
  llm_calls       int         NOT NULL DEFAULT 0,
  detail          TEXT       NOT NULL DEFAULT '{}',
  started_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- The fib ladder per ticker per bar: legs, levels, zones and the nearest
-- support/resistance. `levels` uses the FibLevel shape in
-- lib/shared/fib-levels.ts so the existing ladder UI can render it unchanged.
CREATE TABLE IF NOT EXISTS engine_structure (
  ticker             text             NOT NULL,
  bar_date           TEXT             NOT NULL,
  code_version       text             NOT NULL,
  close              double precision NOT NULL,
  atr                double precision,
  legs               TEXT            NOT NULL DEFAULT '[]',
  levels             TEXT            NOT NULL DEFAULT '[]',
  zones              TEXT            NOT NULL DEFAULT '[]',
  nearest_support    double precision,
  nearest_resistance double precision,
  swing_anchor       text,            -- confirmed_pivots | null when no leg
  swing_direction    text,            -- up | down
  run_id             text,
  computed_at        TEXT      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ticker, bar_date, code_version)
);
CREATE INDEX IF NOT EXISTS engine_structure_latest_idx
  ON engine_structure (ticker, bar_date DESC);

-- Raw detector output, default and experimental, with every lever value the
-- research loop needs in `features` (FIBONACCI.md §11.12), so a lever can be
-- measured later without recomputing history.
CREATE TABLE IF NOT EXISTS engine_detector_hits (
  id           TEXT        NOT NULL,
  ticker       text        NOT NULL,
  bar_date     TEXT        NOT NULL,
  detector     text        NOT NULL,
  signal       text        NOT NULL,
  category     text        NOT NULL,
  strength     text        NOT NULL,
  description  text        NOT NULL,
  experimental INTEGER     NOT NULL,
  features     TEXT       NOT NULL DEFAULT '{}',
  code_version text        NOT NULL,
  run_id       text,
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ticker, bar_date, detector, signal, code_version),
  UNIQUE (id)
);
CREATE INDEX IF NOT EXISTS engine_detector_hits_date_idx
  ON engine_detector_hits (bar_date DESC, detector);

-- Outcomes, written once each hit's horizon has passed. `outcome` is the
-- triple barrier (stop / target / time) when the hit defines a stop and a
-- target; `hit` is direction-correct at the horizon close either way.
CREATE TABLE IF NOT EXISTS engine_forward_returns (
  hit_id       TEXT             NOT NULL,
  horizon_days int              NOT NULL,
  pct_return   double precision NOT NULL,
  hit          INTEGER          NOT NULL,
  outcome      text,            -- target | stop | time
  r_multiple   double precision,
  labeled_at   TEXT      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (hit_id, horizon_days)
);

-- ── 4th pipeline (nwf4): Alpaca news, scores, outcomes, weights ─────────────
-- docs/fin-api-and-4th-aws-modal-pipeline.md §9. Written by the Modal app in
-- deploy/aws-modal-news/. Every row that a metric is computed from lives here;
-- DynamoDB holds only cursors, dedupe keys, caches and budgets.
CREATE TABLE IF NOT EXISTS news_articles (
  article_id     INTEGER PRIMARY KEY,                 -- Alpaca news id
  provider       text NOT NULL DEFAULT 'alpaca',
  source         text NOT NULL,
  author         text,
  headline       text NOT NULL,
  summary        text,                               -- <= 600 chars
  url            text,
  created_at     TEXT NOT NULL,               -- point-in-time anchor
  updated_at     TEXT NOT NULL,
  ingested_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  simhash        INTEGER NOT NULL,
  corroborated   INTEGER NOT NULL DEFAULT false,
  -- Phase N1 backfill provenance (§10.2.3). Live rows are 'live'/NULL, so a
  -- fresh install and a migrated pre-N1 install read identically.
  ingest_mode     text NOT NULL DEFAULT 'live' CHECK (ingest_mode IN ('live','backfill')),
  backfill_run_id text
);
CREATE INDEX IF NOT EXISTS news_articles_created_idx ON news_articles (created_at DESC);

CREATE TABLE IF NOT EXISTS news_article_symbols (
  article_id     INTEGER NOT NULL REFERENCES news_articles(article_id) ON DELETE CASCADE,
  ticker         text   NOT NULL,
  symbols_count  int    NOT NULL,
  relevance      double precision NOT NULL,
  story_id       text   NOT NULL,                    -- cluster id per ticker
  novelty        double precision NOT NULL,
  PRIMARY KEY (article_id, ticker)
);
CREATE INDEX IF NOT EXISTS news_article_symbols_ticker_idx ON news_article_symbols (ticker, article_id);

CREATE TABLE IF NOT EXISTS news_article_scores (
  article_id     INTEGER NOT NULL REFERENCES news_articles(article_id) ON DELETE CASCADE,
  scorer         text   NOT NULL,                    -- lexicon_lm_v1 | finbert_v1 | llm_v1 | ensemble_vN
  polarity       double precision NOT NULL CHECK (polarity BETWEEN -1 AND 1),
  confidence     double precision NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  event_type     text,
  model_id       text,
  scored_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (article_id, scorer)
);

CREATE TABLE IF NOT EXISTS news_ticker_scores (
  ticker          text NOT NULL,
  session_date    TEXT NOT NULL,
  scorer_version  text NOT NULL,
  cutoff_at       TEXT NOT NULL,
  news_score      double precision,                  -- NULL = absent
  news_state      text NOT NULL CHECK (news_state IN ('absent','neutral','bullish','bearish')),
  n_articles      int  NOT NULL,
  n_stories       int  NOT NULL,
  volume_z        double precision,
  top_event       text,
  top_article_id  INTEGER,
  components      TEXT NOT NULL DEFAULT '{}',
  computed_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Phase N1 backfill provenance (§10.2.3), same as news_articles above.
  ingest_mode            text NOT NULL DEFAULT 'live',
  backfill_run_id        text,
  max_article_created_at TEXT,  -- point-in-time proof
  warmup                 INTEGER NOT NULL DEFAULT false,
  PRIMARY KEY (ticker, session_date, scorer_version)
);

CREATE TABLE IF NOT EXISTS news_score_outcomes (
  ticker          text NOT NULL,
  session_date    TEXT NOT NULL,
  scorer_version  text NOT NULL,
  horizon_days    int  NOT NULL,
  ret             double precision NOT NULL,
  benchmark       text NOT NULL,
  abn_ret         double precision NOT NULL,
  hit             INTEGER,                           -- NULL inside the neutral band
  labeled_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Phase N1 backfill provenance (§10.2.3/§10.2.7). `split` is NULL for every
  -- live-labeled row (a live session has no "holdout" — it's always in the
  -- future of everything that came before it); only backfill rows set it.
  split           text CHECK (split IN ('fit','embargo','holdout','live')),
  bar_feed        text,       -- must be 'sip' once set
  exit_bar_date   TEXT,       -- the D+h bar actually used
  PRIMARY KEY (ticker, session_date, scorer_version, horizon_days)
);

CREATE TABLE IF NOT EXISTS news_accuracy (
  computed_on     TEXT NOT NULL,
  scorer_version  text NOT NULL,
  horizon_days    int  NOT NULL,
  window_sessions int  NOT NULL,
  slice_kind      text NOT NULL,                     -- all | scorer | event_type | source | asset_type | volume_z
  slice_value     text NOT NULL,
  n_obs           int  NOT NULL,
  coverage        double precision,
  hit_rate        double precision,
  hit_rate_lo     double precision,
  hit_rate_hi     double precision,
  rank_ic         double precision,
  ic_tstat        double precision,
  icir            double precision,
  decile_spread   double precision,
  monotonicity    double precision,
  brier           double precision,
  delta_ic        double precision,
  PRIMARY KEY (computed_on, scorer_version, horizon_days, window_sessions, slice_kind, slice_value)
);

-- Append-only. The active weight is the latest row by effective_from.
CREATE TABLE IF NOT EXISTS confluence_news_weights (
  weight_version  text PRIMARY KEY,                  -- e.g. nw-2026-10-17-1
  effective_from  TEXT NOT NULL,
  status          text NOT NULL CHECK (status IN ('shadow','active','demoted','override')),
  weight          double precision NOT NULL CHECK (weight BETWEEN 0 AND 1),
  scorer_version  text NOT NULL,
  metrics         TEXT NOT NULL,                    -- snapshot that justified the decision
  decided_by      text NOT NULL,                     -- 'evaluator' | admin user id
  created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Phase N1 history backfill (docs/fin-api-and-4th-aws-modal-pipeline.md
-- §10.2.3). New tables, so no live-table confirmation gate; the provenance
-- columns below are additive and default to 'live'/false so every row
-- written before this migration reads as exactly what it was.

CREATE TABLE IF NOT EXISTS news_backfill_runs (
  run_id            text PRIMARY KEY,                 -- e.g. bf-2026-10-12-01
  window_start      TEXT NOT NULL,                    -- first news day (session start - 72h)
  window_end        TEXT NOT NULL,                    -- last complete session
  git_sha           text NOT NULL,                    -- nwf4 commit that ran it
  scorer_version    text NOT NULL,
  finbert_revision  text NOT NULL,                     -- Hugging Face commit hash, pinned
  lexicon_version   text NOT NULL,                     -- Loughran-McDonald file + sha256
  params            TEXT NOT NULL,                    -- lanes, caps, split fractions, embargo
  status            text NOT NULL CHECK (status IN ('running','reconciling','sealed','failed','purged')),
  started_at        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sealed_at         TEXT
);

CREATE TABLE IF NOT EXISTS news_backfill_shards (
  run_id            text NOT NULL REFERENCES news_backfill_runs(run_id),
  stage             text NOT NULL CHECK (stage IN ('B0','B1','B2','B3','B4','B5','B6','B7')),
  shard             text NOT NULL,                     -- 'YYYY-MM', or 'all' for single-shard stages
  status            text NOT NULL CHECK (status IN ('pending','running','done','failed')),
  attempts          int  NOT NULL DEFAULT 0,
  cursor_created_at TEXT,                       -- resume point (B2)
  cursor_article_id INTEGER,
  rows_in           INTEGER,
  rows_out          INTEGER,
  checksum          text,                               -- sha256 over sorted natural keys written
  detail            TEXT NOT NULL DEFAULT '{}', -- census counts, unmatched symbols, warnings
  error             text,
  heartbeat_at      TEXT,
  updated_at        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (run_id, stage, shard)
);

-- Provenance on the data tables. Live rows use 'live' and NULL, unaffected.
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)  -- PIT proof
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)           -- must be 'sip'
-- (dropped for SQLite: no equivalent construct — see gen-sqlite-schema.mjs)      -- the D+h bar used
