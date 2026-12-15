/**
 * portfolio-health-policy — pure, dependency-free computation of a
 * `PortfolioHealth` (and optimizer suggestions) from `ticker_cards` rows.
 *
 * Why this exists: `{MCP_BACKEND_URL}/api/portfolio/health` has never been
 * deployed. The gcp3 backend's live OpenAPI registers no portfolio route at
 * all, so the portal's upstream call 404s and the panel renders "Health score
 * unavailable" forever — see
 * docs/wiki-portal/incident-2026-07-26-portfolio-health-endpoint-missing.md.
 * That incident's own conclusion is the design brief for this file:
 *
 *   "Degradation chains need a terminal honest state, not a chain of optional
 *    dependencies that can all be absent at once."
 *
 * `ticker_cards` is that terminal state. It is portal-owned, covers the whole
 * registered universe, and is already the deterministic scorer behind the
 * signals surface — so a watchlist can be scored with no network call to
 * anyone. Upstream stays the preferred source when it answers; this is what
 * runs when it does not.
 *
 * Split from the DB reader (`lib/portfolio-health-local.ts`) for the same
 * reason `card-policy.ts` is split from `ticker-cards-db.ts`: `@/lib/db`
 * throws at import time without DATABASE_URL, and nothing here does I/O.
 */
import { gradeFromScore, PORTFOLIO_DISCLAIMER } from "./portfolio";
import type {
  HealthFactor,
  HealthDiagnostics,
  OptimizerEvidence,
  OptimizerSuggestion,
  PortfolioHealth,
} from "./portfolio";
import type { CardAction, CardUniverse } from "./shared/card-policy";
import { nyseSessionsBetween } from "./shared/nyse-calendar";
import { dayNumber } from "./shared/data-freshness";
import type { StateKeyParts } from "./grounding/taxonomy";

/** Bump when the weights or factor set below change, so a cached score from an
 *  older shape is never presented beside a new one as though comparable. */
export const LOCAL_HEALTH_VERSION = "LOCAL_HEALTH_V3";

/** One `ticker_cards` row, reduced to the columns this scorer reads. */
export interface HealthCardInput {
  ticker: string;
  universe: CardUniverse;
  /** Deterministic card score in [-100, 100]; positive is bullish. */
  score: number;
  action: CardAction;
  /** 0..1 — `card-policy.dataQuality()` for the card. */
  dataQuality: number;
  /**
   * `YYYY-MM-DD` of the bar this card describes. Optional only so existing
   * fixtures that predate this field keep compiling — a caller that omits it
   * gets no freshness penalty and no freshness credit for that card, which is
   * strictly more honest than guessing.
   *
   * This is deliberately separate from `dataQuality`: that field is measured
   * once, at hydration time, and frozen in the row. A card built from a clean
   * window scores `dataQuality: 1.0` forever, even after the bar behind it is
   * a month stale — see docs/portfolio-health-todo.md §0. Freshness has to be
   * re-derived against `now` on every read; it cannot live in a stored column.
   */
  barDate?: string;
  isFinal?: boolean;
  observedAt?: string;
  source?: string;
  scoreVersion?: string;
  tokens?: Omit<StateKeyParts, "horizon">;
  missingFields?: readonly string[];
}

/** Watchlist size at which the diversification factor stops improving. Ten
 *  distinct names is the conventional floor for idiosyncratic-risk washout;
 *  beyond it, adding names is not what is limiting the portfolio. */
const DIVERSIFICATION_TARGET = 10;

/** Signal balance and breadth weights. Evidence freshness is an admission gate. */
const WEIGHTS = { signal: 0.45, direction: 0.30, diversification: 0.25 } as const;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Card score [-100, 100] → health scale [0, 100]. */
function toHealthScale(cardScore: number): number {
  return clamp((cardScore + 100) / 2, 0, 100);
}

const MARKET_CLOCK = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
// NYSE's published 2026–2028 early closes. Outside this calendar, use the
// regular 4 PM ET close conservatively until the new dates are published.
// https://ir.theice.com/press/news-details/2025/NYSE-Group-Announces-2026-2027-and-2028-Holiday-and-Early-Closings-Calendar/
const EARLY_CLOSES = new Set(["2026-11-27", "2026-12-24", "2027-11-26", "2028-07-03", "2028-11-24"]);
const DAY_MS = 86_400_000;
const isoDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const isSession = (day: number) => nyseSessionsBetween(new Date((day - 1) * DAY_MS), new Date(day * DAY_MS)) === 1;

/** Latest completed NYSE cash session in ET; also keys both route caches. */
export function latestPortfolioSession(now: Date): string {
  const parts = Object.fromEntries(MARKET_CLOCK.formatToParts(now).map(({ type, value }) => [type, value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const close = EARLY_CLOSES.has(date) ? 13 * 60 : 16 * 60;
  let day = dayNumber(date)!;
  if (Number(parts.hour) * 60 + Number(parts.minute) < close) day--;
  while (!isSession(day)) day--;
  return isoDay(day);
}

function validCardDate(card: HealthCardInput, today: string, latest: string): string | null {
  const { barDate, isFinal } = card;
  const date = dayNumber(barDate);
  // A partial bar may be from the still-open current session, so its source
  // date is not invalid merely because that session has not closed. The
  // diagnostics caller uses today's NY date for validity separately.
  return date === null || !barDate || barDate > today ||
    (barDate > latest && isFinal !== false) || !isSession(date) ? null : barDate;
}

function marketDay(now: Date): string {
  const p = Object.fromEntries(MARKET_CLOCK.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}`;
}

function quality(card: HealthCardInput): number {
  return Number.isFinite(card.dataQuality) ? clamp(card.dataQuality, 0, 1) : 0;
}

function impactFor(score: number): HealthFactor["impact"] {
  if (score >= 60) return "positive";
  if (score < 45) return "negative";
  return "neutral";
}

const MIN_CURRENT_QUALITY = 0.8;
const MIN_GRADED_NAMES = 3;
const MIN_GRADED_SHARE = 0.6;

function isEligible(card: HealthCardInput, latest: string): boolean {
  return card.barDate === latest && card.isFinal === true &&
    quality(card) >= MIN_CURRENT_QUALITY && Number.isFinite(card.score);
}

function buildSignalFactor(cards: HealthCardInput[]): HealthFactor {
  const totalWeight = cards.reduce((sum, card) => sum + quality(card), 0);
  const score = Math.round(cards.reduce((sum, card) => sum + toHealthScale(card.score) * quality(card), 0) / totalWeight);
  return { name: "Signal strength", score, impact: impactFor(score),
    description: `Quality-weighted mean across ${cards.length} eligible watchlist signals.` };
}

/**
 * `"50 from 2026-09-13, 882 from 2026-08-19"` — the distribution of bar dates
 * behind the covered cards, largest group first.
 *
 * Replaces reporting `max(bar_date)` as *the* portfolio's bar date, which read
 * as "this is current" when one fresh card could hide hundreds of month-old
 * ones (§0's central finding). A single date cannot describe this set
 * honestly; a short distribution can.
 */
function summarizeBarDates(cards: HealthCardInput[], today: string, latest: string): string | null {
  const dated = cards.flatMap(c => {
    const date = validCardDate(c, today, latest);
    return date ? [date] : [];
  });
  if (dated.length === 0) return null;

  const counts = new Map<string, number>();
  for (const date of dated) counts.set(date, (counts.get(date) ?? 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1));

  const shown = sorted.slice(0, 3).map(([date, n]) => `${n} from ${date}`);
  const rest = sorted.length - shown.length;
  return rest > 0 ? `${shown.join(", ")}, +${rest} more date${rest === 1 ? "" : "s"}` : shown.join(", ");
}

/**
 * How much of the watchlist is flagged SELL versus BUY.
 *
 * Reported as its own factor rather than folded into signal strength because
 * the two answer different questions: a portfolio of uniformly mild positives
 * and one split between strong BUYs and strong SELLs can share a mean while
 * demanding completely different attention.
 */
function buildDirectionFactor(cards: HealthCardInput[]): HealthFactor {
  const sells = cards.filter((c) => c.action === "SELL").length;
  const buys = cards.filter((c) => c.action === "BUY").length;
  // A quiet watchlist is neutral, not perfect. Weight the BUY/SELL balance
  // by recorded card quality, while preserving the raw counts in the UI.
  const weight = cards.reduce((total, card) => total + quality(card), 0);
  const balance = cards.reduce((total, card) => total + quality(card) *
    (card.action === "BUY" ? 1 : card.action === "SELL" ? -1 : 0), 0);
  const score = Math.round(weight > 0 ? 50 + 50 * balance / weight : 50);
  return {
    name: "Directional risk",
    score,
    impact: impactFor(score),
    description: `${buys} BUY · ${cards.length - buys - sells} HOLD · ${sells} SELL among eligible watchlist names.`,
  };
}

/**
 * Breadth: distinct names, with a penalty for a book that is entirely one
 * asset class.
 *
 * This is a crude proxy and is labelled as one — `ticker_universe` records
 * only `etf`/`stock`, not sector, so genuine sector concentration is invisible
 * here. Overstating what the data supports is how the upstream adapter's
 * "score 0, Grade F for everyone" failure read as a real result.
 */
function buildDiversificationFactor(requested: number): HealthFactor {
  const score = Math.round(clamp(requested / DIVERSIFICATION_TARGET, 0, 1) * 100);
  return { name: "Watchlist breadth", score, impact: impactFor(score),
    description: `${requested} distinct names requested. Counts names only; no allocation or sector overlap measured.` };
}

/**
 * What fraction of the watchlist actually had a card to score.
 *
 * Informational, never scored. Folding coverage into the headline would make a
 * thinly-covered portfolio indistinguishable from a genuinely unhealthy one —
 * exactly the conflation between "no data" and "bad data" that the incident
 * turned on. It is surfaced so a user can see the score is partial instead of
 * being quietly handed a number computed from three of their twenty names.
 */
function buildCoverageFactor(covered: number, requested: number): HealthFactor {
  const score = Math.round((covered / requested) * 100);
  return {
    name: "Signal coverage",
    score,
    impact: "neutral",
    description:
      `${covered} of ${requested} watchlist ${requested === 1 ? "ticker" : "tickers"} ` +
      `had a computed signal. Informational — not part of the score.`,
  };
}

/**
 * Build a `PortfolioHealth` from locally-computed cards.
 *
 * Returns null for an empty watchlist, and explicit insufficient evidence
 * for a nonempty watchlist with no eligible cards.
 *
 * @param requestedTickers every ticker on the watchlist, including uncovered ones.
 * @param cards            the subset that had a `ticker_cards` row. Each
 *                          card's own `barDate` drives freshness — there is no
 *                          separate portfolio-wide bar-date parameter, because
 *                          §0 established that a single date cannot describe a
 *                          set whose cards can span weeks.
 * @param now               injectable for deterministic tests of freshness.
 */
export function buildLocalHealth(
  requestedTickers: string[],
  cards: HealthCardInput[],
  now: Date = new Date(),
): PortfolioHealth | null {
  const requested = new Set(requestedTickers);
  if (!requested.size) return null;
  const available = [...new Map(cards.filter(card => requested.has(card.ticker)).map(card => [card.ticker, card])).values()];
  const latest = latestPortfolioSession(now);
  const eligible = available.filter(card => isEligible(card, latest));
  const today = marketDay(now);
  const diagnostics = buildDiagnostics(requested.size, available, today, latest);
  const eligibleShare = eligible.length / requested.size;
  const gradeStatus = !eligible.length ? "insufficient" :
    eligible.length < MIN_GRADED_NAMES || eligibleShare < MIN_GRADED_SHARE ? "provisional" : "graded";
  const coverage = buildCoverageFactor(available.length, requested.size);
  const factors = [coverage];
  let rawScore: number | null = null;
  if (eligible.length) {
    const signal = buildSignalFactor(eligible);
    const direction = buildDirectionFactor(eligible);
    const breadth = buildDiversificationFactor(requested.size);
    // Only eligible final bars affect the grade; input coverage is presented
    // separately and controls whether a grade can be shown, not its value.
    rawScore = Math.round(signal.score * WEIGHTS.signal + direction.score * WEIGHTS.direction +
      breadth.score * WEIGHTS.diversification);
    factors.unshift(signal, direction, breadth);
  }
  const score = gradeStatus === "graded" ? rawScore : null;
  const barDates = summarizeBarDates(available, today, latest);
  const summary = `${eligible.length} of ${requested.size} watchlist names have an eligible signal (latest completed NYSE session, final bar, and card quality ≥80%).` +
    (gradeStatus === "provisional" ? " Coverage is provisional; the headline grade is withheld." :
      gradeStatus === "insufficient" ? " Insufficient evidence for a grade." : "") +
    (barDates ? ` Bar dates: ${barDates}.` : "");
  return { score, grade: score === null ? null : gradeFromScore(score), gradeStatus,
    factors, summary, diagnostics, generatedAt: now.toISOString() };
}


/** Evidence about the score, not extra factors that quietly move the grade. */
function buildDiagnostics(requested: number, cards: HealthCardInput[], today: string, latest: string): HealthDiagnostics {
  const dates: string[] = [];
  let freshFinal = 0, stale = 0, partial = 0, undated = 0;
  let buy = 0, hold = 0, sell = 0, volatilityKnown = 0, highVolatility = 0;
  for (const card of cards) {
    const date = validCardDate(card, today, latest);
    if (date === null) undated++;
    else {
      dates.push(date);
      if (date < latest) stale++;
      if (date === latest && card.isFinal === true) freshFinal++;
    }
    if (card.isFinal === false) partial++;
    if (card.action === "BUY") buy++;
    else if (card.action === "SELL") sell++;
    else hold++;
    // Bucket defaults are not evidence when the producer didn't measure the input.
    if (card.missingFields && !card.missingFields.includes("volatilityPercentile") &&
      (card.tokens?.vol === "low" || card.tokens?.vol === "normal" || card.tokens?.vol === "high")) {
      volatilityKnown++;
      if (card.tokens.vol === "high") highVolatility++;
    }
  }
  dates.sort();
  return { requested, covered: cards.length, freshFinal, stale, partial, undated,
    meanQualityPct: cards.length ? Math.round(cards.reduce((total, card) => total + quality(card), 0) * 100 / cards.length) : null,
    buy, hold, sell, highVolatility, volatilityKnown,
    oldestBar: dates[0] ?? null, latestBar: dates.at(-1) ?? null };
}

const INPUT_LABELS: Record<string, string> = {
  rsi: "RSI", macdCross: "MACD cross", adx: "ADX", volatilityPercentile: "Volatility", confluenceScore: "Confluence",
};

function suggestionEvidence(card: HealthCardInput): OptimizerEvidence {
  const t = card.tokens;
  const missing = card.missingFields;
  const signals: string[] = [];
  if (t && missing) {
    if (!missing.includes("confluenceScore") && (t.direction === "bearish" || t.direction === "bullish") &&
      (t.confluence === "weak" || t.confluence === "moderate" || t.confluence === "strong")) {
      signals.push(`${t.confluence[0].toUpperCase()}${t.confluence.slice(1)} ${t.direction} confluence`);
    }
    if (!missing.includes("macdCross") && t.macd === "bullish_cross") signals.push("MACD: bullish cross");
    if (!missing.includes("macdCross") && t.macd === "bearish_cross") signals.push("MACD: bearish cross");
    if (!missing.includes("rsi") && (t.rsi === "oversold" || t.rsi === "overbought")) signals.push(`RSI: ${t.rsi}`);
    if (!missing.includes("adx") && t.adx === "trending") signals.push("ADX: trending (increases conviction)");
    if (!missing.includes("volatilityPercentile") && t.vol === "high") signals.push("High volatility (reduces conviction)");
  }
  return { source: card.source ?? null, barDate: dayNumber(card.barDate) === null ? null : card.barDate!,
    isFinal: card.isFinal ?? null, observedAt: card.observedAt ?? null, scoreVersion: card.scoreVersion ?? null, action: card.action,
    score: card.score, dataQualityPct: Math.round(quality(card) * 100), signals,
    missingFields: (missing ?? []).flatMap(field => INPUT_LABELS[field] ? [INPUT_LABELS[field]] : []) };
}

/** Cards at or below this score are worth surfacing as a trim candidate. */
const SUGGEST_SELL_AT = -35;
/** Cards at or above this are worth surfacing as an add candidate. */
const SUGGEST_BUY_AT = 35;
/** Never return more than this many; the panel is a prompt, not a report. */
const MAX_SUGGESTIONS = 6;

/**
 * Optimizer suggestions from the same cards.
 *
 * Same rationale as the health score: `{MCP_BACKEND_URL}/api/portfolio/suggestions`
 * is likewise unimplemented upstream, and the route's `catch → []` renders as
 * "check back after adding tickers" no matter how many tickers are added —
 * indistinguishable from a genuinely quiet day.
 */
export function buildLocalSuggestions(
  cards: HealthCardInput[],
  watchlistSize: number,
  now: Date = new Date(),
): OptimizerSuggestion[] {
  const out: OptimizerSuggestion[] = [];

  const latest = latestPortfolioSession(now);
  const eligible = cards.filter(card => isEligible(card, latest));
  const sells = eligible
    .filter((c) => c.action === "SELL" && c.score <= SUGGEST_SELL_AT)
    .sort((a, b) => a.score - b.score);
  const buys = eligible
    .filter((c) => c.action === "BUY" && c.score >= SUGGEST_BUY_AT)
    .sort((a, b) => b.score - a.score);

  for (const c of sells.slice(0, 3)) {
    out.push({
      id: `local-sell-${c.ticker}`,
      title: `${c.ticker}: SELL signal as of ${c.barDate}`,
      rationale:
        `${c.ticker} scores ${c.score} on the portal signal engine — a SELL reading. ` +
        `A signal flag for review, not a trade instruction.`,
      ticker: c.ticker,
      provenance: "local",
      evidence: suggestionEvidence(c),
      priority: "high",
      disclaimer: PORTFOLIO_DISCLAIMER,
    });
  }

  for (const c of buys.slice(0, 3)) {
    out.push({
      id: `local-buy-${c.ticker}`,
      title: `${c.ticker}: BUY signal as of ${c.barDate}`,
      rationale:
        `${c.ticker} scores ${c.score} — a BUY reading on the portal signal engine.`,
      ticker: c.ticker,
      provenance: "local",
      evidence: suggestionEvidence(c),
      priority: "medium",
      disclaimer: PORTFOLIO_DISCLAIMER,
    });
  }

  if (watchlistSize > 0 && watchlistSize < 5) {
    out.push({
      id: "local-breadth",
      title: "Watchlist breadth",
      provenance: "breadth",
      rationale:
        `This watchlist has ${watchlistSize} names. This count is not a trading signal and does not measure holdings or sector exposure.`,
      priority: "low",
      disclaimer: PORTFOLIO_DISCLAIMER,
    });
  }

  return out.slice(0, MAX_SUGGESTIONS);
}
