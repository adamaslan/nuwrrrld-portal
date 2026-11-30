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
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  period_label text,
  payload      jsonb       NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  -- Present in the live database since before this file declared the table
  -- (see docs/nuwrrrld-portal-import/portal-10x-council-db-local.md: "already
  -- exists; keep as the global-cache table"). Because this block is a CREATE
  -- TABLE IF NOT EXISTS, it never rewrote the pre-existing table, so the
  -- declaration silently diverged from production. Nothing in this repo writes
  -- created_at -- the DEFAULT populates it -- but it is NOT NULL and holds real
  -- data, so it must be declared here or the SQLite mirror omits it and
  -- scripts/backup-to-sqlite.mjs refuses to ship a lossy snapshot.
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS signal_digest_cache_generated_at_idx
  ON signal_digest_cache (generated_at DESC);

-- Per-user digest cache (was the `userCache` Map).
CREATE TABLE IF NOT EXISTS user_digest_cache (
  user_id    text PRIMARY KEY,          -- Clerk userId
  payload    jsonb       NOT NULL,
  expires_at timestamptz NOT NULL
);

-- ── AI Council (Workstream 2) ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS council_sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    text        NOT NULL,      -- Clerk userId
  topic      text        NOT NULL,      -- ticker or free-form question
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS council_sessions_user_idx
  ON council_sessions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS council_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid        NOT NULL REFERENCES council_sessions(id) ON DELETE CASCADE,
  seat       text        NOT NULL,      -- T1 | T2 | RISK | MACRO | QUANT | CHAIR
  round      int         NOT NULL DEFAULT 1,
  role       text        NOT NULL,      -- 'answer' | 'critique' | 'synthesis'
  model      text        NOT NULL,      -- which model actually served it
  content    text        NOT NULL,
  latency_ms int,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS council_messages_session_idx
  ON council_messages (session_id, round);

CREATE TABLE IF NOT EXISTS council_verdicts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id   uuid        NOT NULL REFERENCES council_sessions(id) ON DELETE CASCADE,
  ticker       text,
  direction    text,                    -- bullish | bearish | neutral
  confidence   text,                    -- low | medium | high
  horizon      text,                    -- e.g. '1-5d', '6-12m'
  invalidation text,
  created_at   timestamptz NOT NULL DEFAULT now()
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
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticker, bucket_kind, bucket_key)
);

-- ── Daily council-deliberation quota (WS2.6 cost control) ────────────────────

CREATE TABLE IF NOT EXISTS council_usage (
  user_id      text NOT NULL,
  usage_date   date NOT NULL,
  deliberations int NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, usage_date)
);

-- ── Watchlist persistence (audit 2026-07-15: replaces the in-memory Map in
--    lib/watchlist-store.ts — every deploy previously wiped every user's list) ──

CREATE TABLE IF NOT EXISTS watchlist_items (
  user_id  text        NOT NULL,      -- Clerk userId
  ticker   text        NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, ticker)
);
CREATE INDEX IF NOT EXISTS watchlist_items_user_idx ON watchlist_items (user_id);

-- ── Pending-signal queue (closes the "add stock → cache → run signals" loop:
--    a watchlist add enqueues here; an external scheduled job — Modal/Zo cron,
--    outside this repo — drains it via POST /api/signals/drain) ─────────────

CREATE TABLE IF NOT EXISTS pending_signals (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticker         text        NOT NULL,
  requested_by   text        NOT NULL,   -- Clerk userId that triggered this
  status         text        NOT NULL DEFAULT 'pending',  -- pending | processing | done | error
  attempts       int         NOT NULL DEFAULT 0,          -- failed drain attempts (retry cap)
  next_attempt_at timestamptz NOT NULL DEFAULT now(),     -- earliest a drain may (re)claim this row (backoff)
  claimed_at     timestamptz,                             -- when the current drain leased it (stale-lease recovery)
  error          text,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  processed_at   timestamptz
);
-- Idempotent adds for deployments created before these columns existed.
ALTER TABLE pending_signals ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0;
ALTER TABLE pending_signals ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE pending_signals ADD COLUMN IF NOT EXISTS claimed_at timestamptz;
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
  payload      jsonb       NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now()
);

-- Real-time last price, pushed by the Finnhub WebSocket tier (an external Modal
-- worker in homebase/modal_finnhub_ws.py) via POST /api/signals/live. This is
-- the low-latency "quote" lane that sits in front of the slower signal cache.
CREATE TABLE IF NOT EXISTS live_prices (
  ticker     text        PRIMARY KEY,
  price      numeric     NOT NULL,
  volume     bigint,
  traded_at  timestamptz NOT NULL,          -- exchange trade timestamp (from Finnhub)
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ── Nu AI daily token budget (audit 2026-07-15: replaces the in-memory Map in
--    app/api/nuai/route.ts — budget previously reset on every cold start) ────

CREATE TABLE IF NOT EXISTS nuai_usage (
  user_id    text NOT NULL,
  usage_date date NOT NULL,
  tokens     int  NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, usage_date)
);

-- ── Hold/Fold verdict cache (audit 2026-07-15: replaces the in-memory `cached`
--    module variable in app/api/holdfold/route.ts) ───────────────────────────

CREATE TABLE IF NOT EXISTS holdfold_cache (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payload      jsonb       NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now()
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
CREATE OR REPLACE FUNCTION immutable_corpus_tsvector(text, text[]) RETURNS tsvector AS $$
  SELECT to_tsvector('english', $1 || ' ' || array_to_string($2, ' '))
$$ LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE;

-- The curated trading-doc corpus, chunked the same way ai-text-opt-1024's
-- ingest.py did (file-aware: prose vs. Q&A), now living in this repo's
-- corpus/ directory instead of a separate ChromaDB-backed service.
CREATE TABLE IF NOT EXISTS corpus_chunks (
  chunk_id      text        PRIMARY KEY,
  source_file   text        NOT NULL,
  trader_filter text,                       -- 'T1' | 'T2' | null (applies to both)
  tags          text[]      NOT NULL DEFAULT '{}',
  body          text        NOT NULL,
  search_terms  text[]      NOT NULL DEFAULT '{}', -- doc2query: questions this chunk answers + synonyms
  content_hash  text,                       -- sha1(body); set only after a successful extraction
  taxonomy_version text,                    -- taxonomy the chunk was last extracted under
  tsv           tsvector GENERATED ALWAYS AS (
                  immutable_corpus_tsvector(body, search_terms)
                ) STORED,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS corpus_chunks_tsv_idx
  ON corpus_chunks USING GIN (tsv);
CREATE INDEX IF NOT EXISTS corpus_chunks_trader_filter_idx
  ON corpus_chunks (trader_filter);
-- Incremental compile: a chunk is re-extracted only when its content hash or
-- the taxonomy version changes (scripts/compile_grounding_pack.mjs). The
-- ALTERs migrate databases created before those columns existed.
ALTER TABLE corpus_chunks ADD COLUMN IF NOT EXISTS content_hash text;
ALTER TABLE corpus_chunks ADD COLUMN IF NOT EXISTS taxonomy_version text;

-- Compiled, per-signal-state rules extracted from corpus_chunks once (the
-- weekly compile job), looked up many times at zero model cost. Every row
-- carries the evidence needed to render a [C·] citation.
CREATE TABLE IF NOT EXISTS grounding_pack (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  state_key        text        NOT NULL,     -- lib/grounding/taxonomy.ts toStateKey()
  horizon          text        NOT NULL,     -- 't1' | 't2'
  direction        text        NOT NULL,     -- bullish | bearish | neutral
  rule_text        text        NOT NULL,
  quote            text        NOT NULL,     -- verbatim substring of the source chunk
  chunk_id         text        NOT NULL REFERENCES corpus_chunks (chunk_id) ON DELETE CASCADE,
  source_file      text        NOT NULL,
  tags             text[]      NOT NULL DEFAULT '{}',
  confidence       real        NOT NULL DEFAULT 1.0,
  corpus_version   text        NOT NULL,
  taxonomy_version text        NOT NULL,
  compiled_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (state_key, chunk_id)
);
CREATE INDEX IF NOT EXISTS grounding_pack_state_idx
  ON grounding_pack (state_key);
CREATE INDEX IF NOT EXISTS grounding_pack_chunk_id_idx
  ON grounding_pack (chunk_id);

-- Questions no pack tier (0/1/2) could answer — the curation queue that
-- tells the corpus what to write next.
CREATE TABLE IF NOT EXISTS grounding_misses (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  question   text        NOT NULL,
  ticker     text,
  state_keys text[]      NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS grounding_misses_created_at_idx
  ON grounding_misses (created_at DESC);

-- ── Public council demo (unauthenticated landing-page "ask the council") ────
-- ip_hash is a sha256 of the caller's IP (lib/public-demo.ts hashIp) — raw IPs
-- are never stored. One fresh model call per hash per day; a cache hit on a
-- ticker someone else already asked about today is unlimited and free.

CREATE TABLE IF NOT EXISTS public_demo_usage (
  ip_hash    text NOT NULL,
  usage_date date NOT NULL,
  count      int  NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, usage_date)
);

CREATE TABLE IF NOT EXISTS public_demo_cache (
  ticker       text        NOT NULL,
  usage_date   date        NOT NULL,
  seat         text        NOT NULL,
  answer       text        NOT NULL,
  model        text        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticker, usage_date, seat)
);

-- ── Disclaimer acknowledgements (signed-in users) ────────────────────────────
-- Append-only: never UPDATE a row. disclaimer_hash is djb2(text + version) from
-- lib/disclaimer.ts, so editing the disclaimer text automatically invalidates
-- every prior ack without a version-bump migration. Signed-out users use
-- localStorage only (lib/disclaimer.ts hasAcknowledgedLocally); this table is
-- the durable, audit-relevant record for accounts that can take paid actions.

CREATE TABLE IF NOT EXISTS disclaimer_acks (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         text        NOT NULL,
  disclaimer_hash text        NOT NULL,
  version         text        NOT NULL,
  surface         text,
  user_agent      text,
  acknowledged_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS disclaimer_acks_user_hash_idx
  ON disclaimer_acks (user_id, disclaimer_hash);

-- ── Per-ticker analyze cache ──────────────────────────────────────────────────
-- Keyed on djb2(symbol|period|asset_type|risk_profile) — NOT on position lots,
-- since P&L is computed from the cached market analysis rather than re-fetched
-- per position. Distinct from holdfold_cache, which holds one whole-market
-- batch payload; this holds one payload per (ticker, request-shape).

CREATE TABLE IF NOT EXISTS analyze_cache (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cache_key    text        NOT NULL,
  symbol       text        NOT NULL,
  payload      jsonb       NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now()
);
-- Migration for deployments that ran with the old plain (non-unique) index and
-- may already hold duplicate cache_key rows from repeated saveAnalysis() inserts:
-- keep only the most recent row per key before the unique index can be created.
DROP INDEX IF EXISTS analyze_cache_key_idx;
DELETE FROM analyze_cache a USING analyze_cache b
  WHERE a.cache_key = b.cache_key AND a.generated_at < b.generated_at;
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
  payload      jsonb       NOT NULL,
  model        text,                    -- which model served it, for observability
  generated_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz,             -- NULL = serve until replaced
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
  active     boolean NOT NULL DEFAULT true,
  added_at   timestamptz NOT NULL DEFAULT now()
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
  tokens           jsonb NOT NULL,         -- toStateKeyParts() — the card itself
  numerics         jsonb NOT NULL DEFAULT '{}'::jsonb,  -- raw inputs, for audit
  data_quality     real NOT NULL DEFAULT 1.0,           -- gates the explain batch
  missing_fields   text[] NOT NULL DEFAULT '{}',        -- prevents silent neutralization
  source           text NOT NULL,          -- 'gcp3' | 'modal-eod' | …
  source_run_id    text,
  bar_date         date NOT NULL,
  computed_at      timestamptz NOT NULL DEFAULT now(),
  -- false = midday snapshot of a still-open session (partial daily bar). Existing
  -- rows are settled closes, hence the default. See shouldReplaceCard.
  is_final         boolean NOT NULL DEFAULT true,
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
  observed_at          timestamptz,
  PRIMARY KEY (ticker, horizon)
);
ALTER TABLE ticker_cards ADD COLUMN IF NOT EXISTS is_final             boolean NOT NULL DEFAULT true;
ALTER TABLE ticker_cards ADD COLUMN IF NOT EXISTS confluence_technical double precision;
ALTER TABLE ticker_cards ADD COLUMN IF NOT EXISTS news_score           double precision;
ALTER TABLE ticker_cards ADD COLUMN IF NOT EXISTS news_vote            double precision;
ALTER TABLE ticker_cards ADD COLUMN IF NOT EXISTS news_weight_version  text;
ALTER TABLE ticker_cards ADD COLUMN IF NOT EXISTS observed_at          timestamptz;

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
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         text        NOT NULL,      -- Clerk userId
  consent_version text        NOT NULL,      -- CONSENT_VERSION at write time
  source          text        NOT NULL,      -- banner_accept_all | banner_reject_all | preferences | gpc | dnt | default
  preferences     boolean     NOT NULL,
  analytics       boolean     NOT NULL,
  marketing       boolean     NOT NULL,
  record          jsonb       NOT NULL,      -- full serialized ConsentRecord
  user_agent      text,
  ip              inet,                       -- coarse; for the audit trail only
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS consent_records_user_idx
  ON consent_records (user_id, created_at DESC);

-- ── Express legal consent at sign-up (ToS + Privacy Policy) ─────────────────
-- Phase 1.4 of docs/todo-auth-cookies-tracking.md. A bare boolean is not
-- evidence of consent; a versioned, timestamped, per-document record is.
-- One row per (user, document, version) accepted. `doc_version` lets a
-- material policy change trigger a re-prompt without losing the prior record.

CREATE TABLE IF NOT EXISTS legal_consent_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      text        NOT NULL,         -- Clerk userId
  doc          text        NOT NULL CHECK (doc IN ('tos', 'privacy')),
  doc_version  text        NOT NULL,
  accepted_at  timestamptz NOT NULL DEFAULT now(),
  ip           inet,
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
-- the ledger of "this user asked to be deleted on DATE" must survive the
-- deletion it records (it holds no personal data beyond the Clerk userId).

CREATE TABLE IF NOT EXISTS privacy_requests (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      text        NOT NULL,          -- Clerk userId
  kind         text        NOT NULL CHECK (kind IN ('export', 'delete', 'rectify')),
  status       text        NOT NULL DEFAULT 'received'
                 CHECK (status IN ('received', 'fulfilled', 'in_progress', 'rejected')),
  details      jsonb,                          -- e.g. rectify: which field, requested value
  received_at  timestamptz NOT NULL DEFAULT now(),
  due_at       timestamptz NOT NULL,           -- received_at + statutory window
  resolved_at  timestamptz,
  ip           inet,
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
  first_touch  jsonb,                          -- serialized AttributionTouch
  last_touch   jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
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
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cohort_month    date        NOT NULL,       -- first of the selection month
  ticker          text        NOT NULL,
  direction       text        NOT NULL CHECK (direction IN ('bull', 'bear')),
  entry_price     numeric     NOT NULL,
  price_source    text,                       -- live_prices | alpaca_iex | alpaca_daily_bar | daily_bars
  strength        real,
  signal_category text,
  invalidation    text,                       -- from the council verdict
  confidence      text CHECK (confidence IS NULL OR confidence IN ('low', 'medium', 'high')),
  selected_at     timestamptz NOT NULL DEFAULT now(),
  dropped_at      timestamptz,                -- delisting/halt only
  drop_reason     text,
  UNIQUE (cohort_month, ticker)
);
CREATE INDEX IF NOT EXISTS followed_ticker_picks_cohort_idx
  ON followed_ticker_picks (cohort_month DESC);

-- Daily append. The price series outcome scoring reads. One row per pick per
-- trading day. A gap here makes every horizon crossing it unresolvable, so the
-- daily tracking run treats a missed write as a hard failure.
CREATE TABLE IF NOT EXISTS followed_ticker_observations (
  pick_id       uuid        NOT NULL REFERENCES followed_ticker_picks(id) ON DELETE CASCADE,
  observed_on   date        NOT NULL,
  close_price   numeric     NOT NULL,
  price_source  text,                         -- live_prices | alpaca_iex | alpaca_daily_bar | daily_bars
  signal_dir    text,                         -- today's direction, for days_held
  backtest_rate real,
  council_json  jsonb,                        -- the structured verdict, verbatim
  PRIMARY KEY (pick_id, observed_on)
);

-- One row per pick per horizon, written when that horizon resolves. Every
-- horizon writes once, except `ytd`, which re-resolves daily until Dec 31 and
-- carries the as-of date in resolved_on.
CREATE TABLE IF NOT EXISTS followed_ticker_scores (
  pick_id       uuid        NOT NULL REFERENCES followed_ticker_picks(id) ON DELETE CASCADE,
  horizon       text        NOT NULL,          -- d1|w1|m1|m3|m6|ytd|y1
  resolved_on   date        NOT NULL,
  exit_price    numeric,
  return_pct    real,
  directional   real,                          -- sign-corrected for direction
  outcome       text        NOT NULL CHECK (outcome IN ('hit', 'miss', 'flat', 'void')),
  judge_score   int,                           -- 0-10, null until judged
  judge_detail  jsonb,                         -- per-criterion scores + justifications
  judge_version text,
  PRIMARY KEY (pick_id, horizon)
);
CREATE INDEX IF NOT EXISTS followed_ticker_scores_horizon_idx
  ON followed_ticker_scores (horizon, resolved_on DESC);
-- Where entry_price / close_price came from: live_prices | alpaca_iex | alpaca_daily_bar | daily_bars.
-- Null on rows written before the fallback chain existed.
ALTER TABLE followed_ticker_picks ADD COLUMN IF NOT EXISTS price_source text;
ALTER TABLE followed_ticker_observations ADD COLUMN IF NOT EXISTS price_source text;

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
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  pipeline    text        NOT NULL,   -- followed-tickers | followed-tickers-judge | precompute-ai
  run_at      timestamptz NOT NULL DEFAULT now(),
  dry_run     boolean     NOT NULL DEFAULT false,
  session     text,                   -- optional caller-supplied run id
  items_total int         NOT NULL DEFAULT 0,   -- signals / tickers / subjects seen
  items_ai    int         NOT NULL DEFAULT 0,   -- of those, how many spent a model call
  models      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  items       jsonb       NOT NULL DEFAULT '[]'::jsonb,
  summary     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- Design 1 (docs/modal-pipeline-status.md): every pipeline reports coverage,
  -- not just crash/no-crash. `status` is computed by lib/shared/run-status.ts;
  -- `coverage` is `{ expected, filled, missing: [..<=50 symbols], missing_count,
  -- stale_count }`.
  host        text,                  -- 'gha' | 'modal' | 'gcp' | 'local'
  status      text,                  -- 'ok' | 'degraded' | 'partial' | 'fail'
  coverage    jsonb       NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS pipeline_run_log_at_idx
  ON pipeline_run_log (run_at DESC);
CREATE INDEX IF NOT EXISTS pipeline_run_log_pipeline_idx
  ON pipeline_run_log (pipeline, run_at DESC);

-- Idempotent adds for deployments created before these columns existed.
ALTER TABLE pipeline_run_log ADD COLUMN IF NOT EXISTS host text;
ALTER TABLE pipeline_run_log ADD COLUMN IF NOT EXISTS status text;
ALTER TABLE pipeline_run_log ADD COLUMN IF NOT EXISTS coverage jsonb NOT NULL DEFAULT '{}'::jsonb;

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
  seeded_on      date        NOT NULL,
  active         boolean     NOT NULL DEFAULT true,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- One row per run attempt, per account. The idempotency key on
-- (account, trade_date, slot) is the single most important correctness
-- property of the whole system — a retried cron, a double-fired schedule, or
-- a manual rerun of a slot that already ran must return the existing row,
-- never produce a second set of fills.
CREATE TABLE IF NOT EXISTS paper_runs (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  account        text        NOT NULL REFERENCES paper_accounts (account) ON DELETE CASCADE,
  trade_date     date        NOT NULL,
  slot           text        NOT NULL CHECK (slot IN ('preopen', 'midday', 'preclose', 'settle')),
  status         text        NOT NULL CHECK (status IN ('ok', 'skipped', 'degraded', 'failed')),
  skip_reason    text,
  candidates_n   int,
  orders_n       int,
  model_calls    int         NOT NULL DEFAULT 0,
  policy_version text        NOT NULL,
  detail         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  started_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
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
  in_seed_book      boolean     NOT NULL DEFAULT false,  -- true for the Core 50
  active            boolean     NOT NULL DEFAULT true,   -- false = no new buys
  deactivated_at    timestamptz,
  drop_reason       text,                                -- delisted|universe_drop|policy
  added_at          timestamptz NOT NULL DEFAULT now(),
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
  opened_at     timestamptz NOT NULL,
  last_trade_at timestamptz NOT NULL,
  runs_held     int         NOT NULL DEFAULT 0,   -- enforces min holding period
  high_water    numeric     NOT NULL,              -- enforces trailing stops
  thesis        text,                              -- the seat's own words, <=200 chars
  invalidation  text,                              -- carried from the council verdict
  stop_price    numeric,                           -- engine account: level stop from the hit
  target_price  numeric,                           -- engine account: leg-high target
  exit_by       date,                              -- engine account: time exit
  engine_hit_id uuid,                              -- engine account: the hit that opened it
  PRIMARY KEY (account, ticker)
);

-- Idempotent adds for deployments created before the engine account existed.
ALTER TABLE paper_positions ADD COLUMN IF NOT EXISTS stop_price numeric;
ALTER TABLE paper_positions ADD COLUMN IF NOT EXISTS target_price numeric;
ALTER TABLE paper_positions ADD COLUMN IF NOT EXISTS exit_by date;
ALTER TABLE paper_positions ADD COLUMN IF NOT EXISTS engine_hit_id uuid;

-- Append-only. The audit trail. Never updated, never deleted; a correction is
-- a new compensating row.
CREATE TABLE IF NOT EXISTS paper_orders (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id       uuid        NOT NULL REFERENCES paper_runs (id) ON DELETE CASCADE,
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
  engine_hit_id uuid,                              -- engine account: the hit behind the order
  created_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE paper_orders ADD COLUMN IF NOT EXISTS engine_hit_id uuid;
CREATE INDEX IF NOT EXISTS paper_orders_account_idx
  ON paper_orders (account, created_at DESC);

-- A buy against a ticker outside the account's own watchlist is a bug, not a
-- policy decision (docs/council-paper-portfolios.md §2.1). A CHECK cannot
-- reach another table, so the guard is this trigger: BEFORE INSERT, a 'buy'
-- whose (account, ticker) has no active paper_watchlists row raises. Sells are
-- always permitted — a forced exit on a deactivated name is exactly the case
-- that must still get through.
CREATE OR REPLACE FUNCTION paper_orders_watchlist_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.side = 'buy' AND NOT EXISTS (
    SELECT 1 FROM paper_watchlists
    WHERE account = NEW.account AND ticker = NEW.ticker AND active
  ) THEN
    RAISE EXCEPTION 'paper_orders: % is not on an active watchlist for account %',
      NEW.ticker, NEW.account;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS paper_orders_watchlist_guard_trg ON paper_orders;
CREATE TRIGGER paper_orders_watchlist_guard_trg
  BEFORE INSERT ON paper_orders
  FOR EACH ROW EXECUTE FUNCTION paper_orders_watchlist_guard();

-- Mark-to-market, one row per (account, date, slot). The performance series.
CREATE TABLE IF NOT EXISTS paper_nav (
  account      text    NOT NULL REFERENCES paper_accounts (account) ON DELETE CASCADE,
  trade_date   date    NOT NULL,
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
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  account      text        NOT NULL REFERENCES paper_accounts (account) ON DELETE CASCADE,
  trade_date   date        NOT NULL,
  kind         text        NOT NULL CHECK (kind IN ('diary', 'weekly_letter')),
  facts        jsonb       NOT NULL,             -- the deterministic numbers `body` may cite
  body         text,                              -- the model's prose; NULL if the number lint failed
  model        text,                              -- which model wrote `body`, null if lint failed before storage
  lint_failed  boolean     NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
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
  bar_date   date             NOT NULL,
  open       double precision NOT NULL,
  high       double precision NOT NULL,
  low        double precision NOT NULL,
  close      double precision NOT NULL,
  volume     double precision NOT NULL,
  feed       text             NOT NULL,   -- iex | sip
  adjustment text             NOT NULL,   -- split | all | raw
  source     text             NOT NULL,   -- alpaca | …
  fetched_at timestamptz      NOT NULL DEFAULT now(),
  PRIMARY KEY (ticker, feed, bar_date)
);
CREATE INDEX IF NOT EXISTS daily_bars_date_idx ON daily_bars (bar_date DESC);

-- One row per engine run; chunked route calls add to the same row.
CREATE TABLE IF NOT EXISTS engine_runs (
  id              text        PRIMARY KEY,
  code_version    text        NOT NULL,
  mode            text        NOT NULL CHECK (mode IN ('shadow', 'live')),
  feed            text        NOT NULL,
  bar_date        date,
  tickers_ok      int         NOT NULL DEFAULT 0,
  tickers_skipped int         NOT NULL DEFAULT 0,
  tickers_failed  int         NOT NULL DEFAULT 0,
  degraded_n      int         NOT NULL DEFAULT 0,
  hits_n          int         NOT NULL DEFAULT 0,
  llm_calls       int         NOT NULL DEFAULT 0,
  detail          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  started_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- The fib ladder per ticker per bar: legs, levels, zones and the nearest
-- support/resistance. `levels` uses the FibLevel shape in
-- lib/shared/fib-levels.ts so the existing ladder UI can render it unchanged.
CREATE TABLE IF NOT EXISTS engine_structure (
  ticker             text             NOT NULL,
  bar_date           date             NOT NULL,
  code_version       text             NOT NULL,
  close              double precision NOT NULL,
  atr                double precision,
  legs               jsonb            NOT NULL DEFAULT '[]'::jsonb,
  levels             jsonb            NOT NULL DEFAULT '[]'::jsonb,
  zones              jsonb            NOT NULL DEFAULT '[]'::jsonb,
  nearest_support    double precision,
  nearest_resistance double precision,
  swing_anchor       text,            -- confirmed_pivots | null when no leg
  swing_direction    text,            -- up | down
  run_id             text,
  computed_at        timestamptz      NOT NULL DEFAULT now(),
  PRIMARY KEY (ticker, bar_date, code_version)
);
CREATE INDEX IF NOT EXISTS engine_structure_latest_idx
  ON engine_structure (ticker, bar_date DESC);

-- Raw detector output, default and experimental, with every lever value the
-- research loop needs in `features` (FIBONACCI.md §11.12), so a lever can be
-- measured later without recomputing history.
CREATE TABLE IF NOT EXISTS engine_detector_hits (
  id           uuid        NOT NULL DEFAULT gen_random_uuid(),
  ticker       text        NOT NULL,
  bar_date     date        NOT NULL,
  detector     text        NOT NULL,
  signal       text        NOT NULL,
  category     text        NOT NULL,
  strength     text        NOT NULL,
  description  text        NOT NULL,
  experimental boolean     NOT NULL,
  features     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  code_version text        NOT NULL,
  run_id       text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticker, bar_date, detector, signal, code_version),
  UNIQUE (id)
);
CREATE INDEX IF NOT EXISTS engine_detector_hits_date_idx
  ON engine_detector_hits (bar_date DESC, detector);

-- Outcomes, written once each hit's horizon has passed. `outcome` is the
-- triple barrier (stop / target / time) when the hit defines a stop and a
-- target; `hit` is direction-correct at the horizon close either way.
CREATE TABLE IF NOT EXISTS engine_forward_returns (
  hit_id       uuid             NOT NULL,
  horizon_days int              NOT NULL,
  pct_return   double precision NOT NULL,
  hit          boolean          NOT NULL,
  outcome      text,            -- target | stop | time
  r_multiple   double precision,
  labeled_at   timestamptz      NOT NULL DEFAULT now(),
  PRIMARY KEY (hit_id, horizon_days)
);

-- ── 4th pipeline (nwf4): Alpaca news, scores, outcomes, weights ─────────────
-- docs/fin-api-and-4th-aws-modal-pipeline.md §9. Written by the Modal app in
-- deploy/aws-modal-news/. Every row that a metric is computed from lives here;
-- DynamoDB holds only cursors, dedupe keys, caches and budgets.
CREATE TABLE IF NOT EXISTS news_articles (
  article_id     bigint PRIMARY KEY,                 -- Alpaca news id
  provider       text NOT NULL DEFAULT 'alpaca',
  source         text NOT NULL,
  author         text,
  headline       text NOT NULL,
  summary        text,                               -- <= 600 chars
  url            text,
  created_at     timestamptz NOT NULL,               -- point-in-time anchor
  updated_at     timestamptz NOT NULL,
  ingested_at    timestamptz NOT NULL DEFAULT now(),
  simhash        bigint NOT NULL,
  corroborated   boolean NOT NULL DEFAULT false,
  -- Phase N1 backfill provenance (§10.2.3). Live rows are 'live'/NULL, so a
  -- fresh install and a migrated pre-N1 install read identically.
  ingest_mode     text NOT NULL DEFAULT 'live' CHECK (ingest_mode IN ('live','backfill')),
  backfill_run_id text
);
CREATE INDEX IF NOT EXISTS news_articles_created_idx ON news_articles (created_at DESC);

CREATE TABLE IF NOT EXISTS news_article_symbols (
  article_id     bigint NOT NULL REFERENCES news_articles(article_id) ON DELETE CASCADE,
  ticker         text   NOT NULL,
  symbols_count  int    NOT NULL,
  relevance      double precision NOT NULL,
  story_id       text   NOT NULL,                    -- cluster id per ticker
  novelty        double precision NOT NULL,
  PRIMARY KEY (article_id, ticker)
);
CREATE INDEX IF NOT EXISTS news_article_symbols_ticker_idx ON news_article_symbols (ticker, article_id);

CREATE TABLE IF NOT EXISTS news_article_scores (
  article_id     bigint NOT NULL REFERENCES news_articles(article_id) ON DELETE CASCADE,
  scorer         text   NOT NULL,                    -- lexicon_lm_v1 | finbert_v1 | llm_v1 | ensemble_vN
  polarity       double precision NOT NULL CHECK (polarity BETWEEN -1 AND 1),
  confidence     double precision NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  event_type     text,
  model_id       text,
  scored_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (article_id, scorer)
);

CREATE TABLE IF NOT EXISTS news_ticker_scores (
  ticker          text NOT NULL,
  session_date    date NOT NULL,
  scorer_version  text NOT NULL,
  cutoff_at       timestamptz NOT NULL,
  news_score      double precision,                  -- NULL = absent
  news_state      text NOT NULL CHECK (news_state IN ('absent','neutral','bullish','bearish')),
  n_articles      int  NOT NULL,
  n_stories       int  NOT NULL,
  volume_z        double precision,
  top_event       text,
  top_article_id  bigint,
  components      jsonb NOT NULL DEFAULT '{}'::jsonb,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  -- Phase N1 backfill provenance (§10.2.3), same as news_articles above.
  ingest_mode            text NOT NULL DEFAULT 'live',
  backfill_run_id        text,
  max_article_created_at timestamptz,  -- point-in-time proof
  warmup                 boolean NOT NULL DEFAULT false,
  PRIMARY KEY (ticker, session_date, scorer_version)
);

CREATE TABLE IF NOT EXISTS news_score_outcomes (
  ticker          text NOT NULL,
  session_date    date NOT NULL,
  scorer_version  text NOT NULL,
  horizon_days    int  NOT NULL,
  ret             double precision NOT NULL,
  benchmark       text NOT NULL,
  abn_ret         double precision NOT NULL,
  hit             boolean,                           -- NULL inside the neutral band
  labeled_at      timestamptz NOT NULL DEFAULT now(),
  -- Phase N1 backfill provenance (§10.2.3/§10.2.7). `split` is NULL for every
  -- live-labeled row (a live session has no "holdout" — it's always in the
  -- future of everything that came before it); only backfill rows set it.
  split           text CHECK (split IN ('fit','embargo','holdout','live')),
  bar_feed        text,       -- must be 'sip' once set
  exit_bar_date   date,       -- the D+h bar actually used
  PRIMARY KEY (ticker, session_date, scorer_version, horizon_days)
);

CREATE TABLE IF NOT EXISTS news_accuracy (
  computed_on     date NOT NULL,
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
  effective_from  timestamptz NOT NULL,
  status          text NOT NULL CHECK (status IN ('shadow','active','demoted','override')),
  weight          double precision NOT NULL CHECK (weight BETWEEN 0 AND 1),
  scorer_version  text NOT NULL,
  metrics         jsonb NOT NULL,                    -- snapshot that justified the decision
  decided_by      text NOT NULL,                     -- 'evaluator' | admin user id
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Phase N1 history backfill (docs/fin-api-and-4th-aws-modal-pipeline.md
-- §10.2.3). New tables, so no live-table confirmation gate; the provenance
-- columns below are additive and default to 'live'/false so every row
-- written before this migration reads as exactly what it was.

CREATE TABLE IF NOT EXISTS news_backfill_runs (
  run_id            text PRIMARY KEY,                 -- e.g. bf-2026-10-12-01
  window_start      date NOT NULL,                    -- first news day (session start - 72h)
  window_end        date NOT NULL,                    -- last complete session
  git_sha           text NOT NULL,                    -- nwf4 commit that ran it
  scorer_version    text NOT NULL,
  finbert_revision  text NOT NULL,                     -- Hugging Face commit hash, pinned
  lexicon_version   text NOT NULL,                     -- Loughran-McDonald file + sha256
  params            jsonb NOT NULL,                    -- lanes, caps, split fractions, embargo
  status            text NOT NULL CHECK (status IN ('running','reconciling','sealed','failed','purged')),
  started_at        timestamptz NOT NULL DEFAULT now(),
  sealed_at         timestamptz
);

CREATE TABLE IF NOT EXISTS news_backfill_shards (
  run_id            text NOT NULL REFERENCES news_backfill_runs(run_id),
  stage             text NOT NULL CHECK (stage IN ('B0','B1','B2','B3','B4','B5','B6','B7')),
  shard             text NOT NULL,                     -- 'YYYY-MM', or 'all' for single-shard stages
  status            text NOT NULL CHECK (status IN ('pending','running','done','failed')),
  attempts          int  NOT NULL DEFAULT 0,
  cursor_created_at timestamptz,                       -- resume point (B2)
  cursor_article_id bigint,
  rows_in           bigint,
  rows_out          bigint,
  checksum          text,                               -- sha256 over sorted natural keys written
  detail            jsonb NOT NULL DEFAULT '{}'::jsonb, -- census counts, unmatched symbols, warnings
  error             text,
  heartbeat_at      timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, stage, shard)
);

-- Provenance on the data tables. Live rows use 'live' and NULL, unaffected.
ALTER TABLE news_articles      ADD COLUMN IF NOT EXISTS ingest_mode text NOT NULL DEFAULT 'live'
  CHECK (ingest_mode IN ('live','backfill'));
ALTER TABLE news_articles      ADD COLUMN IF NOT EXISTS backfill_run_id text;
ALTER TABLE news_ticker_scores ADD COLUMN IF NOT EXISTS ingest_mode text NOT NULL DEFAULT 'live';
ALTER TABLE news_ticker_scores ADD COLUMN IF NOT EXISTS backfill_run_id text;
ALTER TABLE news_ticker_scores ADD COLUMN IF NOT EXISTS max_article_created_at timestamptz;  -- PIT proof
ALTER TABLE news_ticker_scores ADD COLUMN IF NOT EXISTS warmup boolean NOT NULL DEFAULT false;
ALTER TABLE news_score_outcomes ADD COLUMN IF NOT EXISTS split text CHECK (split IN ('fit','embargo','holdout','live'));
ALTER TABLE news_score_outcomes ADD COLUMN IF NOT EXISTS bar_feed text;           -- must be 'sip'
ALTER TABLE news_score_outcomes ADD COLUMN IF NOT EXISTS exit_bar_date date;      -- the D+h bar used
