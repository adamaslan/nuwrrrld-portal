import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { CARDS_STALE_SESSIONS, cardFreshness, toIsoDate } from "@/lib/shared/card-freshness";
import { FALLBACK_STALE_SESSIONS, freshnessVerdict } from "@/scripts/check-card-freshness.mjs";
import { DEFAULT_GATING_DEPS, healthVerdict, parseGatingDeps } from "@/scripts/check-portal-health.mjs";
import {
  MAX_SEARCH_DAYS, cronMatches, extractSchedules, findMissedRuns, latestSlot, parseCron, parseCronField,
} from "@/scripts/check-missed-runs.mjs";

const mocks = vi.hoisted(() => ({ sql: vi.fn(), latest: vi.fn() }));
vi.mock("@/lib/db", () => ({ default: mocks.sql }));
vi.mock("@/lib/stripe", () => ({ PRICES: {} }));
vi.mock("@/lib/pipeline-run-log-db", () => ({ logPipelineRun: vi.fn() }));
vi.mock("@/lib/ticker-cards-db", () => ({
  latestCardBarDate: mocks.latest, upsertCards: vi.fn(), upsertUniverse: vi.fn(), listActiveTickers: vi.fn(),
  coverageForDate: vi.fn(), coverageForUniverseAndDate: vi.fn(),
}));
import { GET as healthGET } from "@/app/api/health/route";
import { GET as hydrateGET } from "@/app/api/pipeline/hydrate-universe/route";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("shared card freshness (one rule for health, endpoint and workflow)", () => {
  it("alerts after one missed nightly run, not five", () => {
    expect(CARDS_STALE_SESSIONS).toBe(2);
    expect(FALLBACK_STALE_SESSIONS).toBe(CARDS_STALE_SESSIONS);
    // Normal: yesterday's bar on a session morning.
    expect(cardFreshness("2026-10-19", "2026-10-20")).toMatchObject({ sessionsBehind: 1, stale: false });
    // One missed nightly run.
    expect(cardFreshness("2026-10-16", "2026-10-20")).toMatchObject({ sessionsBehind: 2, stale: true });
  });

  it("reproduces the 2026-10-14 outage the old rule left green", () => {
    // Old endpoint: 3 weekdays strictly between, fail only above 3 → green.
    expect(cardFreshness("2026-10-14", "2026-10-20")).toMatchObject({ sessionsBehind: 4, stale: true });
    // Matches the live /api/health message on 2026-10-21 ("5 trading days old").
    expect(cardFreshness("2026-10-14", "2026-10-21").sessionsBehind).toBe(5);
  });

  it("skips weekends and NYSE holidays", () => {
    expect(cardFreshness("2026-10-16", "2026-10-19")).toMatchObject({ sessionsBehind: 1, stale: false });
    // Thanksgiving 2026-11-26 is closed: Wed bar is one session behind on Fri.
    expect(cardFreshness("2026-11-25", "2026-11-27")).toMatchObject({ sessionsBehind: 1, stale: false });
    // A holiday morning is not a session, so Friday's bar is still current.
    expect(cardFreshness("2026-11-25", "2026-11-26")).toMatchObject({ sessionsBehind: 0, stale: false });
  });

  it("normalizes Date and string bar dates", () => {
    expect(toIsoDate(new Date("2026-10-14T00:00:00Z"))).toBe("2026-10-14");
    expect(toIsoDate("2026-10-14")).toBe("2026-10-14");
    expect(toIsoDate(null)).toBeNull();
    expect(toIsoDate("garbage")).toBeNull();
  });
});

describe("/api/health cards dependency", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const name of ["MCP_BACKEND_URL", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "OPENROUTER_API_KEY", "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY"]) {
      vi.stubEnv(name, "");
    }
  });

  async function healthWithLatest(latest: unknown, now: string) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    mocks.sql.mockImplementation(async (strings: TemplateStringsArray) =>
      strings.join("").includes("MAX(bar_date)") ? [{ latest }] : [{ "?column?": 1 }]);
    return (await healthGET()).json();
  }

  it("degrades with the shared verdict and message", async () => {
    const body = await healthWithLatest(new Date("2026-10-14T00:00:00Z"), "2026-10-21T16:48:00Z");
    expect(body.cards).toMatchObject({ status: "degraded", error: "latest bar 2026-10-14 is 5 trading days old" });
    expect(body.status).toBe("degraded");
  });

  it("stays ok one session behind", async () => {
    const body = await healthWithLatest("2026-10-20", "2026-10-21T13:00:00Z");
    expect(body.cards.status).toBe("ok");
  });

  it("degrades when ticker_cards is empty", async () => {
    const body = await healthWithLatest(null, "2026-10-21T13:00:00Z");
    expect(body.cards).toMatchObject({ status: "degraded", error: "ticker_cards is empty" });
  });
});

describe("GET /api/pipeline/hydrate-universe?meta=freshness", () => {
  const request = () => new NextRequest("https://example.test/api/pipeline/hydrate-universe?meta=freshness", {
    headers: { authorization: "Bearer test-only-push-secret" },
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("PORTAL_PUSH_SECRET", "test-only-push-secret");
  });

  it("returns the shared verdict, with staleTradingDays as an alias", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-20T17:49:00Z"));
    mocks.latest.mockResolvedValue("2026-10-14");
    const body = await (await hydrateGET(request())).json();
    expect(body).toMatchObject({
      ok: true, latestBarDate: "2026-10-14", sessionsBehind: 4, staleTradingDays: 4, threshold: 2, stale: true,
    });
    expect(freshnessVerdict(body).ok).toBe(false);
  });

  it("reports an empty table without a count", async () => {
    mocks.latest.mockResolvedValue(null);
    const body = await (await hydrateGET(request())).json();
    expect(body).toMatchObject({ ok: true, latestBarDate: null, sessionsBehind: null });
    expect(freshnessVerdict(body)).toMatchObject({ ok: false });
  });
});

describe("check-card-freshness verdict", () => {
  it("uses the portal threshold and count", () => {
    expect(freshnessVerdict({ latestBarDate: "2026-10-19", sessionsBehind: 1, threshold: 2 }).ok).toBe(true);
    expect(freshnessVerdict({ latestBarDate: "2026-10-16", sessionsBehind: 2, threshold: 2 })).toMatchObject({
      ok: false, reason: "ranked universe is stale",
    });
  });

  it("converts an older deployment's strictly-between count", () => {
    // The 2026-10-20 production response, before this change deploys.
    expect(freshnessVerdict({ latestBarDate: "2026-10-14", staleTradingDays: 3 })).toMatchObject({
      ok: false, line: "latest bar_date=2026-10-14 sessionsBehind=4 threshold=2",
    });
    expect(freshnessVerdict({ latestBarDate: "2026-10-19", staleTradingDays: 0 }).ok).toBe(true);
  });

  it("an override of 0 always alerts (for testing the alert path)", () => {
    expect(freshnessVerdict({ latestBarDate: "2026-10-20", sessionsBehind: 0, threshold: 2 }, "0").ok).toBe(false);
  });

  it("fails closed on an empty table or a body with no count", () => {
    expect(freshnessVerdict({ latestBarDate: null }).ok).toBe(false);
    expect(freshnessVerdict({ latestBarDate: "2026-10-20" }).ok).toBe(false);
  });
});

describe("check-portal-health verdict", () => {
  // Live response captured 2026-10-21T16:48:20Z (HTTP 200).
  const live = {
    status: "degraded",
    mcp: { status: "degraded", latencyMs: null, error: "unreachable" },
    neon: { status: "ok", latencyMs: 47 },
    cards: { status: "degraded", latencyMs: 85, error: "latest bar 2026-10-14 is 5 trading days old" },
    stripe: { status: "not_configured", latencyMs: null },
    openrouter: { status: "ok", latencyMs: 333 },
    clerk: { status: "ok", latencyMs: null },
    ts: "2026-10-21T16:48:20.101Z",
  };

  it("alerts on the live 2026-10-21 response even though it was HTTP 200", () => {
    const verdict = healthVerdict(200, live);
    expect(verdict.ok).toBe(false);
    expect(verdict.problems).toEqual(["cards is degraded (latest bar 2026-10-14 is 5 trading days old)"]);
  });

  it("ignores mcp and not_configured dependencies by default", () => {
    const healthy = { ...live, cards: { status: "ok", latencyMs: 1 } };
    expect(healthVerdict(200, healthy).ok).toBe(true);
    expect(healthVerdict(200, healthy, ["neon", "cards", "mcp"]).ok).toBe(false);
  });

  it("any down dependency, a missing gating dependency, or a non-JSON 5xx alerts", () => {
    const healthy = { ...live, cards: { status: "ok", latencyMs: 1 } };
    expect(healthVerdict(503, { ...healthy, stripe: { status: "down" } }).problems).toEqual(["stripe is down"]);
    expect(healthVerdict(200, { neon: { status: "ok" } }).problems).toEqual(["cards is missing from the health response"]);
    expect(healthVerdict(502, null).ok).toBe(false);
  });

  it("parses the gating list strictly", () => {
    expect(parseGatingDeps(undefined)).toEqual(DEFAULT_GATING_DEPS);
    expect(parseGatingDeps(" neon , cards,mcp ")).toEqual(["neon", "cards", "mcp"]);
    expect(() => parseGatingDeps("neon;rm")).toThrow();
  });
});

describe("check-missed-runs", () => {
  it("parses the cron subset the workflows use", () => {
    expect([...parseCronField("1-5", [0, 7])]).toEqual([1, 2, 3, 4, 5]);
    expect([...parseCronField("*/15", [0, 59])]).toEqual([0, 15, 30, 45]);
    expect([...parseCronField("0,30", [0, 59])]).toEqual([0, 30]);
    expect(() => parseCronField("MON", [0, 7])).toThrow();
    expect(() => parseCron("0 3 * *")).toThrow();
    expect(parseCron("0 16 * * 7").dow.has(0)).toBe(true);
  });

  it("matches New York crons across daylight saving", () => {
    const cron = parseCron("30 16 * * 1-5");
    expect(cronMatches(cron, new Date("2026-10-20T20:30:00Z"), "America/New_York")).toBe(true); // EDT
    expect(cronMatches(cron, new Date("2026-11-10T21:30:00Z"), "America/New_York")).toBe(true); // EST
    expect(cronMatches(cron, new Date("2026-11-10T20:30:00Z"), "America/New_York")).toBe(false);
    expect(cronMatches(cron, new Date("2026-10-24T20:30:00Z"), "America/New_York")).toBe(false); // Saturday
  });

  it("uses standard OR semantics when both day fields are restricted", () => {
    const cron = parseCron("0 0 1 * 1");
    expect(cronMatches(cron, new Date("2026-10-01T00:00:00Z"))).toBe(true); // 1st, a Thursday
    expect(cronMatches(cron, new Date("2026-10-05T00:00:00Z"))).toBe(true); // a Monday
    expect(cronMatches(cron, new Date("2026-10-06T00:00:00Z"))).toBe(false);
  });

  it("finds the latest due slot", () => {
    const slot = latestSlot([{ cron: "30 22 * * 1-5", timezone: "UTC" }, { cron: "0 15 * * 1-5", timezone: "UTC" }],
      new Date("2026-10-21T11:00:00Z"));
    expect(slot?.toISOString()).toBe("2026-10-20T22:30:00.000Z");
  });

  it("extracts every checked-in schedule, including timezones", () => {
    const paper = extractSchedules(readFileSync(".github/workflows/paper-portfolios.yml", "utf8"));
    expect(paper).toHaveLength(4);
    expect(paper.every((s) => s.timezone === "America/New_York")).toBe(true);
    const hydrate = extractSchedules(readFileSync(".github/workflows/hydrate-universe.yml", "utf8"));
    expect(hydrate).toEqual([{ cron: "30 22 * * 1-5", timezone: "UTC" }, { cron: "0 15 * * 1-5", timezone: "UTC" }]);
    expect(extractSchedules(readFileSync(".github/workflows/afternoon-pipeline.yml", "utf8"))).toEqual([]);
    expect(extractSchedules("    - cron: '23 6 * * *' # daily")).toEqual([{ cron: "23 6 * * *", timezone: "UTC" }]);
  });

  it("flags dropped, disabled and never-run schedules after the grace window only", () => {
    const now = new Date("2026-10-21T17:00:00Z");
    const windows = { graceHours: 6 };
    const problems = findMissedRuns([
      // Delayed but present: the 22:30 slot ran at 00:46 the next day.
      { path: "hydrate.yml", state: "active", schedules: [{ cron: "30 22 * * 1-5", timezone: "UTC" }, { cron: "0 15 * * 1-5", timezone: "UTC" }],
        scheduleRunTimes: ["2026-10-21T00:46:18Z"] },
      // 13:00 slot today is inside the grace window; yesterday's ran.
      { path: "freshness.yml", state: "active", schedules: [{ cron: "0 13 * * 1-5", timezone: "UTC" }],
        scheduleRunTimes: ["2026-10-20T17:49:24Z"] },
      // Dropped: last run predates the 03:00 slot.
      { path: "backup.yml", state: "active", schedules: [{ cron: "0 3 * * *", timezone: "UTC" }],
        scheduleRunTimes: ["2026-10-20T08:05:00Z"] },
      { path: "disabled.yml", state: "disabled_inactivity", schedules: [{ cron: "0 3 * * *", timezone: "UTC" }], scheduleRunTimes: [] },
      // Dispatch-only workflows are not judged.
      { path: "afternoon.yml", state: "active", schedules: [], scheduleRunTimes: [] },
    ], now, windows);
    expect(problems).toEqual([
      "backup.yml has no scheduled run since the 2026-10-21T03:00:00.000Z slot",
      "disabled.yml has a schedule but is disabled_inactivity",
    ]);
  });

  describe("weekly and monthly schedules (no fixed lookback)", () => {
    const windows = { graceHours: 6 };
    // Thursday, three days after the Monday slots — outside any 72 h window.
    const thursday = new Date("2026-10-22T12:00:00Z");
    const weekly = (runs: string[]) => ({
      path: "refresh-free-models.yml", state: "active", schedules: [{ cron: "17 6 * * 1", timezone: "UTC" }], scheduleRunTimes: runs,
    });
    const monthly = (runs: string[]) => ({
      path: "select-followed-tickers.yml", state: "active", schedules: [{ cron: "0 14 1 * *", timezone: "UTC" }], scheduleRunTimes: runs,
    });

    it("finds a weekly slot older than 72 hours", () => {
      expect(latestSlot([{ cron: "17 6 * * 1", timezone: "UTC" }], new Date("2026-10-22T06:00:00Z"))?.toISOString())
        .toBe("2026-10-19T06:17:00.000Z");
    });

    it("reports a missed weekly run and accepts a delayed one", () => {
      expect(findMissedRuns([weekly(["2026-10-12T15:32:00Z"])], thursday, windows)).toEqual([
        "refresh-free-models.yml has no scheduled run since the 2026-10-19T06:17:00.000Z slot",
      ]);
      // 2026-10-19 run fired at 13:22, seven hours late: still counts.
      expect(findMissedRuns([weekly(["2026-10-19T13:22:00Z"])], thursday, windows)).toEqual([]);
    });

    it("reports a missed monthly run three weeks after its slot", () => {
      const now = new Date("2026-10-21T17:00:00Z");
      expect(latestSlot(monthly([]).schedules, now)?.toISOString()).toBe("2026-10-01T14:00:00.000Z");
      expect(findMissedRuns([monthly(["2026-09-01T17:39:00Z"])], now, windows)).toEqual([
        "select-followed-tickers.yml has no scheduled run since the 2026-10-01T14:00:00.000Z slot",
      ]);
      // A failed run is still a run; missing-run detection is about absence.
      expect(findMissedRuns([monthly(["2026-10-01T19:17:00Z"])], now, windows)).toEqual([]);
    });

    it("keeps the grace window: a slot not yet past grace falls back to the previous one", () => {
      // 2026-11-01 14:00 slot is only 2 h old at 16:00, so October's slot is the due one.
      const now = new Date("2026-11-01T16:00:00Z");
      expect(findMissedRuns([monthly(["2026-10-01T19:17:00Z"])], now, windows)).toEqual([]);
      // Once past grace, the new slot must have a run.
      const later = new Date("2026-11-01T20:01:00Z");
      expect(findMissedRuns([monthly(["2026-10-01T19:17:00Z"])], later, windows)).toEqual([
        "select-followed-tickers.yml has no scheduled run since the 2026-11-01T14:00:00.000Z slot",
      ]);
    });

    it("handles a weekly New York schedule across the DST change", () => {
      // Saturday 16:00 New York: 20:00Z in EDT, 21:00Z in EST (2026-11-01 switch).
      const sched = [{ cron: "0 16 * * 6", timezone: "America/New_York" }];
      expect(latestSlot(sched, new Date("2026-11-05T00:00:00Z"))?.toISOString()).toBe("2026-10-31T20:00:00.000Z");
      expect(latestSlot(sched, new Date("2026-11-12T00:00:00Z"))?.toISOString()).toBe("2026-11-07T21:00:00.000Z");
    });

    it("mixed weekly + monthly crons use whichever slot is latest", () => {
      // model-usage-report: Mondays 05:00 and the 1st at 05:10.
      const sched = [{ cron: "0 5 * * 1", timezone: "UTC" }, { cron: "10 5 1 * *", timezone: "UTC" }];
      expect(latestSlot(sched, new Date("2026-10-02T00:00:00Z"))?.toISOString()).toBe("2026-10-01T05:10:00.000Z");
      expect(latestSlot(sched, new Date("2026-10-06T00:00:00Z"))?.toISOString()).toBe("2026-10-05T05:00:00.000Z");
    });

    it("flags a schedule that never fires instead of skipping it", () => {
      const started = Date.now();
      expect(latestSlot([{ cron: "0 0 30 2 *", timezone: "UTC" }], thursday)).toBeNull();
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(MAX_SEARCH_DAYS).toBeGreaterThanOrEqual(366);
      expect(findMissedRuns([{ path: "never.yml", state: "active", schedules: [{ cron: "0 0 30 2 *", timezone: "UTC" }], scheduleRunTimes: [] }], thursday, windows))
        .toEqual([`never.yml has a schedule that never fires within ${MAX_SEARCH_DAYS} days`]);
    });

    it("judges every checked-in schedule without a lookback limit", () => {
      for (const file of ["refresh-free-models.yml", "judge-followed-tickers.yml", "select-followed-tickers.yml", "model-usage-report.yml", "sync-corpus.yml", "live-smoke.yml"]) {
        const schedules = extractSchedules(readFileSync(`.github/workflows/${file}`, "utf8"));
        expect(schedules.length, file).toBeGreaterThan(0);
        expect(latestSlot(schedules, thursday), file).not.toBeNull();
      }
    });
  });
});
