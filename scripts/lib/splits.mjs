/**
 * Split detection for engine-bars. Stored bars are split-adjusted as of the day
 * they were fetched, and the incremental run refetches only a week, so a split
 * leaves older rows on the old price basis. Those tickers need a full refetch.
 */

/** How far back to look for splits. Longer than the incremental overlap, so a few failed nights are retried. */
export const SPLIT_LOOKBACK_DAYS = 10;
/** Long enough to reach every stored bar, so no row is left on the old basis. */
export const SPLIT_REFETCH_DAYS = 2000;

const SYMBOLS_PER_REQUEST = 100;

/**
 * Tickers among `symbols` with a split whose ex-date is between `start` and `end`.
 * `getJson(url)` performs the authenticated request and returns the parsed body.
 */
export async function splitTickers(symbols, { start, end, getJson }) {
  const found = new Set();
  const wanted = new Set(symbols);
  for (let i = 0; i < symbols.length; i += SYMBOLS_PER_REQUEST) {
    let pageToken = null;
    do {
      const url = new URL("https://data.alpaca.markets/v1/corporate-actions");
      url.searchParams.set("symbols", symbols.slice(i, i + SYMBOLS_PER_REQUEST).join(","));
      url.searchParams.set("types", "forward_split,reverse_split");
      url.searchParams.set("start", start);
      url.searchParams.set("end", end);
      url.searchParams.set("limit", "1000");
      if (pageToken) url.searchParams.set("page_token", pageToken);
      const data = await getJson(url);
      const actions = data.corporate_actions ?? {};
      for (const a of [...(actions.forward_splits ?? []), ...(actions.reverse_splits ?? [])]) {
        if (wanted.has(a.symbol)) found.add(a.symbol);
      }
      pageToken = data.next_page_token || null;
    } while (pageToken);
  }
  return [...found].sort();
}
