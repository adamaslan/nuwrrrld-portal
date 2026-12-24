/**
 * POST /api/pipeline/hydrate-universe
 *
 * The zero-AI-cost coverage lane. A scheduled compute job (Modal, or gcp3's
 * existing /signals payload for the ETF universe) posts per-symbol indicator
 * rows here; this route discretizes them with `toStateKey()`, scores them in
 * code, and upserts `ticker_cards`.
 *
 * **This endpoint never calls a model.** That is its whole reason for existing:
 * coverage becomes free, so it stops competing with the interactive AI budget
 * (docs/max-coverage-simplest-path.md). The model is spent separately, on the
 * top of the ranking only, by /api/pipeline/precompute-ai.
 *
 * Auth: Bearer PORTAL_PUSH_SECRET — server-to-server, same contract as
 * /api/pipeline/precompute-ai and /api/signals/drain. Never user-facing.
 * GET and POST also take HYDRATION_PUSH_SECRET, the hydration job's own
 * credential. PUT (universe membership) does not.
 *
 * The batch contract is deliberately per-symbol rather than all-or-nothing: a
 * delisted ticker or a vendor miss arrives as `status: "error"` and is counted,
 * while every other symbol in the batch still lands. Full-universe hydration is
 * only robust if one bad symbol cannot poison 4,300 good ones.
 *
 * Why the compute host does not write Neon directly: keeping the database
 * contract, validation, idempotency and CONFIG_ERROR behavior in one place
 * means the scheduler holds a push secret and a vendor key, never a database
 * URL or a model key.
 */
import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { ALPACA_FEED, LOOKBACK_DAYS } from "@/lib/shared/hydration-constants";
import { newYorkDate } from "@/scripts/lib/hydrate-indicators.mjs";
import { isHydrationCaller, requireHydrationAccess, requirePushSecret } from "@/lib/pipeline-auth";
import { buildCard, type CardUniverse, type FrameStats } from "@/lib/shared/card-policy";
import { isCryptoShaped, normalizeTicker } from "@/lib/shared/signal-policy";
import {
  coverageForDate,
  coverageForUniverseAndDate,
  latestCardBarDate,
  listActiveTickers,
  upsertCards,
  upsertUniverse,
  type StoredCard,
} from "@/lib/ticker-cards-db";
import type { Horizon, SignalStateInput, VerdictDirection } from "@/lib/grounding/taxonomy";
import { logPipelineRun, type RunItem } from "@/lib/pipeline-run-log-db";
import { isUnservableRow, settleUnservable, unservableWithinCeiling } from "@/lib/shared/hydrate-rows";
import { computeBatchCoverage, computeRunStatus, deriveRunStatus, finalizedHydrationStatus } from "@/lib/shared/run-status";

/** Which compute host actually ran the batch. Optional: an older caller that
 *  omits it logs `host: null` rather than failing the request — this is
 *  observability, not a contract the ingest path should enforce. */
type HydrateHost = "gha" | "modal" | "gcp" | "local";

export const maxDuration = 300;

const TAG = "hydrate-universe";
/** Raise when the job needs something from this route that older portals lack.
 *  Keep in step with deploy/hydration-job/run.mjs. */
const HYDRATION_CONTRACT = 1;

/** Both horizons are computed for every row: the taxonomy produces a distinct
 *  state per horizon, and neither costs anything, so storing one would be an
 *  arbitrary loss of coverage. */
const HORIZONS: Horizon[] = ["t1", "t2"];

/** Upper bound per request, independent of what the caller sends. A hydration
 *  job is expected to chunk; a single unbounded batch is a timeout waiting to
 *  happen and gives no partial progress when it fails. */
const MAX_ROWS_PER_BATCH = 500;

interface HydrateRow {
  ticker: string;
  status?: "ok" | "error";
  rsi?: number | null;
  macdCross?: "bullish" | "bearish" | null;
  adx?: number | null;
  volatilityPercentile?: number | null;
  confluenceScore?: number | null;
  direction?: VerdictDirection | null;
  /** Bar-series health measured by the compute host (Phase 3.2). Optional: a
   *  host that omits it makes `dataQuality` fall back to field-completeness. */
  frameStats?: {
    barCount?: number;
    nanRatio?: number;
    staleTradingDays?: number | null;
  } | null;
  error?: string;
  /** "unservable" = the vendor has no bars for the symbol (not a run fault).
   *  Hosts that omit it keep the old behaviour: counted as an upstream error. */
  errorKind?: "unservable" | "compute";
}

interface HydrateBody {
  runId?: string;
  deferRunLog?: boolean;
  complete?: boolean;
  items?: RunItem[];
  summary?: Record<string, unknown>;
  source?: string;
  universe?: CardUniverse;
  barDate?: string;
  /** false for a midday run whose daily bar is still forming. Default true. */
  isFinal?: boolean;
  /** ISO timestamp captured by the compute host before it started computing
   *  this batch — the batch's generation time, distinct from `computedAt`
   *  (set below from the portal's own write-time clock). Carrying this
   *  through lets `upsertCards` break an equal-quality partial-vs-partial tie
   *  by generation order instead of arrival order, so a batch that was
   *  computed first but POSTed late cannot overwrite a fresher one. Absent
   *  for callers that predate this (falls back to the pre-existing
   *  quality-only tie-break). */
  observedAt?: string;
  rows?: HydrateRow[];
  /** Which compute host is posting this chunk. See lib/pipeline-run-log-db.ts. */
  host?: HydrateHost;
}

/**
 * GET — the active ticker list the hydration job walks.
 *
 * Exists so the compute host can read the universe without a database URL:
 * the same reason writes go through this route. Same bearer contract as POST.
 */
export async function GET(req: NextRequest) {
  const auth = requireHydrationAccess(req, TAG);
  if (auth) return auth;

  const params = new URL(req.url).searchParams;

  // ?meta=contract — read-only. The hydration job asks before its first write,
  // so a portal that was rolled back is found while nothing has changed.
  if (params.get("meta") === "contract") {
    return NextResponse.json({
      hydrationContract: HYDRATION_CONTRACT,
      caller: isHydrationCaller(req) ? "hydration" : "push",
    });
  }

  // ?meta=freshness — the newest bar_date in ticker_cards and how many trading
  // days stale it is. Read from outside the write path so a broken writer is
  // still detectable (Phase 1.5). scripts/check-card-freshness.mjs consumes it.
  if (params.get("meta") === "freshness") {
    const latestBarDate = await latestCardBarDate();
    const staleTradingDays = latestBarDate ? tradingDaysBetween(latestBarDate, todayIso()) : null;
    return NextResponse.json({ ok: true, latestBarDate, staleTradingDays });
  }

  if (params.get("meta") === "session-coverage") {
    const barDate = params.get("barDate") ?? "";
    const final = params.get("final");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(barDate) || (final !== "true" && final !== "false")) {
      return NextResponse.json({ error: "barDate and final are required" }, { status: 400 });
    }
    const rows = await sql`
      SELECT COUNT(*) AS active, COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM ticker_cards c WHERE c.ticker = u.ticker AND c.bar_date = ${barDate}
          AND (NOT ${final === "true"} OR c.is_final)
      )) AS covered, COUNT(*) FILTER (WHERE (
        SELECT COUNT(*) FROM ticker_cards c WHERE c.ticker = u.ticker AND c.bar_date = ${barDate}
          AND (NOT ${final === "true"} OR c.is_final)
      ) >= ${HORIZONS.length}) AS complete FROM ticker_universe u WHERE u.active
    `;
    return NextResponse.json({ barDate, final: final === "true", active: Number(rows[0]?.active), covered: Number(rows[0]?.covered), complete: Number(rows[0]?.complete) });
  }

  if (params.get("meta") === "bars") {
    const symbols = (params.get("symbols") ?? "").split(",").map(normalizeTicker);
    if (!symbols.length || symbols.length > 150 || symbols.some((s) => !s)) {
      return NextResponse.json({ error: "1–150 valid symbols required" }, { status: 400 });
    }
    const history = await sql`
      SELECT ticker, bar_date::text, open, high, low, close, volume
      FROM daily_bars WHERE ticker = ANY(${symbols})
        AND feed = ${ALPACA_FEED} AND adjustment = 'split'
        AND bar_date >= CURRENT_DATE - ${LOOKBACK_DAYS}::int
      ORDER BY ticker, bar_date
    `;
    const bars: Record<string, { t: string; o: number; h: number; l: number; c: number; v: number }[]> = {};
    for (const row of history) {
      (bars[row.ticker] ??= []).push({ t: row.bar_date + "T12:00:00Z", o: row.open,
        h: row.high, l: row.low, c: row.close, v: row.volume });
    }
    return NextResponse.json({ ok: true, feed: ALPACA_FEED, bars });
  }

  const universeParam = params.get("universe");
  const universe: CardUniverse | undefined =
    universeParam === "etf" || universeParam === "stock" ? universeParam : undefined;

  const tickers = await listActiveTickers(universe);
  return NextResponse.json({ ok: true, universe: universe ?? "all", count: tickers.length, tickers });
}

/** Cap on one PUT so a malformed script can't wedge an unbounded write; the
 *  caller (scripts/seed-universe.mjs) already chunks well under this. */
const MAX_UNIVERSE_ENTRIES_PER_CALL = 1000;

/**
 * PUT — register ticker membership with no card implied.
 *
 * Deliberately separate from POST: registering that AAPL is now part of the
 * tracked universe is not the same fact as "AAPL was just measured", and a
 * membership-only write must never appear to be a bar of real signal data.
 * This is what scripts/seed-universe.mjs (S&P 500 / Nasdaq-100 constituents)
 * calls, and what a future index-rebalance job would call too.
 */
export async function PUT(req: NextRequest) {
  const auth = requirePushSecret(req, TAG);
  if (auth) return auth;

  const body = (await req.json().catch(() => ({}))) as {
    entries?: { ticker: string; universe?: CardUniverse; name?: string }[];
  };
  const entries = Array.isArray(body.entries) ? body.entries : [];

  if (entries.length === 0) {
    return NextResponse.json({ ok: true, registered: 0, rejected: [] });
  }
  if (entries.length > MAX_UNIVERSE_ENTRIES_PER_CALL) {
    return NextResponse.json(
      { error: `too many entries: ${entries.length}, max ${MAX_UNIVERSE_ENTRIES_PER_CALL}` },
      { status: 413 },
    );
  }

  const clean: { ticker: string; universe: CardUniverse; name?: string }[] = [];
  const rejected: string[] = [];
  for (const entry of entries) {
    // Crypto is rejected at the shape, before normalization: the session-calendar
    // math downstream is wrong for a 24/7 asset regardless of which seeder sent
    // it. See isCryptoShaped() and Phase 2.4 of the three-phase plan.
    if (isCryptoShaped(entry?.ticker)) {
      rejected.push(String(entry?.ticker ?? ""));
      continue;
    }
    const ticker = normalizeTicker(entry?.ticker);
    if (!ticker) {
      rejected.push(String(entry?.ticker ?? ""));
      continue;
    }
    clean.push({ ticker, universe: entry.universe === "etf" ? "etf" : "stock", name: entry.name });
  }

  const registered = await upsertUniverse(clean);
  console.log(`[hydrate-universe] PUT registered=${registered} rejected=${rejected.length}`);

  return NextResponse.json({ ok: true, registered, rejected: rejected.slice(0, 25) });
}

export async function POST(req: NextRequest) {
  const auth = requireHydrationAccess(req, TAG);
  if (auth) return auth;

  const body = (await req.json().catch(() => ({}))) as HydrateBody;

  const source = typeof body.source === "string" && body.source ? body.source : null;
  const universe: CardUniverse = body.universe === "etf" ? "etf" : "stock";
  const barDate = normalizeBarDate(body.barDate);
  const isFinal = body.isFinal !== false;
  const observedAt = typeof body.observedAt === "string" && body.observedAt ? body.observedAt : null;
  const rows = Array.isArray(body.rows) ? body.rows : [];

  // Provenance is required, not optional: without `source` and `barDate` a card
  // cannot be selectively replaced when one vendor turns out to have been wrong.
  if (!source) {
    return NextResponse.json({ error: "source is required" }, { status: 400 });
  }
  if (!barDate) {
    return NextResponse.json({ error: "barDate must be YYYY-MM-DD" }, { status: 400 });
  }
  if (body.complete === true) {
    if (!body.runId || !Array.isArray(body.items) || body.items.length > 20_000 ||
        body.items.some((item) => !item || typeof item.subject !== "string" ||
          item.model !== null || !["ok", "fail", "skip", "empty"].includes(item.outcome))) {
      return NextResponse.json({ error: "valid runId and zero-model items required" }, { status: 400 });
    }
    const unservableCount = Number(body.summary?.unservable ?? 0);
    const total = Number(body.summary?.total ?? body.items.length);
    const batchStatus = unservableWithinCeiling(unservableCount, total)
      ? deriveRunStatus(body.items) : "fail";
    const { queryFailed, ...universeCoverage } = await coverageForUniverseAndDate(universe, barDate);
    const status = finalizedHydrationStatus(batchStatus, { ...universeCoverage, queryFailed });
    const batchCoverage = { expected: body.items.filter(item => item.outcome !== "skip").length,
      filled: body.items.filter(item => item.outcome === "ok").length };
    const logged = await logPipelineRun({ pipeline: "hydrate-universe", dryRun: false,
      session: body.runId, upsertSession: true, itemsTotal: body.items.length,
      items: body.items, status, host: body.host ?? null,
      coverage: universeCoverage,
      summary: { ...body.summary, source, barDate, complete: true, batchStatus, batchCoverage,
        coverageQueryFailed: queryFailed, universe,
        coverageScope: "current-active-tickers-any-horizon-at-bar-date" } });
    return NextResponse.json({ ok: logged, logged, status, runId: body.runId });
  }
  if (rows.length === 0) {
    return NextResponse.json({ ok: true, written: 0, skipped: 0, failed: 0, rejected: [], note: "empty batch" });
  }
  if (rows.length > MAX_ROWS_PER_BATCH) {
    return NextResponse.json(
      { error: `batch too large: ${rows.length} rows, max ${MAX_ROWS_PER_BATCH}` },
      { status: 413 },
    );
  }

  const cards: StoredCard[] = [];
  const rejected: { ticker: string; reason: string }[] = [];
  /** Symbols the compute job explicitly reported as failed. Counted and
   *  returned, never written — the previous good card for that ticker is left
   *  untouched, so a vendor miss degrades to "yesterday's data" not "no data". */
  const upstreamErrors: { ticker: string; reason: string }[] = [];

  /** Symbols the vendor cannot serve at all. Not an upstream fault: they are
   *  excluded from batch coverage and logged as `skip`, so a fixed set of dead
   *  symbols cannot stamp every batch holding two of them `fail`. */
  const unservable: { ticker: string; reason: string }[] = [];

  for (const row of rows) {
    // Same shape rejection as PUT above: an authenticated compute host could
    // otherwise persist a crypto-shaped card straight through POST, bypassing
    // the registration-time guard entirely. CodeRabbit review, PR #101.
    if (isCryptoShaped(row?.ticker)) {
      rejected.push({ ticker: String(row?.ticker ?? ""), reason: "crypto-shaped ticker" });
      continue;
    }
    const ticker = normalizeTicker(row?.ticker);
    if (!ticker) {
      rejected.push({ ticker: String(row?.ticker ?? ""), reason: "invalid ticker" });
      continue;
    }
    if (isUnservableRow(row)) {
      unservable.push({ ticker, reason: row.error ?? "no vendor bars" });
      continue;
    }
    if (row.status === "error") {
      upstreamErrors.push({ ticker, reason: row.error ?? "upstream error" });
      continue;
    }

    const input: SignalStateInput = {
      rsi: numOrNull(row.rsi),
      // Three-way, not two: "bullish"/"bearish" are crosses, an explicit null
      // means MACD was computed and found no cross, and an omitted key means it
      // was never computed. Collapsing the last two would score every quiet
      // tape as though its MACD had failed to fetch.
      macdCross: macdOrMissing(row),
      adx: numOrNull(row.adx),
      volatilityPercentile: numOrNull(row.volatilityPercentile),
      confluenceScore: numOrNull(row.confluenceScore),
      direction: isDirection(row.direction) ? row.direction : null,
    };

    const frameStats = parseFrameStats(row.frameStats);
    for (const horizon of HORIZONS) {
      const card = buildCard(ticker, universe, input, horizon, frameStats);
      cards.push({ ...card, source, sourceRunId: body.runId ?? null, barDate, isFinal, computedAt: new Date().toISOString(), observedAt });
    }
  }

  // A few dead symbols are normal; a large share of a request with no bars is
  // what a vendor outage looks like. Past the ceiling they count as upstream
  // errors again so the run cannot go green on skips.
  if (!body.deferRunLog) settleUnservable(unservable, upstreamErrors, rows.length);

  // Register every ticker we are about to card. `ticker_cards` has a foreign
  // key onto `ticker_universe`, so a symbol seen for the first time must be
  // admitted before its card can land. The hydration credential may not change
  // membership (nor may it PUT): its job only sends tickers that are already
  // active, and a card for an unknown one fails on that key.
  const seen = [...new Set(cards.map((c) => c.ticker))];
  if (!isHydrationCaller(req)) await upsertUniverse(seen.map((ticker) => ({ ticker, universe })));

  const outcomes = await upsertCards(cards);
  const written = outcomes.filter((o) => o.outcome === "written").length;
  const skipped = outcomes.filter((o) => o.outcome === "skipped").length;
  const failed = outcomes.filter((o) => o.outcome === "failed");

  const coverage = await coverageForDate(barDate);

  console.log(
    `[hydrate-universe] run=${body.runId ?? "-"} source=${source} bar=${barDate} ` +
      `tickers=${seen.length} written=${written} skipped=${skipped} failed=${failed.length} ` +
      `upstreamErrors=${upstreamErrors.length} unservable=${unservable.length} coverage=${coverage.covered}/${coverage.active}`,
  );

  // Design 1 (docs/modal-pipeline-status.md): every pipeline reports coverage,
  // not just crash/no-crash — this was the single largest reporting gap the
  // doc identified (zero pipeline_run_log rows for the busiest pipeline).
  // `expected`/`filled` are scoped to *this request's* universe, since a
  // caller posts stocks and ETFs as separate chunks. Logged once per chunk
  // (not once per run) so a wedged multi-chunk run still leaves a partial
  // trail instead of nothing.
  const { queryFailed, ...universeCoverage } = await coverageForUniverseAndDate(universe, barDate);
  // Grade the batch on its own rows. Grading it against universe-wide coverage
  // marked every early batch of a chunked run `fail` (28 of 30 rows a night)
  // while each reported `failed: 0`. Universe coverage is still stored in the
  // `coverage` column so the nightly total stays queryable, and a failed
  // coverage query is noted in the summary rather than failing a clean batch.
  const batchCoverage = computeBatchCoverage(
    [...seen, ...upstreamErrors.map((e) => e.ticker)],
    new Set(failed.map((o) => o.ticker)),
    new Set(upstreamErrors.map((e) => e.ticker)),
  );
  const runStatus = computeRunStatus(batchCoverage);
  const items: RunItem[] = [
    ...outcomes.map((o, index) => ({
      subject: `${o.ticker}:${cards[index].horizon}`,
      model: null,
      outcome: (o.outcome === "written" ? "ok" : o.outcome === "failed" ? "fail" : "skip") as RunItem["outcome"],
    })),
    ...upstreamErrors.map((e) => ({ subject: e.ticker, model: null, outcome: "fail" as const })),
    ...unservable.map((u) => ({ subject: u.ticker, model: null, outcome: "skip" as const })),
    ...rejected.map((r) => ({ subject: r.ticker, model: null, outcome: "skip" as const })),
  ];
  if (!body.deferRunLog) await logPipelineRun({
    pipeline: "hydrate-universe",
    dryRun: false,
    session: body.runId ?? null,
    itemsTotal: items.length,
    items,
    host: body.host ?? null,
    status: runStatus,
    coverage: universeCoverage,
    summary: {
      universe,
      source,
      barDate,
      written,
      skipped,
      failed: failed.length,
      unservable: unservable.length,
      unservableTickers: unservable.slice(0, 25).map((u) => u.ticker),
      batchCoverage,
      coverageQueryFailed: queryFailed,
    },
  });

  return NextResponse.json({
    ok: true,
    runId: body.runId ?? null,
    source,
    barDate,
    tickers: seen.length,
    runItems: items,
    status: runStatus,
    batchCoverage,
    written,
    skipped,
    failed: failed.length,
    failures: failed.slice(0, 25),
    upstreamErrors: upstreamErrors.slice(0, 25),
    unservable: unservable.slice(0, 25),
    unservableCount: unservable.length,
    rejected: rejected.slice(0, 25),
    coverage,
    // Stated explicitly so the contract is visible in every response: this lane
    // is free, and any future change that spends quota here breaks the design.
    modelCalls: 0,
  });
}

function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * A well-formed `FrameStats`, or null when the host sent nothing usable.
 * `barCount` and `nanRatio` are required for the object to count; a missing
 * `staleTradingDays` is allowed (older compute hosts, or a series whose last
 * bar date could not be read) and passes through as null.
 */
function parseFrameStats(raw: HydrateRow["frameStats"]): FrameStats | null {
  if (!raw || typeof raw !== "object") return null;
  const barCount = numOrNull(raw.barCount);
  const nanRatio = numOrNull(raw.nanRatio);
  if (barCount === null || nanRatio === null) return null;
  // Reject out-of-range values rather than passing them through: a negative
  // barCount, a nanRatio outside [0,1], or a negative staleTradingDays would
  // otherwise skip the corresponding quality deduction in barQuality() and let
  // a malformed row persist as a full-quality (data_quality=1) card, entering
  // the >=0.8 ranking path with silently wrong numbers. CodeRabbit review, PR #101.
  if (barCount < 0 || nanRatio < 0 || nanRatio > 1) return null;
  const staleTradingDays = numOrNull(raw.staleTradingDays);
  if (staleTradingDays !== null && staleTradingDays < 0) return null;
  return {
    barCount,
    nanRatio,
    staleTradingDays,
  };
}

/**
 * Preserves the three-way MACD distinction across the wire. A row that omits
 * `macdCross` entirely yields `undefined` (not computed → counted as missing);
 * an explicit `null` yields `null` (computed, no cross → a real observation).
 */
function macdOrMissing(row: HydrateRow): "bullish" | "bearish" | null | undefined {
  if (!("macdCross" in row)) return undefined;
  return row.macdCross === "bullish" || row.macdCross === "bearish" ? row.macdCross : null;
}

function isDirection(v: unknown): v is VerdictDirection {
  return v === "bullish" || v === "bearish" || v === "neutral";
}

/** Accepts YYYY-MM-DD only. A loose Date parse would silently turn a malformed
 *  date into "today", which is exactly how a stale batch overwrites fresh cards. */
function normalizeBarDate(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : v;
}

function todayIso(): string {
  return newYorkDate(new Date());
}

/** Weekdays strictly between two ISO dates (UTC), i.e. trading sessions the
 *  later date is ahead of the earlier. Holidays are not netted out — being off
 *  by one around a holiday week does not change the freshness verdict. */
function tradingDaysBetween(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T00:00:00Z`);
  const to = new Date(`${toIso}T00:00:00Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) return 0;
  let count = 0;
  const cursor = new Date(from);
  while (cursor < to) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    // Strictly-between means `to` itself is never counted, even though it
    // passed the loop guard before this increment — the increment can land
    // the cursor exactly on `to`. Without this check, tradingDaysBetween on
    // two consecutive calendar days counted 1 instead of the correct 0.
    // CodeRabbit review, PR #101.
    if (cursor >= to) break;
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) count++;
  }
  return count;
}
