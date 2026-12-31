/**
 * Shape rules, fallbacks and code-side picks for AI signal text. Pure: no model call here.
 * The model writes text; code decides which tickers, which groups and which setup labels are allowed.
 */
import { checkField } from '@/lib/shared/ai-text-guard';

export const SETUP_LABELS = ['trend', 'pullback', 'breakout', 'reversal', 'range', 'unclear'] as const;
export type SetupLabel = (typeof SETUP_LABELS)[number];

/** A05: any value outside the list is dropped, and the chip is hidden. */
export function validateSetup(v: unknown): SetupLabel {
  return typeof v === 'string' && (SETUP_LABELS as readonly string[]).includes(v) ? (v as SetupLabel) : 'unclear';
}

/** A06: exactly three questions, each 80 characters or fewer, none with advice wording. */
export function validateQuestions(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const out: string[] = [];
  for (const q of v) {
    if (typeof q !== 'string') return null;
    if (!checkField(q, { maxLen: 80 }).ok) return null;
    out.push(q.trim());
  }
  return out;
}

/** A01, A02 and A04 fallbacks: plain templates from the facts, so a model outage never blanks a card. */
export function fallbackWhy(direction: 'bullish' | 'bearish' | 'neutral', topInputs: readonly string[]): string {
  const word = direction === 'neutral' ? 'Neutral' : direction === 'bullish' ? 'Bullish' : 'Bearish';
  return topInputs.length ? `${word}. Strongest inputs: ${topInputs.slice(0, 2).join(', ')}.` : `${word}.`;
}

export function fallbackWrongIf(invalidation: number | null): string | null {
  return invalidation === null ? null : `The reading weakens below $${invalidation.toFixed(2)}.`;
}

export function fallbackRiskPlain(atrPct: number | null): string | null {
  return atrPct === null ? null : `Moves about ${atrPct.toFixed(1)}% on a typical day.`;
}

/** A03 fallbacks: one fixed sentence per flag. No flag means no note. */
export const DATA_NOTE_FALLBACK: Record<'stale' | 'bar_suspect' | 'thin' | 'age', string> = {
  stale: 'Price data is older than the latest session.',
  bar_suspect: 'Price data is under review, so price facts are hidden.',
  thin: 'Trading volume is thin, so moves can be exaggerated.',
  age: 'This reading is more than one session old.',
};

export interface PickRow {
  ticker: string;
  direction: 'bullish' | 'bearish' | 'neutral';
  score: number | null;
  isStale: boolean;
  flipped: boolean;
}

/**
 * A10: pick up to three rows to review first. Flips first, then the largest absolute score.
 * Stale rows are skipped, and only one row per exposure group is picked. The model only writes the reason.
 */
export function pickThreeToReview(rows: readonly PickRow[], groupOf: (ticker: string) => string | null): PickRow[] {
  const sorted = [...rows].sort((a, b) => {
    if (a.flipped !== b.flipped) return a.flipped ? -1 : 1;
    const d = Math.abs(b.score ?? 0) - Math.abs(a.score ?? 0);
    return d !== 0 ? d : a.ticker.localeCompare(b.ticker);
  });
  const picks: PickRow[] = [];
  const groupsUsed = new Set<string>();
  for (const row of sorted) {
    if (picks.length === 3) break;
    if (row.isStale) continue;
    const g = groupOf(row.ticker);
    if (g !== null) {
      if (groupsUsed.has(g)) continue;
      groupsUsed.add(g);
    }
    picks.push(row);
  }
  return picks;
}
