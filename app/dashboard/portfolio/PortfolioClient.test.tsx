import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PortfolioClient } from "./PortfolioClient";
import { buildLocalHealth, type HealthCardInput } from "@/lib/portfolio-health-policy";
import type { WatchlistItem } from "@/lib/portfolio";

function makeWatchlist(tickers: string[]): WatchlistItem[] {
  return tickers.map((ticker) => ({ ticker, addedAt: "2026-09-21T00:00:00.000Z" }));
}

const gainer = { name: "Cybersecurity", changePct: 4.55, returns: {}, aiScore: null, aiAction: null };

function mockSuggestions(payload: unknown, ok = true) {
  global.fetch = vi.fn().mockResolvedValue({
    ok,
    json: () => Promise.resolve(payload),
  } as unknown as Response);
}

/** Mount fetch still serves suggestions; the health-ai POST answers with the
 *  given failure so runHealthCheck's error mapping can be asserted. */
function mockHealthFailure(status: number, body: unknown) {
  global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return Promise.resolve({
        ok: false,
        status,
        json: () => Promise.resolve(body),
      } as unknown as Response);
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve([]) } as unknown as Response);
  });
}

async function runHealthCheckAndGetError(status: number, body: unknown): Promise<void> {
  mockHealthFailure(status, body);
  render(<PortfolioClient initialWatchlist={makeWatchlist(["MU"])} gainers={[]} losers={[]} />);
  fireEvent.click(screen.getByRole("button", { name: /run ai health check/i }));
  await waitFor(() => expect(document.querySelector(".port-health-error")).not.toBeNull());
}

describe("PortfolioClient", () => {
  beforeEach(() => {
    mockSuggestions([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows a non-blaming empty state when the watchlist has tickers", async () => {
    render(
      <PortfolioClient initialWatchlist={makeWatchlist(["MU", "NUE", "SPY"])} gainers={[]} losers={[]} />,
    );
    await waitFor(() =>
      expect(screen.getByText("No eligible BUY or SELL signals available for this watchlist.")).toBeInTheDocument(),
    );
    expect(screen.queryByText(/check back after adding tickers/i)).not.toBeInTheDocument();
  });

  it("keeps the add-tickers copy when the watchlist is actually empty", async () => {
    render(<PortfolioClient initialWatchlist={[]} gainers={[]} losers={[]} />);
    await waitFor(() =>
      expect(screen.getByText("Add tickers to your watchlist to get suggestions.")).toBeInTheDocument(),
    );
  });

  it("renders the sector-rotation freshness line when the upstream provides it", () => {
    render(
      <PortfolioClient
        initialWatchlist={[]}
        gainers={[gainer]}
        losers={[]}
        sectorQuotesAsOf="2026-12-08T16:00:00-05:00"
      />,
    );
    expect(screen.getByText(/Quotes as of 2026-12-08T16:00:00-05:00/)).toBeInTheDocument();
  });

  it("flags partial sector data on the freshness line", () => {
    render(
      <PortfolioClient
        initialWatchlist={[]}
        gainers={[gainer]}
        losers={[]}
        sectorQuotesAsOf="2026-12-08T16:00:00-05:00"
        sectorPartial
      />,
    );
    expect(screen.getByText(/some industries unavailable/)).toBeInTheDocument();
  });

  it("omits the freshness line when the upstream gave no timestamp", () => {
    render(<PortfolioClient initialWatchlist={[]} gainers={[gainer]} losers={[]} />);
    expect(screen.getByText("Sector Rotation · Today")).toBeInTheDocument();
    expect(screen.queryByText(/Quotes as of/)).not.toBeInTheDocument();
  });

  it("labels watchlist dates as when the ticker was added", () => {
    render(<PortfolioClient initialWatchlist={makeWatchlist(["MU"])} gainers={[]} losers={[]} />);
    expect(screen.getByText(/^added 9\/(20|21)\/2026$/)).toBeInTheDocument();
  });

  it("names the daily budget as the cause when the health check hits it", async () => {
    await runHealthCheckAndGetError(429, { error: "daily_limit_reached" });
    expect(screen.getByText(/Today's AI usage limit is reached/)).toBeInTheDocument();
  });

  it("names provider rate-limiting as the cause on a reasoned 503", async () => {
    await runHealthCheckAndGetError(503, { error: "AI unavailable", reason: "provider_rate_limited", lastStatus: 429 });
    expect(screen.getByText(/rate-limiting requests right now/)).toBeInTheDocument();
  });

  it("says no model answered on an unreasoned 503, not a bare 'unavailable'", async () => {
    await runHealthCheckAndGetError(503, { error: "AI unavailable" });
    expect(screen.getByText(/No AI model answered — try again shortly\./)).toBeInTheDocument();
  });
});


it("labels an upstream item and withholds an unsupported recommendation", async () => {
  mockSuggestions([{ id: "a", title: "A is strengthening", rationale: "BUY now", ticker: "A", priority: "high", provenance: "upstream" }]);
  render(<PortfolioClient initialWatchlist={makeWatchlist(["A"])} gainers={[]} losers={[]} />);
  expect(await screen.findByText(/Unverified upstream item/)).toBeInTheDocument();
  expect(screen.getByText(/No verified bar date or drivers/)).toBeInTheDocument();
  expect(screen.queryByText(/BUY now/)).not.toBeInTheDocument();
});


it("separates observed actions and card coverage from the withheld grade", async () => {
  const tickers = ["A", "B", "C"];
  const cards: HealthCardInput[] = [
    { ticker: "A", universe: "stock", action: "BUY", score: 70, dataQuality: 1, barDate: "2026-12-14", isFinal: false },
    { ticker: "B", universe: "stock", action: "SELL", score: -70, dataQuality: 1, barDate: "2026-12-14", isFinal: false },
  ];
  const health = buildLocalHealth(tickers, cards, new Date("2026-12-14T18:00:00Z"));
  global.fetch = vi.fn(async (url) => url === "/api/portfolio/health"
    ? Response.json(health, { headers: { "X-Portfolio-Health-Source": "local" } }) : Response.json([]));
  render(<PortfolioClient initialWatchlist={makeWatchlist(tickers)} gainers={[]} losers={[]} />);
  fireEvent.click(screen.getByRole("button", { name: /run health score/i }));
  expect(await screen.findByText("Insufficient evidence to grade", { exact: true })).toBeInTheDocument();
  expect(screen.getByText("Names with cards")).toBeInTheDocument();
  expect(screen.getByText("2 of 3 names", { exact: true })).toBeInTheDocument();
  expect(screen.getByText("1 BUY · 0 HOLD · 1 SELL across all cards, including partials", { exact: true })).toBeInTheDocument();
  expect(screen.queryByText(/\d+\/100/)).not.toBeInTheDocument();
});
