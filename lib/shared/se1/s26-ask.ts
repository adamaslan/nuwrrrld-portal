/**
 * se1/s26-ask — the /scans?ask= bridge to the S26-015 slice. Pure; no I/O, no provider calls.
 * The input is a labelled SYNTHETIC fixture (hand-built bars), never market data, so the page can show
 * a cited evidence row end to end without a data source. A real feed replaces `S26_SYNTHETIC_INPUT` later.
 */
import type { DailyBar } from "@/lib/shared/se1/bar-only-batch-01";
import { runRecipe, selectRecipe, type RunInput, type RunResult } from "@/lib/shared/se1/s26-runner";

const HIGHS = [112, 113, 112, 113, 112, 113, 104, 105, 104, 105, 104, 105];
const LOWS = [99, 100, 99, 100, 99, 100, 99, 100, 99, 100, 99, 100];
const BARS: DailyBar[] = HIGHS.map((high, i) => ({
  date: `2026-01-${String(i + 1).padStart(2, "0")}`, open: 105, high, low: LOWS[i], close: 105, volume: 100,
}));

export const S26_SYNTHETIC_INPUT: RunInput = {
  cutoff: "2026-01-12", bars: { SYNTH: BARS }, source: "synthetic-fixture", feed: "none (hand-built)",
};

export type S26Ask =
  | { kind: "none"; reason: string }
  | { kind: "ran"; s26_id: string; result: RunResult };

/** Select a registered S26 recipe for the question and run it on the synthetic fixture. */
export function askS26(question: string, input: RunInput = S26_SYNTHETIC_INPUT): S26Ask {
  const s = selectRecipe(question);
  if (!s.selected) return { kind: "none", reason: s.reason };
  return { kind: "ran", s26_id: s.entry.s26_id, result: runRecipe(s.selected, input) };
}
