import { describe, expect, it } from "vitest";
import { pickStandouts } from "@/lib/shared/signal-standouts";
import type { SignalPayload, SignalDirection } from "@/lib/digest";

function sig(ticker: string, direction: SignalDirection, score: number, extra: Partial<SignalPayload> = {}): SignalPayload {
  return {
    id: ticker, ticker, direction, timeframe: "medium", confidence: "high", title: "", explanation: "",
    indicators: [], generatedAt: "2026-12-30T22:00:00Z", isStale: false, score, ...extra,
  };
}
const ret = (value: number | null, status: "available" | "missing" = "available") => ({
  value, status, start: "2025-12-30", end: "2026-12-30", basis: "split-adjusted-close" as const,
});
const withReturns = (r1d: number | null, r1y: number | null) => ({
  returns: {
    "1d": ret(r1d), "1m": ret(0), "1y": ret(r1y),
  } as unknown as SignalPayload["returns"],
});

describe("pickStandouts", () => {
  it("takes the strongest scores from each side, bullish first, ties by ticker", () => {
    const out = pickStandouts([
      sig("BBB", "bullish", 0.5), sig("AAA", "bullish", 0.5), sig("CCC", "bearish", -0.9), sig("DDD", "neutral", 0.99),
    ]);
    expect(out.strongest.map(b => b.ticker)).toEqual(["AAA", "BBB", "CCC"]);
    expect(out.strongest.find(b => b.ticker === "DDD")).toBeUndefined();
  });

  it("never picks a stale signal", () => {
    const out = pickStandouts([sig("OLD", "bullish", 1, { isStale: true, ...withReturns(9, 9) })]);
    expect(out).toEqual({ strongest: [], moves: [], leaders: [] });
  });

  it("ranks moves by absolute size and keeps only available 1-day returns", () => {
    const out = pickStandouts([
      sig("UP", "bullish", 0.1, withReturns(2, null)),
      sig("DOWN", "bearish", -0.1, withReturns(-6.8, null)),
      sig("NONE", "bullish", 0.1, withReturns(null, null)),
    ]);
    expect(out.moves.map(b => [b.ticker, b.value])).toEqual([["DOWN", -6.8], ["UP", 2]]);
  });

  it("limits the leaders to the top two bullish and one bearish, with a 1-year value", () => {
    const out = pickStandouts([
      sig("B1", "bullish", 0.9, withReturns(0, 40)),
      sig("B2", "bullish", 0.8, withReturns(0, 20)),
      sig("B3", "bullish", 0.7, withReturns(0, 90)),
      sig("S1", "bearish", -0.9, withReturns(0, -30)),
    ]);
    expect(out.leaders.map(b => b.ticker)).toEqual(["B1", "B2", "S1"]);
  });

  it("is deterministic regardless of input order", () => {
    const list = [sig("X", "bullish", 0.4), sig("Y", "bullish", 0.4), sig("Z", "bearish", -0.4)];
    expect(pickStandouts(list)).toEqual(pickStandouts([...list].reverse()));
  });
});
