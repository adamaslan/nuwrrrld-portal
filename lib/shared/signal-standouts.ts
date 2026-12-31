/**
 * Picks for the daily summary graphs. Pure and deterministic: the same digest
 * always gives the same picks, with ties broken by ticker.
 *
 * Stale signals are never picked. Graph 2 ranks by the raw 1-day move: the
 * volatility-normalised version needs daily closes the digest does not carry.
 */
import type { SignalPayload } from "@/lib/digest";

export interface Bar { ticker: string; value: number; direction: SignalPayload["direction"] }

export interface Standouts {
  /** Strongest confluence scores, bullish first. Up to five of each side. */
  strongest: Bar[];
  /** Largest 1-day moves by absolute size. Up to eight. */
  moves: Bar[];
  /** Trailing 1-year returns for the top signals from each side. Up to three. */
  leaders: Bar[];
}

const byTicker = (a: { ticker: string }, b: { ticker: string }) => a.ticker.localeCompare(b.ticker);

export function pickStandouts(signals: SignalPayload[]): Standouts {
  const fresh = signals.filter(s => !s.isStale && typeof s.score === "number" && Number.isFinite(s.score));
  const bullish = fresh.filter(s => s.direction === "bullish").sort((a, b) => b.score! - a.score! || byTicker(a, b));
  const bearish = fresh.filter(s => s.direction === "bearish").sort((a, b) => a.score! - b.score! || byTicker(a, b));
  const toBar = (s: SignalPayload, value: number): Bar => ({ ticker: s.ticker, value, direction: s.direction });

  const strongest = [...bullish.slice(0, 5), ...bearish.slice(0, 5)].map(s => toBar(s, s.score!));

  const moves = signals
    .filter(s => !s.isStale && s.returns?.["1d"]?.status === "available" && s.returns["1d"].value != null)
    .map(s => toBar(s, s.returns!["1d"].value!))
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value) || byTicker(a, b))
    .slice(0, 8);

  // Graph 3 takes the top two bullish and top one bearish, from the strongest
  // picks, and shows their 1-year return where one exists.
  const leaderPool = [...bullish.slice(0, 2), ...bearish.slice(0, 1)];
  const leaders = leaderPool
    .filter(s => s.returns?.["1y"]?.status === "available" && s.returns["1y"].value != null)
    .map(s => toBar(s, s.returns!["1y"].value!));

  return { strongest, moves, leaders };
}
