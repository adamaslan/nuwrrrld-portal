/**
 * The repair loop (docs/council-prompting-small-models.md §7): deterministic,
 * millisecond validators over a structured verdict, turned into a mechanical
 * re-prompt rather than a bare reject. A small model can't find its own
 * mistake from "please improve" — it can execute a fix that names the exact
 * line and the exact correct value.
 *
 * Two checks, both pure/no network:
 *   - numeric cross-check: every number in BECAUSE/INVALIDATION/EXECUTION
 *     must appear (±1% tolerance) somewhere in the brief it was grounded on.
 *   - trade-logic sanity: EXECUTION's entry/stop/target must be ordered
 *     correctly for the call's direction (stop < entry < target for a long,
 *     the reverse for a short).
 */
import type { StructuredVerdict } from "@/lib/council-verdict";
import { directionFromOutlook } from "@/lib/council-verdict";

const NUMBER_RE = /-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/gi;
const NUMERIC_TOLERANCE = 0.01; // ±1%

function extractNumbers(text: string): number[] {
  // Strip evidence ids like [C1] first — the "1" is a reference, not data.
  // Then strip thousands-separator commas (e.g. "18,500.00") so they aren't
  // split into two numbers (flagged in PR #37 review).
  const withoutIds = text.replace(/\[C\d+\]/g, "");
  const withoutCommas = withoutIds.replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1");
  const matches = withoutCommas.match(NUMBER_RE) ?? [];
  return matches.map(Number).filter((n) => !Number.isNaN(n));
}

function numberGroundedIn(candidate: number, groundedNumbers: number[]): boolean {
  return groundedNumbers.some((g) => {
    if (g === 0) return candidate === 0;
    const denom = Math.abs(g);
    return Math.abs(candidate - g) / denom <= NUMERIC_TOLERANCE;
  });
}

export interface RepairFlag {
  field: "BECAUSE" | "INVALIDATION" | "EXECUTION";
  message: string;
}

/** Flags any number in the verdict's fields that doesn't appear in the brief it was grounded on. */
export function numericCrossCheck(verdict: StructuredVerdict, brief: string): RepairFlag[] {
  const groundedNumbers = extractNumbers(brief);
  const flags: RepairFlag[] = [];

  (["because", "invalidation", "execution"] as const).forEach((key) => {
    const field = key === "because" ? "BECAUSE" : key === "invalidation" ? "INVALIDATION" : "EXECUTION";
    const orphans = extractNumbers(verdict[key]).filter((n) => !numberGroundedIn(n, groundedNumbers));
    for (const orphan of orphans) {
      flags.push({
        field,
        message: `${field} cites ${orphan}, but that number does not appear in DATA or RULES. Rewrite ${field} using only numbers from DATA or RULES.`,
      });
    }
  });

  return flags;
}

/** Largest stop distance, as a fraction of entry, still treated as a tradable plan. */
export const MAX_STOP_DISTANCE_FRACTION = 0.4;

/** Parses "entry X / stop Y / target Z" and checks ordering against the call's direction. */
export function tradeLogicSanity(verdict: StructuredVerdict): RepairFlag[] {
  // Read one complete price token. A comma-grouped price must not become its
  // leading group (1,000 -> 1), and malformed separators must not be truncated.
  const price = String.raw`(-?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?![\d.e]|,\d)`;
  const match = verdict.execution.match(
    new RegExp(String.raw`entry\s*\$?${price}.*?stop\s*\$?${price}.*?target\s*\$?${price}`, "is"),
  );
  if (!match) return []; // "n/a" or unparseable — nothing to check

  const [, entryStr, stopStr, targetStr] = match;
  const entry = Number(entryStr.replace(/,/g, ""));
  const stop = Number(stopStr.replace(/,/g, ""));
  const target = Number(targetStr.replace(/,/g, ""));
  if ([entry, stop, target].some(Number.isNaN)) return [];

  const direction = directionFromOutlook(verdict.outlook);
  if (direction === "neutral") return [];

  const ok =
    direction === "bullish" ? stop < entry && entry < target : target < entry && entry < stop;
  if (ok) {
    // Ordered correctly, but a stop this far from entry is not a tradable
    // plan (Sunny's Dec 5 review: HACK entry 128 / stop 71, ~45% away, at the
    // 52-week low). Ask the model to tighten it rather than ship it.
    const stopDistance = entry > 0 ? Math.abs(entry - stop) / entry : 0;
    if (stopDistance > MAX_STOP_DISTANCE_FRACTION) {
      return [
        {
          field: "EXECUTION",
          message: `Your EXECUTION stop ${stop} is ${(stopDistance * 100).toFixed(0)}% from entry ${entry}. Use a stop within ${MAX_STOP_DISTANCE_FRACTION * 100}% of entry that matches your INVALIDATION level, or say n/a if no tradable plan exists.`,
        },
      ];
    }
    return [];
  }

  const orderWanted = direction === "bullish" ? "stop < entry < target" : "target < entry < stop";
  return [
    {
      field: "EXECUTION",
      message: `Your EXECUTION has entry ${entry} / stop ${stop} / target ${target}, which isn't ordered correctly for a ${direction} call. Fix the order: ${orderWanted}.`,
    },
  ];
}

/** All Layer-B-style checks for one structured verdict. */
export function validateStructuredVerdict(verdict: StructuredVerdict, brief: string): RepairFlag[] {
  return [...numericCrossCheck(verdict, brief), ...tradeLogicSanity(verdict)];
}

/** Turns flags into one mechanical, non-evaluative repair message — never "please improve". */
export function buildRepairMessage(flags: RepairFlag[]): string {
  const lines = flags.map((f) => `- ${f.message}`);
  return [
    "Your previous response had specific errors. Resend all four fields, fixing only these lines:",
    ...lines,
  ].join("\n");
}

/**
 * Largest distance, as a fraction of the reference price, at which a price
 * level named in INVALIDATION is still believable. Past this the number is
 * almost certainly not a price for this ticker: an indicator value, a score, or
 * another symbol's level that leaked in (the 2026-12-20 logged-out review found
 * a public AAPL BUY whose invalidation read "price closes below 72").
 */
export const MAX_INVALIDATION_DISTANCE_FRACTION = 0.5;

// A number reads as a price level only when it is dollar-prefixed or follows a
// level word ("closes below 72", "above $150"). Durations ("1y", "50-day"),
// percentages and indicator thresholds ("RSI below 30") are not price levels.
const PRICE_LEVEL_RE =
  /(?:\$\s*|\b(?:below|above|under|over|at|level|support|resistance|of)\s+\$?)(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?!\s*%|\s*-?\s*(?:y|yr|years?|mo|months?|m|w|wk|weeks?|d|days?|h|hours?)\b|\.\d|\d)/gi;
// Checked against the text right after a match. A bare number followed by one of
// these is a count ("over 3 sessions"); any amount in millions or billions is a
// company figure, not a share price.
const COUNT_SUFFIX_RE =
  /^\s*-?\s*(?:or\s+more\s+)?(?:consecutive|successive|straight|trading|sessions?|closes?|bars?|candles?|times?|quarters?)\b/i;
const MAGNITUDE_SUFFIX_RE = /^\s*(?:thousand|million|billion|trillion|bn|mm|b)\b/i;
// "200DMA" and "50 EMA" are periods of a moving average, not prices.
const MOVING_AVERAGE_SUFFIX_RE = /^\s*-?\s*(?:sma|ema|dma|ma)\b/i;
const CLAUSE_BOUNDARY_RE = /[;,]\s+|\.\s+|\b(?:or|and|but)\b/i;
const PRICE_SUBJECT_RE = /\$|\b(?:price|close[sd]?|stock|shares?)\b/i;
const INDICATOR_RE = /\b(rsi|macd|adx|stoch\w*|volume|vix|atr|cci|score|ratio|p\/e|pe)\b/i;

/** Price levels named in an INVALIDATION string. Pure; exported for tests. */
export function invalidationPriceLevels(invalidation: string): number[] {
  const levels: number[] = [];
  for (const m of invalidation.matchAll(PRICE_LEVEL_RE)) {
    const before = invalidation.slice(0, m.index ?? 0);
    // A new clause with its own price subject leaves the indicator behind;
    // "RSI below 30 or above 70" has none, so RSI still covers the 70.
    const clause = before.split(CLAUSE_BOUNDARY_RE).pop() ?? before;
    if (INDICATOR_RE.test(PRICE_SUBJECT_RE.test(clause + m[0]) ? clause : before)) continue;
    const after = invalidation.slice((m.index ?? 0) + m[0].length);
    if (MAGNITUDE_SUFFIX_RE.test(after)) continue;
    if (!m[0].includes("$") && (COUNT_SUFFIX_RE.test(after) || MOVING_AVERAGE_SUFFIX_RE.test(after))) continue;
    const n = Number(m[1].replace(/,/g, "")) * (/^k\b/i.test(after) ? 1000 : 1);
    if (Number.isFinite(n) && n > 0) levels.push(n);
  }
  return levels;
}

/**
 * True when INVALIDATION names a price level that is implausibly far from the
 * ticker's reference price. Pure. Returns false (nothing to flag) when there is
 * no reference price or no price level — unknown is not implausible.
 */
export function invalidationLevelImplausible(
  invalidation: string | null | undefined,
  referencePrice: number | null | undefined,
  maxFraction = MAX_INVALIDATION_DISTANCE_FRACTION,
): boolean {
  if (!invalidation || referencePrice == null || !Number.isFinite(referencePrice) || referencePrice <= 0) {
    return false;
  }
  return invalidationPriceLevels(invalidation).some(
    (level) => Math.abs(level - referencePrice) / referencePrice > maxFraction,
  );
}
