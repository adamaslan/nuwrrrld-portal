/**
 * app-verify / app-report — pure logic behind the 5th pipeline (nwf5).
 * No DB, no Resend: thresholds, payload validation and email rendering only.
 */
import { describe, expect, it } from "vitest";
import { evaluateSnapshot, overallStatus, weekendAllowanceHours, type AppSnapshot } from "@/lib/app-verify";
import { parseAppRunReport, renderAppReportEmail, reportOverall } from "@/lib/app-report";
import { wantsDigest } from "@/lib/email/digest";
import { parseRecipients } from "@/lib/email/resend";

// Thursday 2026-10-08 13:00 America/New_York (EDT, UTC-4).
const THU_1PM = new Date("2026-10-08T17:00:00Z");
// Monday 2026-10-12 13:00 America/New_York.
const MON_1PM = new Date("2026-10-12T17:00:00Z");

function healthy(now: Date): AppSnapshot {
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
  return {
    activeUniverse: 500,
    cardTickers: 495,
    cardsLatestBarDate: "2026-10-07",
    livePricesLatest: minutesAgo(5),
    livePricesCount: 500,
    precomputedLatest: minutesAgo(12 * 60),
    precomputedCount: 40,
    digestLatest: minutesAgo(6 * 60),
    paperLatest: minutesAgo(4 * 60),
    paperLatestStatus: "ok",
    groundingPackCount: 120,
    pipelineRuns: {},
  };
}

const byId = (checks: { id: string; status: string }[], id: string) => checks.find((c) => c.id === id)?.status;

describe("evaluateSnapshot", () => {
  it("is all-ok for a healthy weekday snapshot", () => {
    const checks = evaluateSnapshot(healthy(THU_1PM), THU_1PM);
    expect(overallStatus(checks)).toBe("ok");
  });

  it("grades card staleness in trading days", () => {
    const s = healthy(THU_1PM);
    expect(byId(evaluateSnapshot({ ...s, cardsLatestBarDate: "2026-10-06" }, THU_1PM), "cards-fresh")).toBe("warn");
    expect(byId(evaluateSnapshot({ ...s, cardsLatestBarDate: "2026-10-05" }, THU_1PM), "cards-fresh")).toBe("fail");
    expect(byId(evaluateSnapshot({ ...s, cardsLatestBarDate: null }, THU_1PM), "cards-fresh")).toBe("fail");
  });

  it("treats Friday's bar as fresh on Monday", () => {
    const s = { ...healthy(MON_1PM), cardsLatestBarDate: "2026-10-09" };
    expect(byId(evaluateSnapshot(s, MON_1PM), "cards-fresh")).toBe("ok");
  });

  it("allows the weekend gap for daily jobs only on Monday", () => {
    const fridayNight = new Date(MON_1PM.getTime() - 64 * 3_600_000).toISOString();
    const mon = { ...healthy(MON_1PM), precomputedLatest: fridayNight };
    expect(byId(evaluateSnapshot(mon, MON_1PM), "precompute-ai")).toBe("ok");
    const thu = { ...healthy(THU_1PM), precomputedLatest: new Date(THU_1PM.getTime() - 64 * 3_600_000).toISOString() };
    expect(byId(evaluateSnapshot(thu, THU_1PM), "precompute-ai")).toBe("warn");
  });

  it("fails on an empty universe and low coverage; warns on an empty grounding pack", () => {
    const s = healthy(THU_1PM);
    expect(byId(evaluateSnapshot({ ...s, activeUniverse: 0 }, THU_1PM), "universe")).toBe("fail");
    expect(byId(evaluateSnapshot({ ...s, cardTickers: 100 }, THU_1PM), "cards-coverage")).toBe("fail");
    expect(byId(evaluateSnapshot({ ...s, groundingPackCount: 0 }, THU_1PM), "grounding")).toBe("warn");
  });

  it("downgrades paper runs to warn when the latest slot failed", () => {
    const checks = evaluateSnapshot({ ...healthy(THU_1PM), paperLatestStatus: "failed" }, THU_1PM);
    expect(byId(checks, "paper-runs")).toBe("warn");
  });

  it("grades live prices by minutes during the session", () => {
    const s = healthy(THU_1PM);
    const twoHours = new Date(THU_1PM.getTime() - 2 * 3_600_000).toISOString();
    expect(byId(evaluateSnapshot({ ...s, livePricesLatest: twoHours }, THU_1PM), "live-prices")).toBe("warn");
  });
});

describe("weekendAllowanceHours", () => {
  it("is 48 on a New York Monday and 0 otherwise", () => {
    expect(weekendAllowanceHours(MON_1PM)).toBe(48);
    expect(weekendAllowanceHours(THU_1PM)).toBe(0);
  });
});

describe("parseAppRunReport / renderAppReportEmail", () => {
  const body = {
    run_id: "nwf5-2026-10-08",
    started_at: "2026-10-08T17:00:00Z",
    finished_at: "2026-10-08T17:03:00Z",
    before: [{ id: "live-prices", label: "Live prices", status: "fail", detail: "no rows" }],
    after: [{ id: "live-prices", label: "Live prices", status: "ok", detail: "500 tickers" }],
    hydration: [{ id: "live-prices", status: "ok", detail: "500 upserted" }, { id: "cards", status: "skip", detail: "fresh" }],
    pages: [{ id: "/pricing", status: "ok", detail: "200" }, { id: "bogus", status: "nope", detail: "" }],
    health: [{ id: "neon", status: "ok", detail: "12ms" }],
    emails: [],
  };

  it("rejects bodies without a run id", () => {
    expect(parseAppRunReport({})).toBeNull();
    expect(parseAppRunReport(null)).toBeNull();
  });

  it("drops rows with unknown statuses and skips in checks", () => {
    const r = parseAppRunReport(body)!;
    expect(r.pages).toHaveLength(1);
    expect(r.hydration).toHaveLength(2);
  });

  it("headlines from after-state, not the pre-hydration red", () => {
    const r = parseAppRunReport(body)!;
    expect(reportOverall(r)).toBe("ok");
    const { subject, html } = renderAppReportEmail(r);
    expect(subject).toContain("✅");
    expect(subject).toContain("2026-10-08");
    expect(html).toContain("Hydration fixed: Live prices");
  });

  it("escapes detail text", () => {
    const r = parseAppRunReport({ ...body, pages: [{ id: "/x", status: "fail", detail: "<script>" }] })!;
    expect(renderAppReportEmail(r).html).not.toContain("<script>");
    expect(reportOverall(r)).toBe("fail");
  });
});

describe("email helpers", () => {
  it("matches digest cadence with unset meaning weekly", () => {
    expect(wantsDigest(undefined, "weekly")).toBe(true);
    expect(wantsDigest(undefined, "daily")).toBe(false);
    expect(wantsDigest("daily", "daily")).toBe(true);
    expect(wantsDigest("off", "weekly")).toBe(false);
  });

  it("parses recipient lists", () => {
    expect(parseRecipients(" a@x.com, ,b@y.io,nope ")).toEqual(["a@x.com", "b@y.io"]);
    expect(parseRecipients(undefined)).toEqual([]);
  });
});
