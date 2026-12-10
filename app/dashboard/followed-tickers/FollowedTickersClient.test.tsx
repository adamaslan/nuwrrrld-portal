import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { buildFollowedTickersView } from "@/lib/shared/followed-tickers-view";
import { FollowedTickersClient } from "./FollowedTickersClient";

afterEach(cleanup);

it("shows a lagging cohort as a dated record rather than current calls", () => {
  const view = buildFollowedTickersView({
    picks: [{ id: "p", ticker: "AAPL", direction: "bull", cohortMonth: "2026-11-01", entryPrice: 100, confidence: null, droppedAt: null }],
    observationsByPick: { p: [{ pickId: "p", observedOn: "2026-11-25", closePrice: 103, signalDir: null, backtestRate: null, councilJson: null }] },
    scores: [],
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T22:00:00Z"));
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
  try {
    render(<FollowedTickersClient initial={view} />);
    expect(screen.getByText(/No December 2026 cohort is published/)).toBeInTheDocument();
    expect(screen.getByText(/showing the November 2026 track record/)).toBeInTheDocument();
    expect(screen.getByText(/1 of 1 picks have a recorded close/)).toBeInTheDocument();
    expect(screen.getByText(/Latest recorded close: 2026-11-25/)).toBeInTheDocument();
    expect(screen.getByText(/stale · 15 days old/)).toBeInTheDocument();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
