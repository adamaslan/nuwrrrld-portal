import { ALPACA_FEED } from "@/lib/shared/hydration-constants";

const ALPACA_DATA_BASE = "https://data.alpaca.markets";
const REQUEST_TIMEOUT_MS = 8_000;
const CACHE_SECONDS = 15 * 60;
const MAX_MARKET_DATA_AGE_MS = 5 * 24 * 60 * 60 * 1_000;
const INDEX_SYMBOLS = ["SPY", "QQQ", "DIA", "IWM"] as const;

const INDEX_NAMES: Record<(typeof INDEX_SYMBOLS)[number], string> = {
  SPY: "S&P 500",
  QQQ: "Nasdaq 100",
  DIA: "Dow Jones",
  IWM: "Russell 2000",
};

export interface MarketIndexEntry {
  symbol: string;
  price: number;
  change_pct: number;
}

export interface MarketOverview {
  brief: {
    summary: string;
    market_tone: string;
    indices: Record<string, MarketIndexEntry>;
    source?: "alpaca";
    feed?: string;
    as_of?: string;
    stale?: boolean;
  };
}

interface AlpacaBar {
  c?: number;
  t?: string;
}

interface AlpacaSnapshot {
  dailyBar?: AlpacaBar | null;
  prevDailyBar?: AlpacaBar | null;
}

interface AlpacaSnapshotsResponse {
  snapshots?: Record<string, AlpacaSnapshot | null>;
}

function validClose(bar: AlpacaBar | null | undefined): number | null {
  return typeof bar?.c === "number" && Number.isFinite(bar.c) && bar.c > 0
    ? bar.c
    : null;
}

function marketTone(changes: number[]): MarketOverview["brief"]["market_tone"] {
  const positive = changes.filter((change) => change > 0).length;
  const negative = changes.filter((change) => change < 0).length;
  const average = changes.reduce((sum, change) => sum + change, 0) / changes.length;
  if (positive >= 3 && average >= 0.15) return "risk-on";
  if (negative >= 3 && average <= -0.15) return "risk-off";
  return "mixed";
}

function buildSummary(indices: Record<string, MarketIndexEntry>, tone: string): string {
  const moves = Object.values(indices).map((index) =>
    `${index.symbol} ${index.change_pct >= 0 ? "+" : ""}${index.change_pct.toFixed(2)}%`,
  );
  return `Market tone is ${tone}. ${moves.join(", ")}.`;
}

/** Read the four dashboard index proxies from Alpaca's batched snapshots API. */
export async function fetchAlpacaMarketOverview(): Promise<MarketOverview | null> {
  const keyId = process.env.ALPACA_API_KEY;
  const secret = process.env.ALPACA_API_SECRET;
  if (!keyId || !secret) {
    console.warn("[market-overview] Alpaca credentials are not configured");
    return null;
  }

  const url = new URL(`${ALPACA_DATA_BASE}/v2/stocks/snapshots`);
  url.searchParams.set("symbols", INDEX_SYMBOLS.join(","));
  url.searchParams.set("feed", ALPACA_FEED);

  try {
    const response = await fetch(url, {
      headers: {
        "APCA-API-KEY-ID": keyId,
        "APCA-API-SECRET-KEY": secret,
      },
      next: { revalidate: CACHE_SECONDS },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn(`[market-overview] Alpaca returned HTTP ${response.status}`);
      return null;
    }

    const payload = (await response.json()) as AlpacaSnapshotsResponse;
    const snapshots = payload.snapshots ?? {};
    const indices: Record<string, MarketIndexEntry> = {};
    const sessionDates: string[] = [];

    for (const symbol of INDEX_SYMBOLS) {
      const snapshot = snapshots[symbol];
      const price = validClose(snapshot?.dailyBar);
      const previousClose = validClose(snapshot?.prevDailyBar);
      if (price === null || previousClose === null || !snapshot?.dailyBar?.t) continue;

      indices[INDEX_NAMES[symbol]] = {
        symbol,
        price,
        change_pct: ((price - previousClose) / previousClose) * 100,
      };
      sessionDates.push(snapshot.dailyBar.t);
    }

    if (sessionDates.length === 0) {
      console.warn("[market-overview] Alpaca returned no usable index snapshots");
      return null;
    }

    const asOf = sessionDates.sort().at(-1)!;
    const ageMs = Date.now() - new Date(asOf).getTime();
    const stale = !Number.isFinite(ageMs) || ageMs > MAX_MARKET_DATA_AGE_MS;
    const tone = marketTone(Object.values(indices).map((index) => index.change_pct));

    return {
      brief: {
        summary: buildSummary(indices, tone),
        market_tone: tone,
        indices,
        source: "alpaca",
        feed: ALPACA_FEED,
        as_of: asOf,
        stale,
      },
    };
  } catch (error) {
    console.warn(
      `[market-overview] Alpaca request failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return null;
  }
}
