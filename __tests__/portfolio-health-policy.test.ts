import { describe, it, expect } from "vitest";
import {
  buildLocalHealth,
  buildLocalSuggestions,
  latestPortfolioSession,
  type HealthCardInput,
} from "@/lib/portfolio-health-policy";

const card = (over: Partial<HealthCardInput> = {}): HealthCardInput => ({
  ticker: "AAPL",
  universe: "stock",
  score: 0,
  action: "HOLD",
  dataQuality: 1,
  ...over,
});

const NOW = new Date("2026-12-11T14:00:00Z");
const recent = { barDate: "2026-12-10", isFinal: true };
const current = (ticker: string, over: Partial<HealthCardInput> = {}) => card({ ticker, ...recent, ...over });

describe("buildLocalHealth", () => {
  it("has no score with no cards; partial-only or invalid dates are explicitly insufficient", () => {
    expect(buildLocalHealth([], [], NOW)).toBeNull();
    expect(buildLocalHealth(["A"], [], NOW)).toMatchObject({ score: null, grade: null, gradeStatus: "insufficient",
      diagnostics: { requested: 1, covered: 0, freshFinal: 0, meanQualityPct: null } });
    const partialOnly = buildLocalHealth(["A"], [current("A", { isFinal: false })], NOW);
    expect(partialOnly).toMatchObject({ score: null, gradeStatus: "insufficient" });
    const h = buildLocalHealth(["A", "B", "C"], [current("A", { isFinal: false }),
      current("B", { barDate: "2027-02-01" }), current("C", { barDate: "2026-11-31" })], NOW)!;
    expect(h).toMatchObject({ score: null, grade: null, gradeStatus: "insufficient", diagnostics: { partial: 1, undated: 2 } });
    expect(h.factors.some(f => f.name === "Directional risk")).toBe(false);
  });

  it("uses identical eligibility for signal and direction, so stale and future outliers cannot change the grade", () => {
    const watchlist = ["A", "B", "C", "D", "E"];
    const core = [current("A", { score: 40, action: "BUY" }), current("B"), current("C")];
    const h = buildLocalHealth(watchlist, core, NOW)!;
    const contaminated = buildLocalHealth(watchlist, [...core,
      current("D", { score: -99, action: "SELL", barDate: "2026-10-01" }),
      current("E", { score: 99, action: "BUY", barDate: "2027-02-01" }),
    ], NOW)!;
    expect(h).toMatchObject({ score: 58, gradeStatus: "graded" });
    expect(contaminated).toMatchObject({ score: h.score, grade: h.grade, gradeStatus: "graded" });
    expect(contaminated.factors.filter(f => f.name !== "Signal coverage")).toEqual(h.factors.filter(f => f.name !== "Signal coverage"));
    expect(contaminated.diagnostics).toMatchObject({ covered: 5, stale: 1, undated: 1 });
  });

  it("withholds the headline grade when most signals are stale or lack sufficient quality", () => {
    const h = buildLocalHealth(["A", "B", "C", "D"], [current("A", { score: 80, action: "BUY" }),
      current("B", { barDate: "2026-11-10" }), current("C", { barDate: "2026-11-10" }),
      current("D", { dataQuality: 0.4 })], NOW)!;
    expect(h).toMatchObject({ score: null, grade: null, gradeStatus: "provisional", diagnostics: { covered: 4, stale: 2 } });
    expect(h.summary).toContain("1 of 4 watchlist names have an eligible signal");
  });

  it("evaluates a quiet watchlist as directionally neutral and measures breadth from the requested set", () => {
    const h = buildLocalHealth(["A", "B", "C", "D", "E"], [current("A"), current("B"), current("C")], NOW)!;
    expect(h.factors.find(f => f.name === "Directional risk")?.score).toBe(50);
    expect(h.factors.find(f => f.name === "Watchlist breadth")?.score).toBe(50);
  });
});

describe("buildLocalSuggestions", () => {
  it("returns nothing actionable for an all-neutral, broad book", () => {
    const cards = Array.from({ length: 10 }, (_, i) => card({ ticker: `T${i}`, score: 0 }));
    expect(buildLocalSuggestions(cards, 10)).toEqual([]);
  });

  it("surfaces the worst SELLs first, as high priority", () => {
    const out = buildLocalSuggestions(
      [
        card({ ticker: "OK", score: 5 }),
        current("BAD", { score: -50, action: "SELL" }),
        current("WORSE", { score: -90, action: "SELL" }),
      ],
      3, NOW,
    );
    expect(out[0].ticker).toBe("WORSE");
    expect(out[0].priority).toBe("high");
    expect(out.every(s => s.disclaimer.length > 0)).toBe(true);
  });

  it("nudges on breadth only for a thin watchlist", () => {
    const thin = buildLocalSuggestions([card({ ticker: "AAPL" })], 1);
    expect(thin.some(s => s.id === "local-breadth")).toBe(true);
    const broad = buildLocalSuggestions([card({ ticker: "AAPL" })], 20);
    expect(broad.some(s => s.id === "local-breadth")).toBe(false);
  });

  it("caps the list", () => {
    const cards = Array.from({ length: 40 }, (_, i) =>
      current(`S${i}`, { score: -60, action: "SELL" }),
    );
    expect(buildLocalSuggestions(cards, 40, NOW)).toHaveLength(3);
  });
});

it("separates signal confidence from the grade and reports observed risk context", () => {
  const health = buildLocalHealth(["A", "B", "C", "D"], [
    card({ ticker: "A", action: "BUY", score: 60, barDate: "2026-12-10", isFinal: true, dataQuality: 1 }),
    card({ ticker: "B", action: "SELL", score: -60, barDate: "2026-11-10", isFinal: true, dataQuality: 0.5 }),
    card({ ticker: "C", action: "HOLD", barDate: "2026-12-11", isFinal: false, dataQuality: 0.5 }),
  ], new Date("2026-12-11T14:00:00Z"))!;
  expect(health.diagnostics).toMatchObject({
    requested: 4, covered: 3, freshFinal: 1, stale: 1, partial: 1, undated: 0,
    meanQualityPct: 67, buy: 1, hold: 1, sell: 1,
  });
  expect(health.factors.find(f => f.name === "Directional risk")?.description).toContain("1 BUY");

});

it("cites the bar and scoring inputs without treating unavailable indicators as neutral evidence", () => {
  const [idea] = buildLocalSuggestions([card({ ticker: "A", score: -60, action: "SELL",
    source: "modal-eod", barDate: "2026-12-10", isFinal: true, scoreVersion: "fixture-v1",
    tokens: { direction: "bearish", confluence: "strong", macd: "bearish_cross", rsi: "neutral", adx: "trending", vol: "high" },
    missingFields: ["rsi"],
  })], 8, NOW);
  expect(idea.evidence).toMatchObject({ source: "modal-eod", barDate: "2026-12-10", isFinal: true,
    action: "SELL", score: -60, scoreVersion: "fixture-v1", missingFields: ["RSI"],
    signals: expect.arrayContaining(["Strong bearish confluence", "MACD: bearish cross"]),
  });
  expect(idea.evidence?.signals.join(" ")).not.toMatch(/RSI/);
});


it("ranks only eligible finished bars and does not turn a snapshot into a trend", () => {
  const ideas = buildLocalSuggestions([
    current("NOW", { score: 40, action: "BUY" }),
    current("STALE", { score: -99, action: "SELL", barDate: "2026-10-01" }),
    current("FUTURE", { score: 99, action: "BUY", barDate: "2027-02-01" }),
    current("INVALID", { score: 99, action: "BUY", barDate: "2026-11-31" }),
    current("PARTIAL", { score: 99, action: "BUY", isFinal: false }),
    current("LOW", { score: 99, action: "BUY", dataQuality: 0.2 }),
  ], 6, NOW);
  expect(ideas.map(i => i.title)).toEqual(["NOW: BUY signal as of 2026-12-10"]);
});

const fridayBuys = ["A", "B", "C"].map(ticker => current(ticker, { barDate: "2026-12-11", score: 70, action: "BUY" }));
it("keeps Friday final bars eligible through Monday open and expires them at Monday close in both views", () => {
  const names = fridayBuys.map(c => c.ticker);
  const beforeClose = new Date("2026-12-14T20:59:59Z");
  const atClose = new Date("2026-12-14T21:00:00Z");
  expect(buildLocalHealth(names, fridayBuys, beforeClose)?.gradeStatus).toBe("graded");
  expect(buildLocalSuggestions(fridayBuys, names.length, beforeClose).filter(s => s.ticker)).toHaveLength(3);
  expect(buildLocalHealth(names, fridayBuys, atClose)?.gradeStatus).toBe("insufficient");
  expect(buildLocalSuggestions(fridayBuys, names.length, atClose).filter(s => s.ticker)).toHaveLength(0);
});

it.each([
  ["2026-04-06T13:30:00Z", "2026-04-02"], // Good Friday + weekend + Monday open (EDT)
  ["2026-12-28T20:59:59Z", "2026-12-24"], // Christmas + weekend + Monday (EST)
  ["2026-11-27T17:59:59Z", "2026-11-25"], // Thanksgiving + before Friday early close
  ["2026-11-27T18:00:00Z", "2026-11-27"], // Friday early close 1 PM EST
])("selects the actual completed session at %s", (time, expected) => {
  expect(latestPortfolioSession(new Date(time))).toBe(expected);
});
