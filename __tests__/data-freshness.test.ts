import { describe, expect, it } from "vitest";
import { dayNumber, freshnessOf } from "@/lib/shared/data-freshness";

describe("dayNumber", () => {
  it("parses a valid calendar day and rejects malformed or impossible dates", () => {
    expect(typeof dayNumber("2026-12-04")).toBe("number");
    expect(dayNumber("2026-12-05")! - dayNumber("2026-12-04")!).toBe(1);
    expect(dayNumber("2026-02-30")).toBeNull();
    expect(dayNumber("2026-12-4")).toBeNull();
    expect(dayNumber("not a date")).toBeNull();
    expect(dayNumber(null)).toBeNull();
    expect(dayNumber(undefined)).toBeNull();
  });
});

describe("freshnessOf", () => {
  it("is fresh when the data is within the cadence", () => {
    expect(freshnessOf("2026-12-04", "2026-12-04", 4)).toEqual({ state: "fresh", ageDays: 0 });
    expect(freshnessOf("2026-12-01", "2026-12-04", 4)).toEqual({ state: "fresh", ageDays: 3 });
  });

  it("is stale once the age exceeds the cadence, and the boundary is inclusive of the cadence", () => {
    expect(freshnessOf("2026-11-30", "2026-12-04", 4)).toEqual({ state: "fresh", ageDays: 4 });
    expect(freshnessOf("2026-11-29", "2026-12-04", 4)).toEqual({ state: "stale", ageDays: 5 });
  });

  it("is unknown, never fresh, when asOf or today is missing or malformed", () => {
    expect(freshnessOf(null, "2026-12-04", 4).state).toBe("unknown");
    expect(freshnessOf("2026-12-04", null, 4).state).toBe("unknown");
    expect(freshnessOf("garbage", "2026-12-04", 4).state).toBe("unknown");
  });

  it("is unknown when asOf is after today rather than reporting a negative age", () => {
    expect(freshnessOf("2026-12-05", "2026-12-04", 4)).toEqual({ state: "unknown", ageDays: null });
  });

  it("is unknown for a negative or non-finite cadence", () => {
    expect(freshnessOf("2026-12-04", "2026-12-04", -1).state).toBe("unknown");
    expect(freshnessOf("2026-12-04", "2026-12-04", Number.NaN).state).toBe("unknown");
  });
});
