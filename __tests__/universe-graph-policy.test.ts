import { describe, expect, it } from "vitest";
import {
  dailyActionCounts,
  heatmapCells,
  runLineage,
  scoreDistribution,
  universeFreshness,
  type UniverseGraphRow,
} from "@/lib/shared/universe-graph-policy";

const row = (over: Partial<UniverseGraphRow> = {}): UniverseGraphRow => ({
  ticker: "AAA",
  universe: "stock",
  action: "HOLD",
  score: 50,
  barDate: "2026-11-27",
  ...over,
});

describe("dailyActionCounts", () => {
  it("counts each action per session and orders sessions oldest first", () => {
    const out = dailyActionCounts([
      row({ barDate: "2026-11-30", action: "BUY" }),
      row({ barDate: "2026-11-27", action: "SELL" }),
      row({ barDate: "2026-11-27", action: "HOLD" }),
      row({ barDate: "2026-11-27", action: "BUY" }),
    ]);
    expect(out).toEqual([
      { date: "2026-11-27", buy: 1, hold: 1, sell: 1, total: 3 },
      { date: "2026-11-30", buy: 1, hold: 0, sell: 0, total: 1 },
    ]);
  });

  it("returns nothing for no rows rather than a zero-filled day", () => {
    expect(dailyActionCounts([])).toEqual([]);
  });
});

describe("scoreDistribution", () => {
  it("puts a score of 100 in the top band, not an eleventh", () => {
    const { buckets } = scoreDistribution([row({ score: 100 }), row({ score: 95 })]);
    expect(buckets).toHaveLength(10);
    expect(buckets[9].count).toBe(2);
  });

  it("counts out-of-range scores as invalid rather than clamping them", () => {
    const { buckets, invalid } = scoreDistribution([row({ score: -5 }), row({ score: 140 })]);
    expect(invalid).toBe(2);
    expect(buckets.every((b) => b.count === 0)).toBe(true);
  });

  it("counts non-finite scores as invalid instead of zero", () => {
    const { buckets, invalid } = scoreDistribution([row({ score: Number.NaN }), row({ score: 42 })]);
    expect(invalid).toBe(1);
    expect(buckets[4].count).toBe(1);
    expect(buckets[0].count).toBe(0);
  });
});

describe("heatmapCells", () => {
  it("sorts strongest first and breaks ties on ticker", () => {
    const cells = heatmapCells([
      row({ ticker: "ZZZ", score: 70 }),
      row({ ticker: "BBB", score: 70 }),
      row({ ticker: "AAA", score: 90 }),
    ]);
    expect(cells.map((c) => c.ticker)).toEqual(["AAA", "BBB", "ZZZ"]);
  });

  it("leaves out non-finite scores; scoreDistribution counts them", () => {
    expect(heatmapCells([row({ score: Number.NaN })])).toEqual([]);
  });
});

describe("universeFreshness", () => {
  const now = new Date("2026-11-30T15:00:00Z");

  it("is missing when there are no rows", () => {
    expect(universeFreshness({ latestBarDate: null, runPartial: false, now })).toEqual({
      state: "missing",
      ageDays: null,
    });
  });

  it("is missing when the date does not parse", () => {
    expect(universeFreshness({ latestBarDate: "not-a-date", runPartial: false, now }).state).toBe("missing");
  });

  it("is fresh within the allowed age", () => {
    expect(universeFreshness({ latestBarDate: "2026-11-27", runPartial: false, now })).toEqual({
      state: "fresh",
      ageDays: 3,
    });
  });

  it("is stale past the allowed age", () => {
    expect(universeFreshness({ latestBarDate: "2026-11-20", runPartial: false, now }).state).toBe("stale");
  });

  it("reports partial for a recent run that covered only part of the universe", () => {
    expect(universeFreshness({ latestBarDate: "2026-11-30", runPartial: true, now }).state).toBe("partial");
  });

  it("prefers stale over partial when both hold", () => {
    expect(universeFreshness({ latestBarDate: "2026-11-01", runPartial: true, now }).state).toBe("stale");
  });
});

describe("runLineage", () => {
  it("names the single run when every card came from one run", () => {
    expect(runLineage([{ sourceRunId: "run-b" }, { sourceRunId: "run-b" }])).toEqual({
      runIds: ["run-b"],
      unattributed: 0,
    });
  });

  it("lists distinct runs in sorted order and counts cards with no run id", () => {
    expect(
      runLineage([{ sourceRunId: "run-b" }, { sourceRunId: "run-a" }, { sourceRunId: null }, { sourceRunId: "run-b" }]),
    ).toEqual({ runIds: ["run-a", "run-b"], unattributed: 1 });
  });

  it("treats rows that omit the field as unattributed", () => {
    expect(runLineage([{}, {}])).toEqual({ runIds: [], unattributed: 2 });
  });

  it("is empty for no rows", () => {
    expect(runLineage([])).toEqual({ runIds: [], unattributed: 0 });
  });
});
