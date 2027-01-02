import { describe, expect, it } from "vitest";
import { CHART_SESSIONS, scanTicker, type ScanRunner } from "@/lib/shared/fast-scans-run";
import { SCAN_IDS, type ScanId } from "@/lib/shared/fast-scans";

const failing: Record<ScanId, ScanRunner> = Object.fromEntries(
  SCAN_IDS.map((id) => [id, () => { throw new TypeError("stub"); }]),
) as unknown as Record<ScanId, ScanRunner>;

function bars(n: number, start = "2026-01-01") {
  const out = [];
  const d = new Date(start + "T00:00:00Z");
  for (let i = 0; i < n; i++) {
    const date = new Date(d.getTime() + i * 86400000).toISOString().slice(0, 10);
    out.push({ date, open: 1, high: 1, low: 1, close: 100 + i, volume: 1 });
  }
  return out;
}

describe("closes for the F22 chart", () => {
  it("keeps the last CHART_SESSIONS closes up to the cutoff", () => {
    const b = bars(100);
    const cutoff = b[79].date; // drop the bars after this
    const r = scanTicker({ ticker: "AAA", bars: b }, cutoff, failing);
    expect(r.closes!.values).toHaveLength(CHART_SESSIONS);
    expect(r.closes!.dates[r.closes!.dates.length - 1]).toBe(cutoff);
    expect(r.closes!.values[r.closes!.values.length - 1]).toBe(179);
  });

  it("a ticker with no bars has no closes", () => {
    const r = scanTicker({ ticker: "EMPTY", bars: [] }, "2026-01-01", failing);
    expect(r.closes).toBeUndefined();
  });
});
