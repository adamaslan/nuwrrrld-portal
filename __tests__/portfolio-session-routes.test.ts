import { afterEach, expect, it, vi } from "vitest";

const { sql } = vi.hoisted(() => ({ sql: vi.fn() }));
vi.mock("@/lib/db", () => ({ default: sql }));
vi.mock("@/lib/watchlist-store", () => ({ getWatchlist: async () =>
  ["A", "B", "C"].map(ticker => ({ ticker })) }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: "fixture", getToken: async () => null }) }));

afterEach(() => { vi.useRealTimers(); vi.resetModules(); sql.mockReset(); });

it("rechecks cards at the session cutoff even when both old entries are still inside the TTL", async () => {
  const health = (await import("@/app/api/portfolio/health/route")).GET;
  const suggestions = (await import("@/app/api/portfolio/suggestions/route")).GET;
  sql.mockResolvedValue(["A", "B", "C"].map(ticker => ({ ticker, universe: "stock", bar_date: "2026-12-11",
    score: 70, action: "BUY", data_quality: 1, is_final: true })));
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-14T20:59:59Z"));
  expect(await (await health()).json()).toMatchObject({ gradeStatus: "graded" });
  expect((await (await suggestions()).json()).filter((s: { ticker?: string }) => s.ticker)).toHaveLength(3);
  vi.setSystemTime(new Date("2026-12-14T21:00:00Z"));
  expect(await (await health()).json()).toMatchObject({ gradeStatus: "insufficient", score: null });
  expect((await (await suggestions()).json()).filter((s: { ticker?: string }) => s.ticker)).toHaveLength(0);
  expect(sql).toHaveBeenCalledTimes(4);
});

it("returns insufficient coverage on an empty read and an error on failure, without caching either", async () => {
  const health = (await import("@/app/api/portfolio/health/route")).GET;
  const suggestions = (await import("@/app/api/portfolio/suggestions/route")).GET;
  sql.mockResolvedValue([]);
  const response = await health();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ gradeStatus: "insufficient", diagnostics: { covered: 0, requested: 3 } });
  expect((await suggestions()).status).toBe(200);
  sql.mockRejectedValue(new Error("fixture failure"));
  for (const read of [health, suggestions]) {
    const failed = await read();
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ error: "signal_cards_unavailable" });
  }
});
