/**
 * card-policy — pure, dependency-free scoring and quality logic for
 * `ticker_cards`, the full-universe signal layer.
 *
 * The thesis (docs/max-coverage-simplest-path.md): coverage is expensive only
 * because the unit of coverage is an AI narrative. A *token card* — the
 * discretized tuple `lib/grounding/taxonomy.ts` already produces — costs no
 * quota, so every ticker can be covered while the model is spent only on the
 * top of the ranking.
 *
 * Split from card-db.ts for the same reason signal-policy.ts is split from
 * signal-lookup.ts: that module imports `@/lib/db`, which throws at import time
 * when DATABASE_URL is unset. Nothing here does I/O.
 */
import {
  TAXONOMY_VERSION,
  toStateKey,
  toStateKeyParts,
  type Horizon,
  type SignalStateInput,
  type StateKeyParts,
} from "@/lib/grounding/taxonomy";

/** Bump when the scorer's weights or action boundaries change, so two
 *  incompatible scores can never compete in one ranking unnoticed. */
export const CARD_SCORE_VERSION = "CARD_SCORE_V1";

/** Which engine produced a card. The two universes must never overlap: gcp3
 *  owns ETF rows, the hydration lane owns stock rows. Recorded per row so a
 *  bad vendor batch is traceable and selectively replaceable. */
export type CardUniverse = "etf" | "stock";

/** The five inputs `SignalStateInput` discretizes. Any missing one is allowed,
 *  but it must be *counted* — `toStateKeyParts()` defaults absent values into
 *  neutral-looking buckets, so without this list "neutral because the market is
 *  quiet" and "neutral because the fetch failed" become the same card. */
export const CARD_INPUT_FIELDS = [
  "rsi",
  "macdCross",
  "adx",
  "volatilityPercentile",
  "confluenceScore",
] as const;
export type CardInputField = (typeof CARD_INPUT_FIELDS)[number];

/** Cards at or above this quality may enter the ranked top-N explain batch. */
export const MIN_EXPLAIN_QUALITY = 0.8;

export type CardAction = "BUY" | "HOLD" | "SELL";

export interface TickerCard {
  ticker: string;
  universe: CardUniverse;
  stateKey: string;
  taxonomyVersion: string;
  tokens: StateKeyParts;
  score: number;
  scoreVersion: string;
  action: CardAction;
  dataQuality: number;
  missingFields: CardInputField[];
  horizon: Horizon;
}

/**
 * Which of the five discretized inputs were absent. Ordered by
 * CARD_INPUT_FIELDS so the stored array is stable across runs and two
 * equivalent cards compare equal.
 *
 * `macdCross` needs its own case, and the reason is worth stating: for the four
 * numeric fields `null` unambiguously means "not measured", but MACD has a
 * legitimate third state — *no cross occurred* — which is a real observation,
 * not a gap. A hydration job that computed MACD and found no crossover must be
 * able to say so, or every quiet tape would be scored as un-explainable. It
 * reports that as the literal `"none"`; `null` stays reserved for "not computed".
 */
export function missingInputFields(input: SignalStateInput): CardInputField[] {
  return CARD_INPUT_FIELDS.filter((field) =>
    field === "macdCross" ? input.macdCross === undefined : input[field] == null,
  );
}

/**
 * Fraction of the five inputs actually present, 0..1. The field-completeness
 * half of `dataQuality`.
 *
 * Deliberately linear rather than weighted: any weighting here would encode a
 * second, hidden opinion about which indicator matters most, and that opinion
 * already lives in `scoreCard()` where it can be tested directly.
 */
export function completeness(input: SignalStateInput): number {
  const missing = missingInputFields(input).length;
  return (CARD_INPUT_FIELDS.length - missing) / CARD_INPUT_FIELDS.length;
}

/**
 * Bar-series health for one symbol, independent of which indicators computed:
 * how many bars, what fraction of OHLC values were missing/NaN, and how many
 * trading sessions old the last bar is. The compute host measures these
 * (scripts/hydrate-local.mjs `frameStatsFor`); a host that omits them makes
 * `dataQuality` degrade to completeness-only, which is the pre-Phase-3 behavior.
 */
export interface FrameStats {
  barCount: number;
  /** 0..1 — fraction of OHLC values that were null/NaN across the fetched window. */
  nanRatio: number;
  /** Weekdays between the last bar and today; null when unknown. */
  staleTradingDays: number | null;
}

/** ~one trading year; at or above this the bar count is not penalized. */
const FULL_WINDOW_BARS = 200;
/** Below this many bars the series is too short for the 50/200 MAs and the
 *  vol percentile to mean much — hard floor on the bar-count factor. */
const MIN_USEFUL_BARS = 60;
/** Trading-day staleness the freshness check also treats as the failure line. */
const STALE_TRADING_DAYS_MAX = 3;

/**
 * Bar-quality factor in 0..1 plus human-readable reasons for any deduction.
 * Multiplicative with `completeness()` — a truncated or stale window should
 * pull a 5-of-5 card down so it stops out-ranking a fuller 2-of-5 one purely
 * on field count (the §4 ETF-ranking accident in the parity doc).
 */
export function barQuality(stats: FrameStats): { factor: number; reasons: string[] } {
  const reasons: string[] = [];

  // Bar count: linear from MIN_USEFUL_BARS (0) to FULL_WINDOW_BARS (1).
  let countFactor = 1;
  if (stats.barCount < FULL_WINDOW_BARS) {
    countFactor = clamp(
      (stats.barCount - MIN_USEFUL_BARS) / (FULL_WINDOW_BARS - MIN_USEFUL_BARS),
      0,
      1,
    );
    reasons.push(`short history: ${stats.barCount} bars (<${FULL_WINDOW_BARS})`);
  }

  // NaN ratio: every 1% of holes costs 5% of the factor, floored at 0.
  let nanFactor = 1;
  if (stats.nanRatio > 0) {
    nanFactor = clamp(1 - stats.nanRatio * 5, 0, 1);
    reasons.push(`gappy series: ${(stats.nanRatio * 100).toFixed(1)}% NaN`);
  }

  // Staleness: fine at 0–1 sessions, linear penalty to 0 at 2× the max.
  let staleFactor = 1;
  if (stats.staleTradingDays != null && stats.staleTradingDays > 1) {
    staleFactor = clamp(
      1 - (stats.staleTradingDays - 1) / (STALE_TRADING_DAYS_MAX * 2 - 1),
      0,
      1,
    );
    reasons.push(`stale: last bar ${stats.staleTradingDays} trading days old`);
  }

  return { factor: countFactor * nanFactor * staleFactor, reasons };
}

/**
 * Card data quality in 0..1.
 *
 * `completeness(input)` alone when no `FrameStats` are supplied — this is what
 * every caller got before Phase 3.2, and what a compute host that does not
 * report frame stats still gets. With frame stats it becomes
 * `completeness × barQuality.factor`, so a card built from a truncated, gappy
 * or stale window is visibly worse than one from a clean full window even when
 * both have all five fields.
 */
export function dataQuality(input: SignalStateInput, frameStats?: FrameStats | null): number {
  const base = completeness(input);
  if (!frameStats) return base;
  return base * barQuality(frameStats).factor;
}

/**
 * The quality number plus the reasons behind any deduction — "why is this card
 * low quality" in a form a human can read. Missing fields and every bar-quality
 * deduction are listed. Not yet persisted (that is a `ticker_cards` migration —
 * see docs/manual-setup-todo.md), but returned so the ingest route can log it.
 */
export function qualityReport(
  input: SignalStateInput,
  frameStats?: FrameStats | null,
): { quality: number; reasons: string[] } {
  const reasons: string[] = [];
  const missing = missingInputFields(input);
  if (missing.length) reasons.push(`missing fields: ${missing.join(", ")}`);
  if (frameStats) reasons.push(...barQuality(frameStats).reasons);
  return { quality: dataQuality(input, frameStats), reasons };
}

/**
 * Deterministic score in [-100, 100] from the *tokens*, not the raw floats.
 *
 * Scoring the tokens rather than the numbers is the point: it makes the score
 * reproducible from a stored card with no vendor round-trip, and it means a
 * float that drifts inside its bucket cannot move the ranking. Positive is
 * bullish. The weights are the rules-based scorer that gcp3's `_score_etf`
 * proves works — promoted here from fallback to primary.
 */
export function scoreCard(parts: StateKeyParts): number {
  let score = 0;

  // Directional core: confluence is the strongest single signal, and its sign
  // comes from `direction` so a strong bearish setup scores as negative rather
  // than as a large positive with a contradicting label.
  const sign = parts.direction === "bearish" ? -1 : parts.direction === "bullish" ? 1 : 0;
  const confluenceWeight = { weak: 10, moderate: 30, strong: 50 }[parts.confluence];
  score += sign * confluenceWeight;

  // MACD cross is a discrete event and carries its own sign independent of the
  // verdict direction — a bullish cross under a bearish verdict is genuine
  // disagreement, and the score should reflect the tension rather than hide it.
  if (parts.macd === "bullish_cross") score += 20;
  else if (parts.macd === "bearish_cross") score -= 20;

  // RSI is mean-reverting: oversold is an opportunity, overbought a caution.
  if (parts.rsi === "oversold") score += 15;
  else if (parts.rsi === "overbought") score -= 15;

  // A trending market amplifies whatever direction is already established;
  // it is a multiplier on conviction, not a direction of its own.
  if (parts.adx === "trending") score *= 1.2;

  // High volatility widens the outcome distribution both ways, so it damps
  // conviction rather than pushing a direction.
  if (parts.vol === "high") score *= 0.85;

  return clamp(Math.round(score), -100, 100);
}

/**
 * BUY / HOLD / SELL from the score, with a wide neutral band.
 *
 * The band is wide on purpose. A card is a coverage artifact, not advice, and
 * the cost of a spurious BUY on one of 4,300 tickers is much higher than the
 * cost of an extra HOLD.
 */
export function actionFromScore(score: number): CardAction {
  if (score >= 35) return "BUY";
  if (score <= -35) return "SELL";
  return "HOLD";
}

/**
 * Build one complete card. Total — every ticker gets a card, including one
 * with no inputs at all, which lands as a HOLD at `dataQuality: 0` and is
 * excluded from ranking by `isExplainable()` rather than by being dropped.
 * Storing the honest empty card beats storing nothing: it records that the
 * ticker was seen and that its inputs were missing.
 */
export function buildCard(
  ticker: string,
  universe: CardUniverse,
  input: SignalStateInput,
  horizon: Horizon,
  frameStats?: FrameStats | null,
): TickerCard {
  const tokens = toStateKeyParts(input, horizon);
  const score = scoreCard(tokens);
  return {
    ticker,
    universe,
    stateKey: toStateKey(input, horizon),
    taxonomyVersion: TAXONOMY_VERSION,
    tokens,
    score,
    scoreVersion: CARD_SCORE_VERSION,
    action: actionFromScore(score),
    dataQuality: dataQuality(input, frameStats),
    missingFields: missingInputFields(input),
    horizon,
  };
}

/**
 * May this card enter the quota-spending explain batch?
 *
 * Two independent gates: enough inputs were present, and none are missing.
 * Both are checked because they answer different questions — the ratio bounds
 * how much is known, the emptiness check refuses to let a *specific* absent
 * indicator be silently neutralized into a confident-looking narrative.
 */
export function isExplainable(card: TickerCard, minQuality: number = MIN_EXPLAIN_QUALITY): boolean {
  return card.dataQuality >= minQuality && card.missingFields.length === 0;
}

/**
 * Should an incoming card replace the stored one?
 *
 * The rule that keeps a bad vendor night from erasing a good one: never
 * overwrite real data with worse data for the same bar. A newer bar always
 * wins; an older bar never wins. This is why a failed symbol degrades to
 * "yesterday's card" rather than to nothing.
 *
 * Within the same bar, `isFinal` separates a midday snapshot (the session is
 * still open and the daily bar is partial) from the settled close:
 *   - a final card replaces a partial one regardless of quality — the settled
 *     bar is the truth, and without this the 22:30 UTC run would be refused by
 *     the 15:00 UTC run's equal-quality card and the universe would keep the
 *     partial bar until the next day;
 *   - a partial card never replaces a final one;
 *   - two partials: the higher-quality one wins; at equal quality, the one
 *     generated later wins, using `observedAt` (an immutable time the
 *     producer captured before computing the batch) rather than write order
 *     — an older batch that is POSTed late must not reverse a newer one just
 *     because it happened to arrive second. `observedAt` absent on either
 *     side falls back to the pre-existing quality-only tie-break (`>=`,
 *     incoming wins), which is what every caller predating this field gets;
 *   - two finals: strictly better quality only, as before.
 * `isFinal` defaults to true so callers that predate intraday runs keep the
 * original same-bar behavior.
 */
export function shouldReplaceCard(
  incoming: { barDate: string; dataQuality: number; isFinal?: boolean; observedAt?: string | null },
  stored: { barDate: string; dataQuality: number; isFinal?: boolean; observedAt?: string | null } | null,
): boolean {
  if (!stored) return true;
  if (incoming.barDate > stored.barDate) return true;
  if (incoming.barDate < stored.barDate) return false;

  const incomingFinal = incoming.isFinal ?? true;
  const storedFinal = stored.isFinal ?? true;
  if (incomingFinal && !storedFinal) return true;
  if (!incomingFinal && storedFinal) return false;
  if (incomingFinal) return incoming.dataQuality > stored.dataQuality;

  // Both partial.
  if (incoming.dataQuality > stored.dataQuality) return true;
  if (incoming.dataQuality < stored.dataQuality) return false;
  // Equal quality: break the tie by generation time, not arrival time.
  // Parsed as instants rather than compared as strings — two ISO timestamps
  // with different UTC offsets (or one Z-suffixed and one not) can disagree
  // with their lexicographic order, which would make an older card look newer.
  if (incoming.observedAt && stored.observedAt) {
    const incomingMs = Date.parse(incoming.observedAt);
    const storedMs = Date.parse(stored.observedAt);
    if (!Number.isNaN(incomingMs) && !Number.isNaN(storedMs)) {
      return incomingMs > storedMs;
    }
  }
  return incoming.dataQuality >= stored.dataQuality;
}

/**
 * Model calls a top-N explain batch will cost. The ceiling must be knowable
 * *before* the job runs — a precompute that discovers its own cost by spending
 * it is the failure this whole design exists to prevent.
 */
export function explainCallCount(cardCount: number, batchSize: number): number {
  if (cardCount <= 0 || batchSize <= 0) return 0;
  return Math.ceil(cardCount / batchSize);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/**
 * Raw measurements behind a card, stored in `ticker_cards.numerics` for audit
 * and display. The tokens stay the card; these are the numbers the producer
 * measured on the same bar, so a reader can show "RSI 52.31" instead of a dash
 * without decoding a token bucket back into a made-up number.
 *
 * Every field is optional and `null` means "not measured". `close` is the last
 * bar's close the indicators were computed from, not a live quote. MACD is
 * absent on purpose: producers only compute a cross direction, never a value.
 */
export interface CardNumerics {
  rsi?: number | null;
  adx?: number | null;
  volatilityPercentile?: number | null;
  confluenceScore?: number | null;
  close?: number | null;
  /** Fib ladder folded in by the engine's live mode (lib/engine-db.ts). */
  engine_fib?: unknown;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Build the numerics a producer stores beside a card. Non-finite values
 *  become null so NaN or Infinity never reaches the jsonb column. */
export function cardNumerics(row: {
  rsi?: unknown;
  adx?: unknown;
  volatilityPercentile?: unknown;
  confluenceScore?: unknown;
  close?: unknown;
}): CardNumerics {
  return {
    rsi: finiteOrNull(row.rsi),
    adx: finiteOrNull(row.adx),
    volatilityPercentile: finiteOrNull(row.volatilityPercentile),
    confluenceScore: finiteOrNull(row.confluenceScore),
    close: finiteOrNull(row.close),
  };
}
