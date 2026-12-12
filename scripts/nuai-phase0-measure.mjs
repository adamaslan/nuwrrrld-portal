#!/usr/bin/env node
/**
 * nuai-phase0-measure — read-only counts for NUAI-SIGNALS-01 Phase 0
 * (docs/NUAI-SIGNALS-01-full-universe-plan.md §12). Replaces the "unverified"
 * universe figures with numbers read from the database.
 *
 *   node --env-file=.env.local scripts/nuai-phase0-measure.mjs
 *
 * Read-only by construction: every statement is a SELECT, and the script never
 * calls a provider. Nothing is written, so it is safe to run against the
 * production database under the read-only rule in exhaust-local-first.
 *
 * Output is counts and dates only. It prints no card contents and no secrets.
 */
import { neon } from "@neondatabase/serverless";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set. Run with: node --env-file=.env.local scripts/nuai-phase0-measure.mjs");
  process.exit(1);
}

const sql = neon(process.env.DATABASE_URL);

const [universe] = await sql`
  SELECT
    COUNT(*) FILTER (WHERE active)                        AS active_total,
    COUNT(*) FILTER (WHERE active AND universe = 'stock') AS active_stock,
    COUNT(*) FILTER (WHERE active AND universe = 'etf')   AS active_etf
  FROM ticker_universe`;

const [cards] = await sql`
  SELECT
    COUNT(DISTINCT ticker)                                        AS tickers_with_cards,
    COUNT(*)                                                      AS card_rows,
    COUNT(*) FILTER (WHERE NOT is_final)                          AS partial_rows,
    COUNT(*) FILTER (WHERE missing_fields <> '{}')                AS rows_with_missing_fields,
    COUNT(*) FILTER (WHERE data_quality < 0.8)                    AS rows_below_quality,
    MAX(bar_date)::text                                           AS latest_bar_date,
    MIN(bar_date)::text                                           AS earliest_bar_date
  FROM ticker_cards`;

const latestCoverage = await sql`
  SELECT c.bar_date::text AS bar_date, COUNT(DISTINCT c.ticker) AS covered
    FROM ticker_cards c
    JOIN ticker_universe u ON u.ticker = c.ticker AND u.active
   WHERE c.bar_date = (SELECT MAX(bar_date) FROM ticker_cards)
   GROUP BY c.bar_date`;

const storage = await sql`
  SELECT pg_size_pretty(pg_total_relation_size('ticker_cards')) AS ticker_cards_size,
         pg_size_pretty(pg_total_relation_size('ticker_universe')) AS ticker_universe_size`;

const covered = Number(latestCoverage[0]?.covered ?? 0);
const active = Number(universe.active_total);

console.log(JSON.stringify({
  measuredAt: new Date().toISOString(),
  universe: {
    activeTotal: active,
    activeStock: Number(universe.active_stock),
    activeEtf: Number(universe.active_etf),
  },
  cards: {
    tickersWithCards: Number(cards.tickers_with_cards),
    rows: Number(cards.card_rows),
    partialRows: Number(cards.partial_rows),
    rowsWithMissingFields: Number(cards.rows_with_missing_fields),
    rowsBelowQuality: Number(cards.rows_below_quality),
    earliestBarDate: cards.earliest_bar_date,
    latestBarDate: cards.latest_bar_date,
  },
  latestSession: {
    barDate: latestCoverage[0]?.bar_date ?? null,
    covered,
    activeTotal: active,
    coverageRatio: active > 0 ? Number((covered / active).toFixed(3)) : null,
  },
  storage: storage[0],
}, null, 2));
