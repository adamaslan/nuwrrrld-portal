-- DRAFT FOR OWNER REVIEW. NOT APPLIED. NOT IN lib/db/schema.sql.
--
-- Do not move this into lib/db/schema.sql without owner confirmation:
-- scripts/db-migrate.mjs applies that file on every `prebuild`, so a merge
-- would create these tables on the next deploy.
--
-- Covers NUAI-SIGNALS-01 R3 (partial-run detection) and the Phase 3 daily
-- aggregate (docs/nuai-signals-01-remaining-todo.md). Written by Claude
-- Sonnet 5.5 (claude-sonnet-5-5), 2026-12-01, from the plan's one-line
-- description of the tables. The plan has no column spec, so every column
-- below is a proposal. Idempotent like the rest of schema.sql.

-- R3: one row per producer run, so "partial" is recorded instead of guessed.
-- Join key is ticker_cards.source_run_id.
CREATE TABLE IF NOT EXISTS universe_runs (
  source_run_id  text PRIMARY KEY,
  source         text NOT NULL,                       -- same values as ticker_cards.source
  universe       text NOT NULL CHECK (universe IN ('etf', 'stock')),
  bar_date       date NOT NULL,                       -- session the run describes
  attempted      integer NOT NULL CHECK (attempted >= 0),
  completed      integer NOT NULL CHECK (completed >= 0 AND completed <= attempted),
  -- Generated, so the flag can never disagree with the counts.
  is_partial     boolean GENERATED ALWAYS AS (completed < attempted) STORED,
  started_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz                          -- NULL while the run is open
);

CREATE INDEX IF NOT EXISTS universe_runs_bar_date_idx
  ON universe_runs (universe, bar_date DESC);

-- Phase 3: one row per session, universe and horizon, so the graphs read a
-- small table instead of scanning ticker_cards.
CREATE TABLE IF NOT EXISTS universe_daily_summary (
  bar_date       date NOT NULL,
  universe       text NOT NULL CHECK (universe IN ('etf', 'stock')),
  horizon        text NOT NULL CHECK (horizon IN ('t1', 't2')),
  source_run_id  text REFERENCES universe_runs (source_run_id),  -- NULL for pre-lineage backfill
  symbols_scored integer NOT NULL CHECK (symbols_scored >= 0),
  buy_count      integer NOT NULL CHECK (buy_count >= 0),
  hold_count     integer NOT NULL CHECK (hold_count >= 0),
  sell_count     integer NOT NULL CHECK (sell_count >= 0),
  mean_score     real,                                -- NULL when symbols_scored = 0
  computed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bar_date, universe, horizon),
  CHECK (buy_count + hold_count + sell_count = symbols_scored)
);
