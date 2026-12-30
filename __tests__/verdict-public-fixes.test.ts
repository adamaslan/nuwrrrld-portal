import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const mocks = vi.hoisted(() => ({ sql: vi.fn(), livePrice: vi.fn(), og: vi.fn() }));
vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor(element: unknown) {
      mocks.og(element);
    }
  },
}));
vi.mock("@/lib/db", () => ({ default: mocks.sql }));
vi.mock("@/lib/live-price-db", () => ({ getLivePrice: mocks.livePrice }));

import { invalidationLevelImplausible, invalidationPriceLevels } from "@/lib/council-validate";
import { latestPublicVerdictTicker, saveVerdict } from "@/lib/council-db";
import { GET as ogCard } from "@/app/api/og/verdict/[ticker]/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sql.mockResolvedValue([]);
  mocks.livePrice.mockResolvedValue(null);
});

describe("invalidation price levels", () => {
  it.each([
    ["price closes below 72", [72]],
    ["price breaks below $71", [71]],
    ["close above $1,250.50 on volume", [1250.5]],
    // Durations, percentages and indicator thresholds are not price levels.
    ["price above 1y -13.4% downtrend level", []],
    ["RSI below 30 for two sessions", []],
    ["a drop of 8% from here", []],
    ["unexpected Fed rate hike or >5% YoY decline in iPhone shipments", []],
    ["no price or level provided", []],
    // Counts and dollar amounts in billions are not price levels.
    ["close below $180 over 3 sessions", [180]],
    ["below 95 at 2 consecutive closes", [95]],
    ["buyback falls under $2 billion", []],
    ["revenue below $1,250 million", []],
    ["price closes under $2", [2]],
    // Moving-average periods are not prices; "k" is part of the number.
    ["daily close below 200DMA", []],
    ["close below 50 SMA", []],
    ["close below 50EMA", []],
    ["close below $1k", [1000]],
    // An indicator only hides levels in its own clause.
    ["RSI(14) drops back decisively below 30", []],
    ["RSI below 30 or above 70", []],
    ["RSI below 30 or price below $72", [72]],
    ["volume dries up, close below $72", [72]],
  ])("%s -> %j", (text, levels) => {
    expect(invalidationPriceLevels(text)).toEqual(levels);
  });

  it("flags the AAPL 'closes below 72' row against a price in the hundreds", () => {
    expect(invalidationLevelImplausible("price closes below 72", 250)).toBe(true);
  });

  it("accepts a level near the price", () => {
    expect(invalidationLevelImplausible("price breaks below $71", 75)).toBe(false);
  });

  it("treats a missing or bad reference price as unknown, not implausible", () => {
    expect(invalidationLevelImplausible("price closes below 72", null)).toBe(false);
    expect(invalidationLevelImplausible("price closes below 72", 0)).toBe(false);
    expect(invalidationLevelImplausible("price closes below 72", Number.NaN)).toBe(false);
    expect(invalidationLevelImplausible(null, 250)).toBe(false);
  });
});

function insertedInvalidation(): unknown {
  const insert = mocks.sql.mock.calls.find((c) => (c[0] as string[]).join("?").includes("INSERT INTO council_verdicts"));
  // values: sessionId, ticker, direction, confidence, horizon, invalidation
  return insert?.[6];
}

describe("saveVerdict", () => {
  const verdict = { direction: "bullish" as const, confidence: "medium" as const, horizon: "1-5d", invalidation: "price closes below 72" };

  it("stores NULL for a level far from the live price", async () => {
    mocks.livePrice.mockResolvedValue({ ticker: "AAPL", price: 250, tradedAt: new Date().toISOString() });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await saveVerdict("s1", "AAPL", verdict);
    expect(insertedInvalidation()).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("keeps the level when it is near the live price", async () => {
    mocks.livePrice.mockResolvedValue({ ticker: "AAPL", price: 75, tradedAt: new Date().toISOString() });
    await saveVerdict("s1", "AAPL", verdict);
    expect(insertedInvalidation()).toBe("price closes below 72");
  });

  it("keeps a valid level that also names a session count", async () => {
    mocks.livePrice.mockResolvedValue({ ticker: "AAPL", price: 190, tradedAt: new Date().toISOString() });
    await saveVerdict("s1", "AAPL", { ...verdict, invalidation: "close below $180 over 3 sessions" });
    expect(insertedInvalidation()).toBe("close below $180 over 3 sessions");
  });

  it("keeps the level when there is no reference price", async () => {
    await saveVerdict("s1", "AAPL", verdict);
    expect(insertedInvalidation()).toBe("price closes below 72");
  });

  it("keeps the level when the reference price is stale", async () => {
    const tradedAt = new Date(Date.now() - 30 * 24 * 3600_000).toISOString();
    mocks.livePrice.mockResolvedValue({ ticker: "AAPL", price: 250, tradedAt });
    await saveVerdict("s1", "AAPL", verdict);
    expect(insertedInvalidation()).toBe("price closes below 72");
  });

  it("logs a failed insert instead of swallowing it, and does not throw", async () => {
    mocks.sql.mockRejectedValue(new Error("connection refused"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(saveVerdict("s1", "AAPL", verdict)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("saveVerdict failed for ticker=AAPL"));
    error.mockRestore();
  });
});

describe("homepage verdict link", () => {
  it("returns the newest ticker with a public verdict", async () => {
    mocks.sql.mockResolvedValue([{ ticker: "HACK" }]);
    expect(await latestPublicVerdictTicker()).toBe("HACK");
  });

  it("skips a ticker the verdict page would 404", async () => {
    mocks.sql.mockResolvedValue([{ ticker: "^GSPC" }, { ticker: "HACK" }]);
    expect(await latestPublicVerdictTicker()).toBe("HACK");
  });

  it("returns null when no ticker has one", async () => {
    mocks.sql.mockResolvedValue([]);
    expect(await latestPublicVerdictTicker()).toBeNull();
  });

  it("is no longer hardcoded to /verdict/MOO", () => {
    const src = readFileSync("app/page.tsx", "utf8");
    expect(src).not.toContain('href="/verdict/MOO"');
    expect(src).toContain("latestPublicVerdictTicker()");
  });

  it("verdict page hides implausible stored levels", () => {
    const src = readFileSync("app/verdict/[ticker]/page.tsx", "utf8");
    expect(src).toContain("invalidationLevelImplausible(latest?.invalidation, livePrice)");
  });
});

describe("verdict share card", () => {
  async function card(price: number) {
    mocks.sql.mockResolvedValue([{ direction: "bullish", invalidation: "price closes below 72", created_at: "2026-12-01T00:00:00Z" }]);
    mocks.livePrice.mockResolvedValue({ ticker: "AAPL", price });
    await ogCard(new Request("https://fixture.test"), { params: Promise.resolve({ ticker: "AAPL" }) });
    return JSON.stringify(mocks.og.mock.calls[0][0]);
  }

  it("omits a stored level far from the live price", async () => {
    const out = await card(250);
    expect(out).toContain("bullish");
    expect(out).not.toContain("closes below 72");
  });

  it("shows a level near the live price", async () => {
    expect(await card(75)).toContain("Invalidation: price closes below 72");
  });
});
