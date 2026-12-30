import { afterEach, describe, expect, it, vi } from "vitest";

const { fetchBars } = vi.hoisted(() => ({ fetchBars: vi.fn() }));
vi.mock("@/lib/alpaca-daily-bars", () => ({ fetchAlpacaDailyBars: fetchBars }));

import { hydrateReturns, lastCompletedDate, returnsFromBars } from "@/lib/signal-returns-hydrate";
import type { DigestPayload } from "@/lib/digest";

const bar = (date: string, close: number) => ({ date, close });
// Saturday 2025-11-29 falls 30 days before the end, so the 1m start is Friday the 28th.
const BARS = [bar("2024-12-27", 50), bar("2025-11-28", 80), bar("2025-12-26", 99), bar("2025-12-29", 100)];
const digest = (ticker: string) => ({ signals: [{ ticker }] }) as unknown as DigestPayload;

afterEach(() => { vi.useRealTimers(); fetchBars.mockReset(); });

describe("signal trailing returns", () => {
  it("computes each period with its real interval and price basis", () => {
    vi.useFakeTimers({ now: new Date("2025-12-30T15:00:00Z") });
    const r = returnsFromBars(BARS)!;
    expect(r["1d"]).toMatchObject({ value: 1.01, status: "available", start: "2025-12-26", end: "2025-12-29" });
    expect(r["1m"]).toMatchObject({ value: 25, status: "available", start: "2025-11-28", basis: "split-adjusted-close" });
    expect(r["1y"]).toMatchObject({ value: 100, status: "available", start: "2024-12-27" });
  });

  it("withholds bars that have gone stale", () => {
    vi.useFakeTimers({ now: new Date("2026-01-20T15:00:00Z") });
    expect(returnsFromBars(BARS)!["1m"].status).toBe("stale");
  });

  it("leaves a short history missing instead of inventing a period", () => {
    vi.useFakeTimers({ now: new Date("2025-12-30T15:00:00Z") });
    const r = returnsFromBars(BARS.slice(2))!;
    expect(r["1m"].status).toBe("missing");
    expect(r["1y"].status).toBe("missing");
  });

  it("ignores today's bar until the New York session is final", () => {
    expect(lastCompletedDate(new Date("2025-12-29T19:00:00Z"))).toBe("2025-12-28"); // 14:00 ET
    expect(lastCompletedDate(new Date("2025-12-29T22:00:00Z"))).toBe("2025-12-29"); // 17:00 ET
  });

  it("returns the digest unchanged when Alpaca gives nothing, and retries next time", async () => {
    fetchBars.mockResolvedValue(new Map());
    const input = digest("AAA");
    expect(await hydrateReturns(input)).toBe(input);
    await hydrateReturns(input);
    expect(fetchBars).toHaveBeenCalledTimes(2);
  });

  it("fills a covered ticker", async () => {
    vi.useFakeTimers({ now: new Date("2025-12-30T15:00:00Z") });
    fetchBars.mockResolvedValue(new Map([["BBB", BARS]]));
    const out = await hydrateReturns(digest("BBB"));
    expect(out.signals[0].returns?.["1m"].value).toBe(25);
  });

  it("does not refetch a ticker when another ticker set is requested inside the TTL", async () => {
    vi.useFakeTimers({ now: new Date("2025-12-30T15:00:00Z") });
    fetchBars.mockImplementation(async (tickers: string[]) => new Map(tickers.map((t) => [t, BARS])));
    const perUser = (...tickers: string[]) =>
      ({ signals: tickers.map((ticker) => ({ ticker })) }) as unknown as DigestPayload;
    await hydrateReturns(perUser("AAA", "BBB")); // first set fetches both
    await hydrateReturns(perUser("CCC"));         // a different set fetches only what it lacks
    await hydrateReturns(perUser("AAA", "BBB"));  // back to the first set: still cached
    expect(fetchBars).toHaveBeenCalledTimes(2);
    expect(fetchBars.mock.calls[1][0]).toEqual(["CCC"]);
  });
});
