-- DRAFT FOR OWNER REVIEW. NOT APPLIED. NOT IN lib/db/schema.sql.
--
-- Do not move this into lib/db/schema.sql without owner confirmation:
-- scripts/db-migrate.mjs applies that file on every `prebuild`, so a merge
-- would create the table on the next deploy.
--
-- Phase 3 daily aggregate for NUAI-SIGNALS-01. Revised after the Opus
-- advisory review (2026-12-01): the earlier `universe_runs` table is dropped
-- because R3 (partial-run detection) reads `pipeline_run_log`, which already
-- records status and coverage per run. No migration is needed for R3.
-- Drafted by Claude Sonnet 5.5 (claude-sonnet-5-5); revised from an Opus 5.5
-- spec. The plan has no column spec, so every column is a proposal.
-- Not run against any database.

CREATE TABLE IF NOT EXISTS universe_daily_summary (
  bar_date          date        NOT NULL,
  universe          text        NOT NULL CHECK (universe IN ('etf', 'stock')),
  horizon           text        NOT NULL CHECK (horizon IN ('t1', 't2')),
  source_run_id     text,        -- pipeline_run_log.session; no FK (not unique); NULL = backfill
  run_status        text        NOT NULL CHECK (run_status IN ('ok', 'degraded', 'partial', 'unknown')),
  active_count      integer     NOT NULL CHECK (active_count >= 0),
  symbols_scored    integer     NOT NULL CHECK (symbols_scored >= 0),  -- is_final cards, active tickers
  buy_count         integer     NOT NULL CHECK (buy_count >= 0),
  hold_count        integer     NOT NULL CHECK (hold_count >= 0),
  sell_count        integer     NOT NULL CHECK (sell_count >= 0),
  low_quality_count integer     NOT NULL DEFAULT 0 CHECK (low_quality_count >= 0),
  mean_score        real,
  score_bands       jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- scoreDistribution() shape
  computed_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bar_date, universe, horizon),
  CHECK (buy_count + hold_count + sell_count = symbols_scored),
  CHECK (low_quality_count <= symbols_scored AND symbols_scored <= active_count)
);

CREATE INDEX IF NOT EXISTS universe_daily_summary_series_idx
  ON universe_daily_summary (universe, horizon, bar_date DESC);

-- Upsert rule (applied by the writer, not by this file):
--   INSERT ... ON CONFLICT (bar_date, universe, horizon) DO UPDATE SET ...
--   WHERE universe_daily_summary.run_status <> 'ok' OR EXCLUDED.run_status = 'ok';
-- A partial run never replaces an 'ok' row. Write only the run's own
-- bar_date; never recompute past dates.
--
-- Backfill: only the latest session (2026-11-25), run_status 'unknown'.
-- ticker_cards keeps one card per (ticker, horizon), so earlier bar dates
-- are tickers that were not refreshed, not history.
--
-- Rollback: remove this table from schema.sql and schema.sqlite.sql first
-- (prebuild re-creates it), then DROP TABLE universe_daily_summary.
