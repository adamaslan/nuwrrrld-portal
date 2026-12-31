import { describe, expect, it } from "vitest";
import { cardSummary } from "@/lib/shared/signal-summary";
import type { SignalPayload } from "@/lib/digest";

const base: SignalPayload = {
  id: "AAPL", ticker: "AAPL", direction: "bullish", timeframe: "medium", confidence: "high",
  title: "", explanation: "", indicators: [], generatedAt: "2026-12-30T22:00:00Z", isStale: false,
};
const oneDay = (value: number, status: "available" | "missing" = "available") => ({
  "1d": { value, status, start: "2026-12-29", end: "2026-12-30", basis: "split-adjusted-close" as const },
  "1m": { value: null, status: "missing" as const, start: null, end: null, basis: "unknown" as const },
  "1y": { value: null, status: "missing" as const, start: null, end: null, basis: "unknown" as const },
});

describe("cardSummary", () => {
  it("states direction and confidence from the payload only", () => {
    expect(cardSummary({ signal: base })).toEqual(["Bullish (high confidence)."]);
  });

  it("says neutral when there is no direction", () => {
    expect(cardSummary({ signal: { ...base, direction: "neutral" } })).toEqual(["No clear direction (high confidence)."]);
  });

  it("mentions a flip only when the previous direction was a real one", () => {
    const flipped = cardSummary({ signal: base, previous: { direction: "bearish" } });
    expect(flipped[0]).toContain("flipped from bearish");
    expect(cardSummary({ signal: base, previous: { direction: "neutral" } })[0]).not.toContain("flipped");
  });

  it("adds the 1-day move only when it is notable and available", () => {
    expect(cardSummary({ signal: { ...base, returns: oneDay(-6.82) } })).toContain("It moved −6.8% in the last session.");
    expect(cardSummary({ signal: { ...base, returns: oneDay(1.2) } }).join(" ")).not.toContain("moved");
    expect(cardSummary({ signal: { ...base, returns: oneDay(-6.82, "missing") } }).join(" ")).not.toContain("moved");
  });

  it("drops the move sentence for stale signals", () => {
    expect(cardSummary({ signal: { ...base, isStale: true, returns: oneDay(9) } }).join(" ")).not.toContain("moved");
  });

  it("counts inputs when the payload has them", () => {
    const out = cardSummary({ signal: { ...base, signalCounts: { bullish: 4, bearish: 2, total: 7 } } });
    expect(out[out.length - 1]).toBe("4 of 7 inputs are bullish and 2 bearish.");
  });
});
