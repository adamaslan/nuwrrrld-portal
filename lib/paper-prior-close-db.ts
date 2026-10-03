/**
 * paper-prior-close-db — reference prices for paper trading, read from the
 * last completed daily close strictly before the trade date.
 *
 * Trading on yesterday's close (rather than an intraday print) means a
 * decision made at 09:00 ET uses only information that existed before the
 * session opened, the same no-lookahead convention the backtest uses. Bars
 * come from `daily_bars` (pushed by the daily-bars pipeline), so the engine
 * no longer depends on the intraday `live_prices` lane for fills.
 *
 * Unlike the live-price reads, failures rethrow: the caller (paper-engine.ts)
 * must tell "no closes exist yet" apart from "the query is broken" (the F12
 * convention in paper-db.ts).
 */
import sql from "@/lib/db";

export interface PriorClose {
  price: number;
  /** The session date of the close, YYYY-MM-DD. */
  barDate: string;
}

/**
 * Latest split-adjusted daily close per ticker with bar_date < tradeDate.
 * Prefers the consolidated `sip` feed when both feeds have a row for a bar.
 * A ticker with no such bar is absent from the map — callers treat that as
 * "no reference price this run", never as zero.
 */
export async function getPriorCloses(tickers: string[], tradeDate: string): Promise<Map<string, PriorClose>> {
  if (tickers.length === 0) return new Map();
  const rows = await sql`
    SELECT DISTINCT ON (ticker) ticker, close, bar_date
    FROM daily_bars
    WHERE ticker = ANY(${tickers}::text[])
      AND bar_date < ${tradeDate}::date
      AND adjustment = 'split'
    ORDER BY ticker, bar_date DESC, CASE WHEN feed = 'sip' THEN 0 ELSE 1 END
  `;
  return new Map(
    rows.map((r) => [
      r.ticker as string,
      {
        price: Number(r.close),
        barDate: new Date(r.bar_date as string).toISOString().slice(0, 10),
      },
    ]),
  );
}
