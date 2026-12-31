import { describe, expect, it, vi } from "vitest";

import { splitTickers } from "../scripts/lib/splits.mjs";

const window = { start: "2026-11-01", end: "2026-11-10" };

describe("split detection", () => {
  it("returns forward and reverse splits for requested tickers across pages", async () => {
    const getJson = vi.fn()
      .mockResolvedValueOnce({ corporate_actions: { forward_splits: [{ symbol: "SOXX" }] }, next_page_token: "p2" })
      .mockResolvedValueOnce({ corporate_actions: { reverse_splits: [{ symbol: "ITA" }, { symbol: "OTHER" }] } });
    expect(await splitTickers(["SOXX", "ITA", "SPY"], { ...window, getJson })).toEqual(["ITA", "SOXX"]);
    expect(getJson.mock.calls[1][0].searchParams.get("page_token")).toBe("p2");
  });

  it("asks in batches and returns nothing when there are no splits", async () => {
    const getJson = vi.fn().mockResolvedValue({ corporate_actions: {} });
    const symbols = Array.from({ length: 250 }, (_, i) => `T${i}`);
    expect(await splitTickers(symbols, { ...window, getJson })).toEqual([]);
    expect(getJson).toHaveBeenCalledTimes(3);
  });
});
