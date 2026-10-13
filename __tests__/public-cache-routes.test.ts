import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listAccounts: vi.fn(), getLatestRun: vi.fn(), getLatestRunAnySlot: vi.fn(),
  getNavSeries: vi.fn(), getAccount: vi.fn(), getPositions: vi.fn(),
  listOrders: vi.fn(), listActiveWatchlist: vi.fn(), getLivePrices: vi.fn(),
  loadArena: vi.fn(), callCouncilSeat: vi.fn(),
}));
vi.mock("@/lib/paper-db", () => mocks);
vi.mock("@/lib/live-price-db", () => mocks);
vi.mock("@/lib/paper-arena", () => mocks);
vi.mock("@/lib/openrouter", () => mocks);
vi.mock("@/lib/shared/paper-view", () => ({
  buildLeaderboardView: () => ({ accounts: [] }),
  buildAccountDetailView: (account: unknown) => account,
  buildNavSeriesView: (points: unknown) => points,
  buildWatchlistView: (entries: unknown) => ({ entries, version: 1 }),
}));

const routes = [
  { path: "council/sample", ttl: 21600, stale: 300, source: mocks.callCouncilSeat },
  { path: "paper/accounts", ttl: 300, stale: 60, source: mocks.listAccounts },
  { path: "paper/arena", ttl: 300, stale: 60, source: mocks.loadArena },
  { path: "paper/[account]", ttl: 300, stale: 60, source: mocks.getAccount },
  { path: "paper/[account]/nav", ttl: 300, stale: 60, source: mocks.getNavSeries },
  { path: "paper/[account]/orders", ttl: 120, stale: 60, source: mocks.listOrders },
  { path: "paper/[account]/watchlist", ttl: 1800, stale: 60, source: mocks.listActiveWatchlist },
] as const;

const loaders = {
  "council/sample": () => import("../app/api/council/sample/route"),
  "paper/accounts": () => import("../app/api/paper/accounts/route"),
  "paper/arena": () => import("../app/api/paper/arena/route"),
  "paper/[account]": () => import("../app/api/paper/[account]/route"),
  "paper/[account]/nav": () => import("../app/api/paper/[account]/nav/route"),
  "paper/[account]/orders": () => import("../app/api/paper/[account]/orders/route"),
  "paper/[account]/watchlist": () => import("../app/api/paper/[account]/watchlist/route"),
};

async function invoke(path: keyof typeof loaders, account = "t1", query = "") {
  const { GET } = await loaders[path]();
  return GET(new Request(`https://example.test/api/${path}${query}`), {
    params: Promise.resolve({ account }),
  }) as Promise<Response>;
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-13T12:00:00Z"));
  vi.stubEnv("OPENROUTER_API_KEY", "test-fixture");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.listAccounts.mockResolvedValue([]);
  mocks.getLatestRun.mockResolvedValue(null);
  mocks.getLatestRunAnySlot.mockResolvedValue(null);
  mocks.getNavSeries.mockResolvedValue([]);
  mocks.getAccount.mockImplementation(async (account: string) => ({ account }));
  mocks.getPositions.mockResolvedValue([]);
  mocks.listOrders.mockImplementation(async (account: string, limit: number, offset: number) => [{ account, limit, offset }]);
  mocks.listActiveWatchlist.mockResolvedValue([]);
  mocks.getLivePrices.mockResolvedValue(new Map());
  mocks.loadArena.mockResolvedValue({ accounts: [] });
  mocks.callCouncilSeat.mockResolvedValue({ answer: "sample", model: "fixture" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(routes)("public CDN caching: $path", ({ path, ttl, stale, source }) => {
  it("sets the same CDN policy on fresh and memory-cache responses, then refreshes after expiry", async () => {
    const fresh = await invoke(path);
    const expected = `public, max-age=0, s-maxage=${ttl}, stale-while-revalidate=${stale}`;
    expect(fresh.status).toBe(200);
    expect(fresh.headers.get("cache-control")).toBe(expected);
    const calls = source.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    const cached = await invoke(path);
    expect(cached.headers.get("cache-control")).toBe(expected);
    expect(await cached.json()).toEqual(await fresh.json());
    expect(source.mock.calls.length).toBe(calls);
    vi.advanceTimersByTime(ttl * 1000 + 1);
    const refreshed = await invoke(path);
    expect(refreshed.headers.get("cache-control")).toBe(expected);
    expect(source.mock.calls.length).toBeGreaterThan(calls);
  });

  it("does not advertise shared caching on upstream failures", async () => {
    source.mockRejectedValue(new Error("unavailable"));
    const response = await invoke(path);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBeNull();
  });
});

describe("URL-dependent public data", () => {
  it.each(routes.filter(({ path }) => path.includes("[account]")))("leaves invalid accounts uncached: $path", async ({ path }) => {
    const response = await invoke(path, "unknown");
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBeNull();
  });

  it("leaves unseeded accounts uncached", async () => {
    mocks.getAccount.mockResolvedValue(null);
    const response = await invoke("paper/[account]");
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBeNull();
  });

  it("keeps account paths and order pagination independent", async () => {
    const first = await invoke("paper/[account]", "t1");
    const second = await invoke("paper/[account]", "t2");
    expect(await first.json()).toEqual({ account: "t1" });
    expect(await second.json()).toEqual({ account: "t2" });
    const page1 = await invoke("paper/[account]/orders", "t1", "?limit=1&offset=0");
    const page2 = await invoke("paper/[account]/orders", "t1", "?limit=2&offset=2");
    expect((await page1.json()).orders).toEqual([{ account: "t1", limit: 1, offset: 0 }]);
    expect((await page2.json()).orders).toEqual([{ account: "t1", limit: 2, offset: 2 }]);
    expect(page2.headers.get("cache-control")).toContain("s-maxage=120");
  });
});
