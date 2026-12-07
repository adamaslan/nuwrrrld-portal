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
