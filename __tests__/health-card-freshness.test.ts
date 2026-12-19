import { beforeEach, describe, expect, it, vi } from "vitest";

const sql = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ default: sql }));
vi.mock("@/lib/stripe", () => ({ PRICES: { monthly: "price_m", annual: "price_a" } }));

import { GET } from "@/app/api/health/route";

const today = new Date().toISOString().slice(0, 10);

/** Run the route with the freshness query returning `row`. */
async function cards(row: Record<string, unknown>) {
  sql.mockImplementation(async (strings: TemplateStringsArray) =>
    strings.join("").includes("per_ticker") ? [row] : [],
  );
  const body = await (await GET()).json();
  return (body.dependencies ?? body.checks ?? body).cards;
}

describe("health: card freshness over the active universe", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  });

  it("uses active tickers as the denominator", async () => {
    await cards({ latest: today, active: "5", fresh: "1" });
    const query = sql.mock.calls.map(([s]) => (s as TemplateStringsArray).join("")).find((q) => q.includes("per_ticker"));
    expect(query).toMatch(/FROM ticker_universe u LEFT JOIN ticker_cards/);
    expect(query).toMatch(/WHERE u\.active/);
  });

  it("is degraded when one of five active tickers has a recent card", async () => {
    expect(await cards({ latest: today, active: "5", fresh: "1" })).toMatchObject({ status: "degraded" });
  });

  it("is degraded just below 80% and ok at 80%", async () => {
    expect(await cards({ latest: today, active: "100", fresh: "79" })).toMatchObject({ status: "degraded" });
    expect(await cards({ latest: today, active: "100", fresh: "80" })).toMatchObject({ status: "ok" });
  });

  it("never reports an empty universe as healthy", async () => {
    expect(await cards({ latest: null, active: "0", fresh: "0" })).toMatchObject({
      status: "degraded",
      error: "no active tickers",
    });
  });
});
