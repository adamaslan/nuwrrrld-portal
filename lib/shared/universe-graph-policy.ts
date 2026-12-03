/**
 * universe-graph-policy — pure, dependency-free shaping for the full-universe
 * graphs (docs/NUAI-SIGNALS-01-full-universe-plan.md, Phase 3).
 *
 * Everything here turns already-loaded card rows into the series a chart
 * draws, and decides what the page says when the data is missing, stale, or
 * from a partial run. Nothing does I/O, so the decisions are unit-testable
 * without DATABASE_URL, the same split `universe-policy.ts` makes.
 *
 * Empty and stale states are decisions, not afterthoughts: a graph built from
 * a partial nightly run must say so, or a quiet-looking day reads as a quiet
 * market.
 */
import type { CardAction, CardUniverse } from "./card-policy";

/** One stored card, reduced to the fields the graphs read. */
export interface UniverseGraphRow {
  ticker: string;
  universe: CardUniverse;
  action: CardAction;
  score: number;
  /** Session the card describes (YYYY-MM-DD), not when it was written. */
  barDate: string;
  /** Producer run that wrote the card (`ticker_cards.source_run_id`). Null for cards written before run ids existed. */
  sourceRunId?: string | null;
}

/** Which producer runs the shown cards came from, so the page can name its lineage. */
export interface RunLineage {
  /** Distinct run ids, sorted. One entry means a single run wrote the whole view. */
  runIds: string[];
  /** Cards with no run id: they cannot be attributed to a run. */
  unattributed: number;
}

export function runLineage(rows: readonly Pick<UniverseGraphRow, "sourceRunId">[]): RunLineage {
  const ids = new Set<string>();
  let unattributed = 0;
  for (const row of rows) {
    if (row.sourceRunId) ids.add(row.sourceRunId);
    else unattributed += 1;
  }
  return { runIds: [...ids].sort(), unattributed };
}

/** One day of the stacked action timeline. */
export interface DailyActionCount {
  date: string;
  buy: number;
  hold: number;
  sell: number;
  total: number;
}

/** Count BUY / HOLD / SELL per session, oldest first, so a timeline reads left to right. */
export function dailyActionCounts(rows: readonly UniverseGraphRow[]): DailyActionCount[] {
  const byDate = new Map<string, DailyActionCount>();
  for (const r of rows) {
    let day = byDate.get(r.barDate);
    if (!day) {
      day = { date: r.barDate, buy: 0, hold: 0, sell: 0, total: 0 };
      byDate.set(r.barDate, day);
    }
    if (r.action === "BUY") day.buy++;
    else if (r.action === "SELL") day.sell++;
    else day.hold++;
    day.total++;
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Number of score buckets in the distribution: 0–9, 10–19, … 90–100. */
export const SCORE_BUCKET_COUNT = 10;

export interface ScoreBucket {
  /** Inclusive lower bound of the bucket. */
  from: number;
  count: number;
}

export interface ScoreDistribution {
  buckets: ScoreBucket[];
  /** Rows whose score was not a finite number. Counted, never silently dropped. */
  invalid: number;
}

/**
 * Bucket scores into ten equal bands. A score of exactly 100 lands in the top
 * band rather than an eleventh one, and out-of-range values clamp to the
 * nearest band. A non-finite score is counted in `invalid`: a missing score is
 * a data problem to show, not a zero to hide.
 */
export function scoreDistribution(rows: readonly Pick<UniverseGraphRow, "score">[]): ScoreDistribution {
  const buckets: ScoreBucket[] = Array.from({ length: SCORE_BUCKET_COUNT }, (_, i) => ({
    from: i * 10,
    count: 0,
  }));
  let invalid = 0;
  for (const r of rows) {
    if (!Number.isFinite(r.score)) {
      invalid++;
      continue;
    }
    const index = Math.min(SCORE_BUCKET_COUNT - 1, Math.max(0, Math.floor(r.score / 10)));
    buckets[index].count++;
  }
  return { buckets, invalid };
}

/** One tile of the heatmap: one ticker, coloured by its action and score. */
export interface HeatmapCell {
  ticker: string;
  universe: CardUniverse;
  action: CardAction;
  score: number;
}

/**
 * Heatmap tiles, strongest score first. Ties break on ticker so the layout is
 * the same on every render. Rows with a non-finite score are left out here, and
 * `scoreDistribution` is where they are counted.
 */
export function heatmapCells(rows: readonly UniverseGraphRow[]): HeatmapCell[] {
  return rows
    .filter((r) => Number.isFinite(r.score))
    .map(({ ticker, universe, action, score }) => ({ ticker, universe, action, score }))
    .sort((a, b) => b.score - a.score || (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0));
}

/** What the page should say about the data it is showing. */
export type UniverseDataState =
  /** No rows at all: the aggregate has never been written. */
  | "missing"
  /** The newest session is older than the allowed age. */
  | "stale"
  /** The newest run finished only part of the universe. Its numbers are shown, labelled. */
  | "partial"
  /** Newest session is within the allowed age and the run completed. */
  | "fresh";

export const UNIVERSE_DATA_LABEL: Record<UniverseDataState, string> = {
  missing: "No universe data has been written yet.",
  stale: "The newest universe data is older than the allowed age.",
  partial: "The newest run covered only part of the universe. Counts are partial.",
  fresh: "Universe data is current.",
};

/** Default allowed age, in calendar days. A weekend-spanning run is still fresh on Monday. */
export const DEFAULT_MAX_AGE_DAYS = 3;

export interface UniverseFreshnessInput {
  /** Newest session date in the aggregate (YYYY-MM-DD), or null when there are no rows. */
  latestBarDate: string | null;
  /** True when the newest run recorded fewer symbols than it attempted. */
  runPartial: boolean;
  now: Date;
  maxAgeDays?: number;
}

export interface UniverseFreshness {
  state: UniverseDataState;
  /** Whole calendar days since `latestBarDate`, or null when unknown. */
  ageDays: number | null;
}

/**
 * Classify the universe data. Order matters: no rows is `missing` before any
 * age check; `stale` wins over `partial` because a stale partial run is the
 * more urgent thing to say.
 */
export function universeFreshness(input: UniverseFreshnessInput): UniverseFreshness {
  if (input.latestBarDate === null) return { state: "missing", ageDays: null };
  const d = new Date(`${input.latestBarDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return { state: "missing", ageDays: null };
  const today = Date.UTC(input.now.getUTCFullYear(), input.now.getUTCMonth(), input.now.getUTCDate());
  const ageDays = Math.max(0, Math.floor((today - d.getTime()) / 86_400_000));
  const maxAge = input.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  if (ageDays > maxAge) return { state: "stale", ageDays };
  if (input.runPartial) return { state: "partial", ageDays };
  return { state: "fresh", ageDays };
}
