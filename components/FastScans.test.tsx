import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { FastScans } from "./FastScans";
import type { ScanResult } from "@/lib/shared/fast-scans";

const none = (id: ScanResult["id"]): ScanResult => ({
  id, outcome: "none", state: null, eventDate: null, knownDate: null, level: null, sessionsLeft: null, lean: null, reason: null,
});
const found = (over: Partial<ScanResult>): ScanResult => ({
  id: "S26-013", outcome: "found", state: "reclaimed", eventDate: "2026-12-22", knownDate: null,
  level: 41.5, sessionsLeft: null, lean: "bullish", reason: null, ...over,
});

describe("FastScans panel", () => {
  it("shows the plain-word label, level and the fit with the card", () => {
    render(<FastScans results={[found({})]} asOf="2026-12-30" lastSession="2026-12-30" direction="bullish" />);
    expect(screen.getByText("Broke support, then closed back above it")).toBeTruthy();
    expect(screen.getByText(/level 41\.50/)).toBeTruthy();
    expect(screen.getByText("Fits this card's direction")).toBeTruthy();
  });

  it("says so when nothing was found, and keeps the not-advice line", () => {
    render(<FastScans results={[none("S26-013"), none("S26-020")]} asOf="2026-12-30" lastSession="2026-12-30" direction="neutral" />);
    expect(screen.getByText("No scan found a recent event for this ticker.")).toBeTruthy();
    expect(screen.getByText(/not buy or sell signals/)).toBeTruthy();
  });

  it("marks stale data and counts scans that could not run", () => {
    const failed: ScanResult = { ...none("S26-014"), outcome: "could_not_run", reason: "insufficient history: 40 bars" };
    render(<FastScans results={[failed]} asOf="2026-12-29" lastSession="2026-12-30" direction="bullish" />);
    expect(screen.getByText(/stale: older than the last completed session/)).toBeTruthy();
    expect(screen.getByText("1 scan could not run for this ticker.")).toBeTruthy();
  });

  it("shows the sessions left for a pending event", () => {
    const pending = found({ id: "S26-018", state: "pending", lean: null, sessionsLeft: 2, eventDate: "2026-12-26" });
    render(<FastScans results={[pending]} asOf="2026-12-30" lastSession="2026-12-30" direction="bearish" />);
    expect(screen.getByText(/2 sessions left/)).toBeTruthy();
    expect(screen.queryByText(/Fits this card|Conflicts with this card/)).toBeNull();
  });
});
