import { describe, expect, it } from "vitest";
import { hasScanResult, scanBadge, scansForTicker, type SignalExtras } from "@/lib/shared/signals-page-extras";
import type { ScanResult } from "@/lib/shared/fast-scans";

const found: ScanResult = {
  id: "S26-021", outcome: "found", state: "confirmed", eventDate: "2026-12-29", knownDate: "2026-12-30",
  level: null, sessionsLeft: null, lean: "bullish", reason: null,
};
const none: ScanResult = { ...found, id: "S26-013", outcome: "none", state: null, eventDate: null, lean: null };

const extras: SignalExtras = {
  scans: {
    asOf: "2026-12-30", version: "v", fingerprint: "00000000",
    coverage: { tickers: 2, ran: 2, errored: 0, ok: true, errorShare: 0 },
    tickers: {
      NVDA: { asOf: "2026-12-30", results: [found, none] },
      QUIET: { asOf: "2026-12-30", results: [none] },
    },
  },
};

describe("extras helpers", () => {
  it("returns nothing when the flag is off (no extras)", () => {
    expect(scansForTicker(null, "NVDA")).toBeNull();
    expect(scanBadge({ scans: null }, "NVDA")).toBe(0);
    expect(hasScanResult(null, "NVDA")).toBe(false);
  });

  it("badge counts scan groups, and a quiet ticker gets none", () => {
    expect(scanBadge(extras, "NVDA")).toBe(1);
    expect(scanBadge(extras, "QUIET")).toBe(0);
  });

  it("the has-scan filter is true only for tickers with a found result", () => {
    expect(hasScanResult(extras, "NVDA")).toBe(true);
    expect(hasScanResult(extras, "QUIET")).toBe(false);
    expect(hasScanResult(extras, "MISSING")).toBe(false);
  });

  it("a ticker with no bar date is treated as having no scans", () => {
    const noDate: SignalExtras = { scans: { ...extras.scans!, tickers: { X: { asOf: null, results: [found] } } } };
    expect(scansForTicker(noDate, "X")).toBeNull();
  });
});
