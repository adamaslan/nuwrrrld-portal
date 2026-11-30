/**
 * ticker-cards-db — read/write access to `ticker_universe` and `ticker_cards`,
 * the full-universe signal layer.
 *
 * The point of this table: a token card costs no model quota, so coverage stops
 * competing with AI spend. Every active ticker can carry a dated, source-traced,
 * machine-rankable card, and the model is spent only on the top of the ranking
 * (docs/max-coverage-simplest-path.md).
 *
 * Same defensive contract as precomputed-ai-db.ts: reads degrade to empty
 * rather than throwing, so an un-migrated table means "no cards yet" instead of
 * a 500. Writes are the exception — the ingest route needs to know a batch
 * failed, so `upsertCards` reports per-row outcomes rather than swallowing them.
 *
 * Pure logic lives in lib/shared/card-policy.ts; this module is I/O only.
 */
import sql from "@/lib/db";
import {
  shouldReplaceCard,
  type CardUniverse,
  type TickerCard,
} from "@/lib/shared/card-policy";
import type { Horizon } from "@/lib/grounding/taxonomy";
import type { UniverseScope } from "@/lib/shared/universe-policy";

export interface StoredCard extends TickerCard {
  source: string;
  sourceRunId: string | null;
  barDate: string;
  computedAt: string;
  /** False for a midday snapshot built from a partial daily bar. Absent means
   *  final, so callers that predate intraday runs are unchanged. */
  isFinal?: boolean;
  /** ISO timestamp the producer captured before computing this batch — see
   *  `shouldReplaceCard`'s partial-vs-partial tie-break. Null for callers
   *  that don't send it. */
  observedAt?: string | null;
  /** News-confluence audit columns (docs/fin-api-and-4th-aws-modal-pipeline.md
   *  §9). Purely informational: `score`/`action`/`tokens`/`stateKey` above
   *  already reflect any news influence baked in by the caller's confluence()
   *  call (gated on a non-zero weight) — these four columns exist only so the
   *  technical-only score and the raw news inputs are independently
   *  reproducible later (ΔIC, §7.2) without re-deriving them from a vendor
   *  round-trip. Null for every caller that predates nwf4 or sends no news. */
  confluenceTechnical?: number | null;
  newsScore?: number | null;
  newsVote?: number | null;
  newsWeightVersion?: string | null;
}

export interface UpsertOutcome {
  ticker: string;
  /** `written` — the card is now stored. `skipped` — an existing card was
   *  better (newer bar, or same bar at higher quality) and was preserved.
   *  `failed` — the write itself errored. The three are kept distinct because
   *  a skip is a *correct* outcome and must never be reported as a failure. */
  outcome: "written" | "skipped" | "failed";
  reason?: string;
}

/** Ranked read for the explain batch and any top-N UI. */
export interface RankedCard extends StoredCard {
  /** Tier-0 grounding rule count for this card's state, via the state_key
   *  join. Zero means the pack has no compiled entry for this state yet. */
  groundingHits: number;
}

/**
 * Active tickers, optionally scoped to one universe. Returns [] on any DB
 * failure — a hydration run with no universe to walk should report zero
 * coverage, not crash the scheduler.
 */
export async function listActiveTickers(
  universe?: CardUniverse,
  limit = 10_000,
): Promise<string[]> {
  try {
    const rows = universe
      ? await sql`
          SELECT ticker FROM ticker_universe
          WHERE active AND universe = ${universe}
          ORDER BY ticker LIMIT ${limit}
        `
      : await sql`
          SELECT ticker FROM ticker_universe
          WHERE active ORDER BY ticker LIMIT ${limit}
        `;
    return rows.map((r) => r.ticker as string);
  } catch (err) {
    console.error(`[ticker-cards] listActiveTickers failed: ${errMsg(err)}`);
    return [];
  }
}

/**
 * Register tickers in the universe. Idempotent — re-registering an existing
 * ticker refreshes its name/active flag without disturbing its cards.
 */
export async function upsertUniverse(
  entries: { ticker: string; universe: CardUniverse; name?: string }[],
): Promise<number> {
  if (entries.length === 0) return 0;
  let written = 0;
  for (const entry of entries) {
    try {
      await sql`
        INSERT INTO ticker_universe (ticker, universe, name, active)
        VALUES (${entry.ticker}, ${entry.universe}, ${entry.name ?? null}, true)
        ON CONFLICT (ticker) DO UPDATE
          SET universe = EXCLUDED.universe,
              name     = COALESCE(EXCLUDED.name, ticker_universe.name),
              active   = true
      `;
      written += 1;
    } catch (err) {
      console.error(`[ticker-cards] upsertUniverse ${entry.ticker} failed: ${errMsg(err)}`);
    }
  }
  return written;
}

/**
 * Upsert a batch of cards, one row at a time so a single bad symbol degrades to
 * one `failed` outcome instead of rolling back the whole night's coverage.
 *
 * The replacement rule lives in `shouldReplaceCard` and is enforced here in SQL
 * as well as in code — the WHERE clause on the DO UPDATE makes the guarantee
 * hold even if two hydration runs race. Without it, a slow run carrying stale
 * bars could overwrite a fast run's fresh ones purely on write order.
 */
export async function upsertCards(
  cards: StoredCard[],
): Promise<UpsertOutcome[]> {
  const outcomes: UpsertOutcome[] = [];

  for (const card of cards) {
    try {
      const rows = await sql`
        INSERT INTO ticker_cards (
          ticker, horizon, universe, state_key, taxonomy_version,
          score, score_version, action, tokens, numerics,
          data_quality, missing_fields, source, source_run_id, bar_date, is_final,
          observed_at, confluence_technical, news_score, news_vote, news_weight_version
        ) VALUES (
          ${card.ticker}, ${card.horizon}, ${card.universe}, ${card.stateKey},
          ${card.taxonomyVersion}, ${card.score}, ${card.scoreVersion}, ${card.action},
          ${JSON.stringify(card.tokens)}::jsonb, ${JSON.stringify({})}::jsonb,
          ${card.dataQuality}, ${card.missingFields}, ${card.source},
          ${card.sourceRunId}, ${card.barDate}, ${card.isFinal ?? true},
          ${card.observedAt ?? null}, ${card.confluenceTechnical ?? null},
          ${card.newsScore ?? null}, ${card.newsVote ?? null}, ${card.newsWeightVersion ?? null}
        )
        ON CONFLICT (ticker, horizon) DO UPDATE SET
          universe             = EXCLUDED.universe,
          state_key            = EXCLUDED.state_key,
          taxonomy_version     = EXCLUDED.taxonomy_version,
          score                = EXCLUDED.score,
          score_version        = EXCLUDED.score_version,
          action               = EXCLUDED.action,
          tokens               = EXCLUDED.tokens,
          data_quality         = EXCLUDED.data_quality,
          missing_fields       = EXCLUDED.missing_fields,
          source               = EXCLUDED.source,
          source_run_id        = EXCLUDED.source_run_id,
          bar_date             = EXCLUDED.bar_date,
          is_final             = EXCLUDED.is_final,
          observed_at          = EXCLUDED.observed_at,
          confluence_technical = EXCLUDED.confluence_technical,
          news_score           = EXCLUDED.news_score,
          news_vote            = EXCLUDED.news_vote,
          news_weight_version  = EXCLUDED.news_weight_version,
          computed_at          = now()
        WHERE EXCLUDED.bar_date > ticker_cards.bar_date
           OR (EXCLUDED.bar_date = ticker_cards.bar_date
               AND (
                 -- final over partial: the settled close always wins
                 (EXCLUDED.is_final AND NOT ticker_cards.is_final)
                 -- final over final: strictly better quality only
                 OR (EXCLUDED.is_final AND ticker_cards.is_final
                     AND EXCLUDED.data_quality > ticker_cards.data_quality)
                 -- partial over partial: strictly better quality always wins;
                 -- at equal quality, prefer the batch generated later
                 -- (observed_at — the producer's own pre-compute timestamp)
                 -- so a batch that was computed first but POSTed late cannot
                 -- reverse a newer one purely on write order. Falls back to
                 -- accepting the incoming row when either side lacks
                 -- observed_at, matching the pre-existing behavior.
                 OR (NOT EXCLUDED.is_final AND NOT ticker_cards.is_final
                     AND (
                       EXCLUDED.data_quality > ticker_cards.data_quality
                       OR (EXCLUDED.data_quality = ticker_cards.data_quality
                           AND (
                             EXCLUDED.observed_at IS NULL
                             OR ticker_cards.observed_at IS NULL
                             OR EXCLUDED.observed_at > ticker_cards.observed_at
                           ))
                     ))
               ))
        RETURNING ticker
      `;
      // No returned row means the WHERE guard refused the update — the stored
      // card was as good or better. That is a skip, not a failure.
      outcomes.push({ ticker: card.ticker, outcome: rows.length ? "written" : "skipped" });
    } catch (err) {
      outcomes.push({ ticker: card.ticker, outcome: "failed", reason: errMsg(err) });
    }
  }

  return outcomes;
}

/**
 * Top-N ranked cards for one horizon, with their Tier-0 grounding hit count.
 *
 * This query *is* the ranking API an earlier draft proposed building as an
 * endpoint. The partial index on `data_quality >= 0.8` means the quality gate
 * costs nothing to apply.
 *
 * `universe` defaults to `'stock'`, and that default is load-bearing rather
 * than cosmetic. The card score is a directional read on a price series, and
 * an inverse or leveraged ETF's series is the *negation* of the exposure its
 * name implies: SQQQ rising is the Nasdaq falling. Ranking those beside
 * equities produced a top-100 that was 71% ETFs, recommending a 2x inverse
 * MicroStrategy fund as a BUY next to JNJ — technically a correct reading of
 * the series, and a meaningless recommendation. Pass `'etf'` to rank funds
 * against each other, or `'all'` deliberately when the mix is what you want.
 */
export async function topCards(
  horizon: Horizon,
  limit = 100,
  universe: UniverseScope = "stock",
): Promise<RankedCard[]> {
  try {
    const rows = await sql`
      SELECT c.*, COUNT(g.state_key) AS grounding_hits
        FROM ticker_cards c
        LEFT JOIN grounding_pack g
               ON g.state_key = c.state_key
              -- Matching on version too, not just the key: the pack carries its
              -- own taxonomy_version, and a bump changes what a state *means*.
              -- Joining on the key alone would pair new cards with rules
              -- compiled against the old bucket boundaries — a silent mismatch
              -- that reads as perfectly good grounding.
              AND g.taxonomy_version = c.taxonomy_version
        WHERE c.horizon = ${horizon}
          AND c.data_quality >= 0.8
          AND c.missing_fields = '{}'
          AND c.is_final = true
          AND (${universe} = 'all' OR c.universe = ${universe})
        GROUP BY c.ticker, c.horizon
        ORDER BY c.score DESC, c.computed_at DESC
        LIMIT ${limit}
    `;
    return rows.map(rowToRanked);
  } catch (err) {
    console.error(`[ticker-cards] topCards failed: ${errMsg(err)}`);
    return [];
  }
}

/**
 * Coverage for one bar date: how many active tickers have a card computed from
 * that date's bars. The number the nightly run is judged on — a run that
 * "succeeded" while covering 12% of the universe should not read as green.
 */
export async function coverageForDate(
  barDate: string,
): Promise<{ covered: number; active: number; ratio: number }> {
  try {
    const rows = await sql`
      SELECT
        (SELECT COUNT(*) FROM ticker_universe WHERE active) AS active,
        (SELECT COUNT(DISTINCT ticker) FROM ticker_cards
          WHERE bar_date = ${barDate}) AS covered
    `;
    const active = Number(rows[0]?.active ?? 0);
    const covered = Number(rows[0]?.covered ?? 0);
    return { covered, active, ratio: active === 0 ? 0 : covered / active };
  } catch (err) {
    console.error(`[ticker-cards] coverageForDate failed: ${errMsg(err)}`);
    return { covered: 0, active: 0, ratio: 0 };
  }
}

/** Coverage for one universe on one bar date, in the shape `RunCoverage`
 *  (lib/pipeline-run-log-db.ts) expects. Distinct from `coverageForDate`
 *  above: that one is the whole-universe freshness number the workflow
 *  summary prints; this one is per-universe, per-run-log-row detail — the
 *  compute host posts stocks and ETFs as separate chunks, so `expected`
 *  must be scoped to the universe the caller actually asked about. */
export async function coverageForUniverseAndDate(
  universe: CardUniverse,
  barDate: string,
): Promise<{
  expected: number;
  filled: number;
  missing: string[];
  missingCount: number;
  staleCount: number;
  /** True when a query threw, so zeros mean "unknown", not "nothing to do". */
  queryFailed: boolean;
}> {
  try {
    const activeRows = await sql`
      SELECT ticker FROM ticker_universe WHERE active AND universe = ${universe}
    `;
    const active = activeRows.map((r) => r.ticker as string);
    if (active.length === 0) {
      return { expected: 0, filled: 0, missing: [], missingCount: 0, staleCount: 0, queryFailed: false };
    }

    // Restricted to active tickers so a card for a deactivated symbol can't
    // offset a missing active one in `filled`.
    const coveredRows = await sql`
      SELECT DISTINCT ticker FROM ticker_cards
      WHERE bar_date = ${barDate} AND universe = ${universe}
        AND ticker = ANY(${active})
    `;
    const covered = new Set(coveredRows.map((r) => r.ticker as string));
    const missing = active.filter((t) => !covered.has(t));

    // Of the missing tickers, how many were covered on some *earlier* bar
    // date — i.e. this is stale coverage, not a ticker that has never once
    // been carded. That distinction is what tells a reader whether a miss is
    // "the vendor had nothing today" or "this symbol was never onboarded".
    let staleCount = 0;
    if (missing.length > 0) {
      const staleRows = await sql`
        SELECT COUNT(DISTINCT ticker) AS c FROM ticker_cards
        WHERE universe = ${universe} AND ticker = ANY(${missing})
      `;
      staleCount = Number(staleRows[0]?.c ?? 0);
    }

    return {
      expected: active.length,
      filled: covered.size,
      missing: missing.slice(0, 50),
      missingCount: missing.length,
      staleCount,
      queryFailed: false,
    };
  } catch (err) {
    console.error(`[ticker-cards] coverageForUniverseAndDate failed: ${errMsg(err)}`);
    return { expected: 0, filled: 0, missing: [], missingCount: 0, staleCount: 0, queryFailed: true };
  }
}

/**
 * The newest `bar_date` anywhere in `ticker_cards`, as `YYYY-MM-DD`, or null
 * when the table is empty or unreadable.
 *
 * This is the one symptom that survives every possible cause of a broken
 * pipeline (Phase 1.5): if the *writer* is down, no assertion inside the writer
 * can fire, but the newest card silently ages. A check that reads this from
 * outside the write path catches the outage on day one instead of day fifteen.
 */
export async function latestCardBarDate(): Promise<string | null> {
  try {
    const rows = await sql`SELECT MAX(bar_date) AS latest FROM ticker_cards`;
    const latest = rows[0]?.latest;
    return latest == null ? null : toIsoDate(latest);
  } catch (err) {
    console.error(`[ticker-cards] latestCardBarDate failed: ${errMsg(err)}`);
    return null;
  }
}

/** Stored card for one ticker+horizon, or null. Used to apply
 *  `shouldReplaceCard` in code paths that need the decision before writing. */
export async function getCard(ticker: string, horizon: Horizon): Promise<StoredCard | null> {
  try {
    const rows = await sql`
      SELECT * FROM ticker_cards
       WHERE ticker = ${ticker} AND horizon = ${horizon} LIMIT 1
    `;
    return rows.length ? rowToStored(rows[0]) : null;
  } catch {
    return null;
  }
}

/** Re-exported so callers deciding a write can share the ingest rule. */
export { shouldReplaceCard };

/**
 * A Postgres `date` column as a `YYYY-MM-DD` string.
 *
 * The driver hands back a JS `Date` for `date` columns, and `String(date)`
 * renders it in **local** time — so `String(d).slice(0, 10)` produced
 * `"Tue Aug 18"` for a bar dated 2026-08-19: not merely a formatting slip but
 * an off-by-one day for anyone west of UTC, and a string no date parser
 * accepts. `bar_date` is a calendar date with no time component, so it is read
 * back in UTC, where the driver placed it.
 *
 * Strings pass through untouched — some call paths hand this a value that is
 * already `YYYY-MM-DD`, and re-parsing those through `Date` would reintroduce
 * exactly the timezone shift this exists to avoid.
 */
function toIsoDate(value: unknown): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  }
  return String(value ?? "").slice(0, 10);
}

function rowToStored(row: Record<string, unknown>): StoredCard {
  return {
    ticker: row.ticker as string,
    universe: row.universe as CardUniverse,
    horizon: row.horizon as Horizon,
    stateKey: row.state_key as string,
    taxonomyVersion: row.taxonomy_version as string,
    tokens: row.tokens as StoredCard["tokens"],
    score: Number(row.score),
    scoreVersion: row.score_version as string,
    action: row.action as StoredCard["action"],
    dataQuality: Number(row.data_quality),
    missingFields: (row.missing_fields as StoredCard["missingFields"]) ?? [],
    source: row.source as string,
    sourceRunId: (row.source_run_id as string | null) ?? null,
    barDate: toIsoDate(row.bar_date),
    computedAt: String(row.computed_at),
    isFinal: (row.is_final as boolean | null | undefined) ?? true,
    observedAt: row.observed_at == null ? null : String(row.observed_at),
    confluenceTechnical: row.confluence_technical == null ? null : Number(row.confluence_technical),
    newsScore: row.news_score == null ? null : Number(row.news_score),
    newsVote: row.news_vote == null ? null : Number(row.news_vote),
    newsWeightVersion: (row.news_weight_version as string | null) ?? null,
  };
}

function rowToRanked(row: Record<string, unknown>): RankedCard {
  return { ...rowToStored(row), groundingHits: Number(row.grounding_hits ?? 0) };
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Ranked cards from **both tails** of the score distribution — the strongest
 * bulls and the strongest bears — for one horizon.
 *
 * `topCards` orders by `score DESC`, which is right for a "top signals" feed
 * but wrong for anything that needs both directions. Taking the first N rows of
 * a signed ordering yields the N most *bullish* cards; the bears are at the
 * other end of the table, past the cut. That is survivable on a small universe
 * where N approaches the row count, and silently wrong as the universe grows:
 * at ~950 tickers the head of the ordering is almost entirely bullish, so a
 * caller splitting those rows by direction finds few or no bears and fills its
 * bear side with whatever weak negatives happened to survive — or comes up
 * short of its target count with no error.
 *
 * So this takes `perSide` from each end explicitly. A card sitting in both
 * tails is impossible (a score is either ≥ 0 or < 0), but the UNION is written
 * as a set union anyway so a future non-monotonic ordering can't double-count.
 *
 * Returns at most `perSide * 2` rows, ordered `score DESC` — i.e. bulls
 * strongest-first, then bears weakest-first with the most negative last.
 * Callers that want "strongest first" on both sides should rank by
 * `Math.abs(score)` themselves (see `selectCohort`).
 */
export async function bipolarCards(
  horizon: Horizon,
  perSide = 100,
  universe: UniverseScope = "stock",
): Promise<RankedCard[]> {
  try {
    const rows = await sql`
      WITH eligible AS (
        SELECT c.*, COUNT(g.state_key) AS grounding_hits
          FROM ticker_cards c
          LEFT JOIN grounding_pack g
                 ON g.state_key = c.state_key
                AND g.taxonomy_version = c.taxonomy_version
         WHERE c.horizon = ${horizon}
           AND c.data_quality >= 0.8
           AND c.missing_fields = '{}'
           AND c.is_final = true
           AND (${universe} = 'all' OR c.universe = ${universe})
         GROUP BY c.ticker, c.horizon
      ),
      bulls AS (
        SELECT * FROM eligible ORDER BY score DESC, computed_at DESC LIMIT ${perSide}
      ),
      bears AS (
        SELECT * FROM eligible ORDER BY score ASC,  computed_at DESC LIMIT ${perSide}
      )
      SELECT * FROM bulls
      UNION
      SELECT * FROM bears
      ORDER BY score DESC, computed_at DESC
    `;
    return rows.map(rowToRanked);
  } catch (err) {
    console.error(`[ticker-cards] bipolarCards failed: ${errMsg(err)}`);
    return [];
  }
}
