/**
 * POST /api/pipeline/followed-tickers-select — monthly cohort selection.
 *
 * docs/tickers-followed.md §"How the cohort is chosen (monthly)", follow-up
 * item 2. Called by .github/workflows/select-followed-tickers.yml on the 1st of
 * each month.
 *
 * Ranks the signal universe via `bipolarCards()` — strongest bulls *and*
 * strongest bears, since a single `score DESC` cut returns only bulls once the
 * universe is large — splits by direction, takes the
 * 10 strongest bulls + 10 strongest bears (deterministic tie-breaks in
 * lib/shared/followed-tickers-policy.ts), stamps each with an entry price from
 * the followed-tickers price chain (live_prices → Alpaca → daily_bars, recorded
 * per pick as `price_source`), and freezes them into `followed_ticker_picks`. The pick tuple —
 * (ticker, direction, entry_price, strength, signal_category) — is the
 * benchmark item and is never updated after this.
 *
 * Auth: Bearer CRON_SECRET (not PORTAL_PUSH_SECRET — the workflow sends
 * CRON_SECRET, per the doc's "Secrets required").
 */
import { NextRequest, NextResponse } from "next/server";
import { bearerTokenMatches } from "@/lib/http-auth";
import { assertNotProductionDb, ProductionDbWriteError } from "@/lib/pipeline-db-guard";
import { bipolarCards } from "@/lib/ticker-cards-db";
import { logPipelineRun } from "@/lib/pipeline-run-log-db";
import { nyDateDaysAgo, resolveFollowedPrice } from "@/lib/followed-tickers-price";
import {
  resolveHorizon,
  resolveUniverseScope,
} from "@/lib/shared/universe-policy";
import {
  COHORT_SIDE_SIZE,
  cohortMonthOf,
  selectCohort,
  type RankableCard,
} from "@/lib/shared/followed-tickers-policy";
import {
  getCohort,
  insertCohort,
  type NewPick,
} from "@/lib/followed-tickers-db";
import { renderCohort, type CohortRow } from "@/lib/followed-tickers-render";

export const maxDuration = 300;

/**
 * How many cards to pull **from each tail** of the score distribution before
 * splitting by direction.
 *
 * This was 200 rows taken from a single `score DESC` ordering, which is the
 * most-bullish 200 — fine when the universe was small enough that 200 rows
 * reached into negative scores, and quietly broken as it grew. At ~950 tickers
 * the top 200 by signed score are effectively all bulls, so the bear side was
 * being filled from whatever weak negatives survived the cut, or left short of
 * 10 with no error raised. `bipolarCards` takes this many from each end, so
 * the bear side is ranked against real bears.
 *
 * 1000 per side is deliberately larger than the current universe: it makes the
 * query a full eligible-set scan rather than a cut, so the cohort is picked
 * from every card that passes the quality gate. The row cap still exists to
 * bound memory if the universe grows by an order of magnitude.
 */
const RANK_PER_SIDE = 1000;

/**
 * Oldest entry price the selection will accept, in calendar days. The run fires
 * on the 1st, so the newest honest close is the prior trading day, typically one
 * to four calendar days old. Seven covers a long weekend plus a holiday. Anything
 * older is a stale quote, and it would freeze a wrong entry for the whole month.
 */
const ENTRY_PRICE_MAX_AGE_DAYS = 7;

/** Log one selection attempt to the pipelines console (a dry run is logged too). */
function logSelection(
  dryRun: boolean,
  cohortMonth: string,
  attempted: number,
  priced: NewPick[],
  skipped: string[],
) {
  const priceSources = priced.reduce<Record<string, number>>((counts, p) => {
    const source = p.priceSource ?? "none";
    counts[source] = (counts[source] ?? 0) + 1;
    return counts;
  }, {});
  return logPipelineRun({
    pipeline: "followed-tickers-select",
    dryRun,
    session: null,
    itemsTotal: attempted,
    items: [],
    summary: { cohortMonth, frozen: priced.length, skippedNoPrice: skipped, priceSources },
  });
}

export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("[followed-select] CONFIG_ERROR: CRON_SECRET is not set.");
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }
  if (!bearerTokenMatches(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    assertNotProductionDb("followed-tickers-select run");
  } catch (err) {
    if (err instanceof ProductionDbWriteError) {
      console.error(`[followed-select] ${err.message}`);
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    throw err;
  }

  const body = (await req.json().catch(() => ({}))) as {
    universe?: string;
    count?: number;
    dry_run?: boolean;
  };
  const scope = resolveUniverseScope(body.universe);
  const horizon = resolveHorizon("t1");
  const sideSize = Math.max(1, Math.min(COHORT_SIDE_SIZE, Number(body.count) || COHORT_SIDE_SIZE));
  const dryRun = body.dry_run === true;

  const cohortMonth = cohortMonthOf(new Date());

  // Re-selection guard: the cohort is frozen for the month. If one already
  // exists for this cohort_month, return it and do nothing — a manual
  // re-dispatch must not re-pick.
  const existing = await getCohort(cohortMonth);
  if (existing.length > 0) {
    return NextResponse.json({
      ok: true,
      cohortMonth,
      alreadyFrozen: true,
      bulls: existing.filter((p) => p.direction === "bull").map((p) => p.ticker),
      bears: existing.filter((p) => p.direction === "bear").map((p) => p.ticker),
    });
  }

  const cards = await bipolarCards(horizon, RANK_PER_SIDE, scope);
  if (cards.length === 0) {
    return NextResponse.json(
      { ok: false, cohortMonth, error: "no ranked cards available — cannot select a cohort" },
      { status: 503 },
    );
  }

  const rankable: RankableCard[] = cards.map((c) => ({
    ticker: c.ticker,
    direction: String(c.tokens?.direction ?? ""),
    score: typeof c.score === "number" ? c.score : 0,
  }));

  const { bulls, bears } = selectCohort(rankable, sideSize);
  const chosen = [...bulls, ...bears];

  // Stamp entry prices. A pick with no live price is dropped from the cohort
  // rather than frozen with a guessed entry — the entry price is load-bearing
  // for every horizon and cannot be reconstructed later.
  const priced: NewPick[] = [];
  const skipped: string[] = [];
  const freshSince = nyDateDaysAgo(new Date(), ENTRY_PRICE_MAX_AGE_DAYS);
  for (const pick of chosen) {
    const entry = await resolveFollowedPrice(pick.ticker, { freshSince });
    if (!entry) {
      skipped.push(pick.ticker);
      continue;
    }
    const card = cards.find((c) => c.ticker === pick.ticker);
    priced.push({
      cohortMonth,
      ticker: pick.ticker,
      direction: pick.direction,
      entryPrice: entry.price,
      priceSource: entry.source,
      strength: pick.strength,
      signalCategory: card?.stateKey ?? card?.tokens?.direction ?? null,
      invalidation: null, // filled by the first daily council run
      confidence: null,
    });
  }

  if (dryRun) {
    await logSelection(true, cohortMonth, chosen.length, priced, skipped);
    return NextResponse.json({
      ok: true,
      cohortMonth,
      dryRun: true,
      bulls: priced.filter((p) => p.direction === "bull").map((p) => p.ticker),
      bears: priced.filter((p) => p.direction === "bear").map((p) => p.ticker),
      skippedNoPrice: skipped,
    });
  }

  const inserted = await insertCohort(priced);
  const runLogged = await logSelection(false, cohortMonth, chosen.length, priced, skipped);

  // The route runs on a read-only serverless FS and cannot edit the doc itself.
  // It returns the rendered *Current cohort* section so the workflow's commit
  // step can splice it between the FT:COHORT markers (see
  // lib/followed-tickers-render.ts `replaceSection`).
  const cohortRows: CohortRow[] = inserted.map((p) => ({
    ticker: p.ticker,
    direction: p.direction,
    added: p.cohortMonth,
    entry: p.entryPrice,
    latestSignal: "—",
    backtest: "—",
    council: "—",
    judge: null,
    daysHeld: null,
    thesisHolding: true,
  }));

  return NextResponse.json({
    ok: true,
    cohortMonth,
    universe: scope,
    frozen: inserted.length,
    bulls: inserted.filter((p) => p.direction === "bull").map((p) => p.ticker),
    bears: inserted.filter((p) => p.direction === "bear").map((p) => p.ticker),
    skippedNoPrice: skipped,
    runLogged,
    renderedCohort: renderCohort(cohortRows, `${cohortMonth} (${inserted.length} picks)`),
  });
}
