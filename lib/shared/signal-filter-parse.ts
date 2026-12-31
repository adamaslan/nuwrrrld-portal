/**
 * A19 keyword parser for the signals filter. Pure. Turns a plain query into validated filter values.
 * Only a fixed set of keys comes out, and anything unrecognised becomes a text search.
 * A model-backed parser can replace this later; its output must pass the same validation.
 */
import type { ScanId } from "@/lib/shared/fast-scans";

export interface FilterSpec {
  direction?: "bullish" | "bearish" | "neutral";
  confidence?: "low" | "medium" | "high";
  scan?: ScanId;
  sort?: "confidence" | "ticker";
  tickers?: string[];
}

export interface ParsedFilter {
  spec: FilterSpec;
  chips: string[];
  text: string;
}

const SCAN_PHRASES: [RegExp, ScanId][] = [
  [/\breclaim/, "S26-013"],
  [/\bsecond low/, "S26-014"],
  [/\bstabili[sz]/, "S26-016"],
  [/\bfollow[- ]?through/, "S26-018"],
  [/\bgap/, "S26-020"],
  [/\brejection/, "S26-021"],
];

export function parseFilterQuery(query: string, knownTickers: ReadonlySet<string>): ParsedFilter {
  const q = query.toLowerCase().trim();
  const spec: FilterSpec = {};
  const chips: string[] = [];

  const take = (re: RegExp, apply: () => void, chip: string) => {
    if (re.test(q)) {
      apply();
      chips.push(chip);
    }
  };

  take(/\bbullish\b/, () => (spec.direction = "bullish"), "Bullish");
  take(/\bbearish\b/, () => (spec.direction = "bearish"), "Bearish");
  take(/\bneutral\b/, () => (spec.direction = "neutral"), "Neutral");
  // "up" and "down" count only when they are not part of "gap down".
  if (!spec.direction && /\bup\b/.test(q) && !/gap up/.test(q)) { spec.direction = "bullish"; chips.push("Bullish"); }
  if (!spec.direction && /\bdown\b/.test(q) && !/gap down/.test(q)) { spec.direction = "bearish"; chips.push("Bearish"); }
  take(/\bhigh confidence\b/, () => (spec.confidence = "high"), "High confidence");
  take(/\bmedium confidence\b/, () => (spec.confidence = "medium"), "Medium confidence");
  take(/\blow confidence\b/, () => (spec.confidence = "low"), "Low confidence");
  take(/\bsort by ticker\b/, () => (spec.sort = "ticker"), "Sort: ticker");

  for (const [re, id] of SCAN_PHRASES) {
    if (re.test(q) && !spec.scan) {
      spec.scan = id;
      chips.push(id);
    }
  }

  const tokens = query.toUpperCase().split(/[^A-Z0-9.]+/).filter(Boolean);
  const tickers = [...new Set(tokens.filter((t) => knownTickers.has(t)))];
  if (tickers.length) {
    spec.tickers = tickers;
    chips.push(...tickers);
  }

  const leftover = q
    .replace(/\b(bullish|bearish|neutral|up|down|high|medium|low|confidence|sort|by|ticker|gap|second|low|reclaim|stabili[sz]\w*|follow[- ]?through|rejection|with|the|a|and|show|me)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const text = leftover.length > 0 && !tickers.length ? query.trim() : "";
  return { spec, chips, text };
}
