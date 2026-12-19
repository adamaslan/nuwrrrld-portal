import { describe, expect, it } from "vitest";
import { publicationGate } from "@/lib/shared/publication-gate";

const NOW = new Date("2026-11-30T12:00:00Z");
const attributed = [
  { barDate: "2026-11-30", sourceRunId: "run-a" },
  { barDate: "2026-11-30", sourceRunId: "run-a" },
];

describe("publicationGate", () => {
  it("allows synthesis for fresh, complete, fully attributed rows", () => {
    expect(
      publicationGate({ rows: attributed, latestBarDate: "2026-11-30", runPartial: false, now: NOW }),
    ).toEqual({ allowed: true, reason: "ok" });
  });

  it("blocks when there are no rows", () => {
    expect(publicationGate({ rows: [], latestBarDate: null, runPartial: false, now: NOW })).toEqual({
      allowed: false,
      reason: "missing",
    });
  });

  it("blocks stale data past the allowed age", () => {
    expect(
      publicationGate({ rows: attributed, latestBarDate: "2026-11-20", runPartial: false, now: NOW }),
    ).toEqual({ allowed: false, reason: "stale" });
  });

  it("blocks a recent run that covered only part of the universe", () => {
    expect(
      publicationGate({ rows: attributed, latestBarDate: "2026-11-30", runPartial: true, now: NOW }),
    ).toEqual({ allowed: false, reason: "partial" });
  });

  it("reports stale before partial when both hold", () => {
    expect(
      publicationGate({ rows: attributed, latestBarDate: "2026-11-20", runPartial: true, now: NOW }),
    ).toEqual({ allowed: false, reason: "stale" });
  });

  it("blocks when any row has no producer run id", () => {
    const rows = [...attributed, { barDate: "2026-11-30", sourceRunId: null }];
    expect(publicationGate({ rows, latestBarDate: "2026-11-30", runPartial: false, now: NOW })).toEqual({
      allowed: false,
      reason: "unattributed",
    });
  });

  it("treats a row that omits the run id as unattributed", () => {
    const rows = [{ barDate: "2026-11-30" }];
    expect(publicationGate({ rows, latestBarDate: "2026-11-30", runPartial: false, now: NOW })).toEqual({
      allowed: false,
      reason: "unattributed",
    });
  });

  it("honours a caller-supplied maximum age", () => {
    expect(
      publicationGate({
        rows: attributed,
        latestBarDate: "2026-11-27",
        runPartial: false,
        now: NOW,
        maxAgeDays: 1,
      }),
    ).toEqual({ allowed: false, reason: "stale" });
  });

  it("blocks when one row is fresh but another row is older than the allowed age", () => {
    const rows = [
      { barDate: "2026-11-30", sourceRunId: "run-a" },
      { barDate: "2026-11-20", sourceRunId: "run-a" },
    ];
    expect(publicationGate({ rows, latestBarDate: "2026-11-30", runPartial: false, now: NOW })).toEqual({
      allowed: false,
      reason: "stale",
    });
  });

  it("allows a row exactly at the maximum age", () => {
    const rows = [
      { barDate: "2026-11-30", sourceRunId: "run-a" },
      { barDate: "2026-11-27", sourceRunId: "run-a" },
    ];
    expect(publicationGate({ rows, latestBarDate: "2026-11-30", runPartial: false, now: NOW })).toEqual({
      allowed: true,
      reason: "ok",
    });
  });

  it("blocks a row whose barDate is malformed", () => {
    const rows = [{ barDate: "not-a-date", sourceRunId: "run-a" }];
    expect(publicationGate({ rows, latestBarDate: "2026-11-30", runPartial: false, now: NOW })).toEqual({
      allowed: false,
      reason: "stale",
    });
  });
});

describe("publication gate future and inconsistent inputs", () => {
  it("never treats a future session as fresh, even with full attribution", () => {
    expect(publicationGate({ rows: [{ barDate: "2026-12-01", sourceRunId: "run-future" }], latestBarDate: "2026-12-01", runPartial: false, now: NOW })).toEqual({ allowed: false, reason: "stale" });
    expect(publicationGate({ rows: [...attributed, { barDate: "2026-12-01", sourceRunId: "run-future" }], latestBarDate: "2026-11-30", runPartial: false, now: NOW })).toEqual({ allowed: false, reason: "stale" });
  });
  it("never passes an empty candidate list even if the aggregate says fresh", () => {
    expect(publicationGate({ rows: [], latestBarDate: "2026-11-30", runPartial: false, now: NOW })).toEqual({ allowed: false, reason: "missing" });
  });
});
