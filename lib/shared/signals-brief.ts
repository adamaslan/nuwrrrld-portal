/**
 * Digest brief for /dashboard/signals (A08, A09, A10, A11, A17). Fallbacks are pure templates from
 * facts. Model text is checked with the same guard as the card pack and falls back field by field.
 */
import { checkField } from "@/lib/shared/ai-text-guard";
import { factNumbers } from "@/lib/shared/signals-ai-batch";
import { pickThreeToReview, type PickRow } from "@/lib/shared/signals-ai";

export interface BriefInput {
  breadth: { bullish: number; bearish: number; neutral: number; excluded_stale: number; total: number } | null;
  changes: { new: string[]; flipped: string[]; upgraded: string[]; downgraded: string[]; dropped: string[] } | null;
  regime: { label: string } | null;
  groups: string[][];
  rows: PickRow[];
}

export interface BriefFields {
  changes_text: string | null;
  breadth_text: string | null;
  headline: string[];
  reviews: { ticker: string; reason: string }[];
  group_names: Record<string, string>;
}

const REGIME_TEXT: Record<string, string> = {
  up_calm: "The market is in an uptrend with calm volatility.",
  up_volatile: "The market is in an uptrend with volatile conditions.",
  down_calm: "The market is in a downtrend with calm volatility.",
  down_volatile: "The market is in a downtrend with volatile conditions.",
};

export function breadthSentence(b: BriefInput["breadth"]): string | null {
  if (!b) return null;
  const base = `${b.bullish} bullish, ${b.bearish} bearish, ${b.neutral} neutral.`;
  return b.excluded_stale > 0 ? `${base} ${b.excluded_stale} stale ${b.excluded_stale === 1 ? "signal" : "signals"} left out.` : base;
}

export function changesSentence(c: BriefInput["changes"]): string | null {
  if (!c) return null;
  const parts: string[] = [];
  if (c.flipped.length) parts.push(`${c.flipped.length} flipped: ${c.flipped.join(", ")}`);
  if (c.new.length) parts.push(`${c.new.length} new: ${c.new.join(", ")}`);
  if (c.upgraded.length) parts.push(`${c.upgraded.length} upgraded: ${c.upgraded.join(", ")}`);
  if (c.downgraded.length) parts.push(`${c.downgraded.length} downgraded: ${c.downgraded.join(", ")}`);
  if (c.dropped.length) parts.push(`${c.dropped.length} dropped: ${c.dropped.join(", ")}`);
  return parts.length ? `${parts.join("; ")}.` : "No changes since the last run.";
}

/** A10 reason: the change type, or the score when nothing flipped. */
function reasonFor(row: PickRow): string {
  if (row.flipped) return "Flipped since the last run";
  return row.score == null ? "Stands out in this run" : `Largest confluence score (${row.score.toFixed(2)})`;
}

export function briefFallback(input: BriefInput): BriefFields {
  const breadth = breadthSentence(input.breadth);
  const changes = changesSentence(input.changes);
  const regime = input.regime ? REGIME_TEXT[input.regime.label] ?? null : null;
  const headline = [breadth, changes, regime].filter((x): x is string => !!x).slice(0, 3);
  const flippedSet = new Set(input.changes?.flipped ?? []);
  const reviewRows = input.rows.map((r) => ({ ...r, flipped: flippedSet.has(r.ticker) }));
  const groupOf = (t: string) => input.groups.find((g) => g.includes(t))?.join("|") ?? null;
  const reviews = pickThreeToReview(reviewRows, groupOf).map((r) => ({ ticker: r.ticker, reason: reasonFor(r) }));
  const group_names: Record<string, string> = {};
  for (const g of input.groups) group_names[g.join("|")] = `${g[0]} group`;
  return { changes_text: changes, breadth_text: breadth, headline, reviews, group_names };
}

/** Check model text field by field. Any failure keeps that field's fallback. */
export function shapeBrief(raw: Record<string, unknown> | null, fallback: BriefFields, facts: unknown): BriefFields {
  if (!raw) return fallback;
  const numbers = factNumbers(facts);
  const text = (key: "changes_text" | "breadth_text", max: number): string | null => {
    const v = raw[key];
    return typeof v === "string" && checkField(v, { maxLen: max, facts: numbers }).ok ? v.trim() : fallback[key];
  };
  const headline = Array.isArray(raw.headline) && raw.headline.length === 3
    && raw.headline.every((h) => typeof h === "string" && checkField(h, { maxLen: 120, facts: numbers }).ok)
    ? (raw.headline as string[]).map((h) => h.trim())
    : fallback.headline;
  return {
    changes_text: text("changes_text", 240),
    breadth_text: text("breadth_text", 160),
    headline,
    reviews: fallback.reviews,
    group_names: fallback.group_names,
  };
}
