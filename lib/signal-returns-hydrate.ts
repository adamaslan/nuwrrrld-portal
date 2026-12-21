/**
 * Fills each signal's trailing returns from Alpaca daily bars (SIP, split-adjusted).
 *
 * The signals backend sends return values without saying which sessions they span
 * or how prices were adjusted, so `adaptReturns` withholds every one of them.
 * Computing here gives each value a real start, end and price basis. A ticker or
 * period Alpaca cannot cover keeps what it had, which stays withheld.
 */
import { fetchAlpacaDailyBars, type DailyBar } from "@/lib/alpaca-daily-bars";
import type { DigestPayload } from "@/lib/digest";
import { adaptReturns, RETURN_PERIODS, type ReturnPeriod, type SignalReturns } from "@/lib/shared/signalReturns";

const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_TTL_MS = 30 * 60 * 1000;
/** Longest a page render waits; a slower fetch still fills the cache for the next one. */
const WAIT_MS = 6_000;
/** 365 days plus room for a weekend or holiday before the start date. */
const LOOKBACK_DAYS = 380;

/** Last session date whose daily bar is final: today only after 16:30 New York. */
export function lastCompletedDate(now = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const closed = Number(parts.hour) * 60 + Number(parts.minute) >= 16 * 60 + 30;
  return closed ? today : new Date(Date.parse(today) - DAY_MS).toISOString().slice(0, 10);
}

/** Returns in percentage points from bars ordered oldest first. */
export function returnsFromBars(bars: DailyBar[]): SignalReturns | null {
  const end = bars.at(-1);
  if (!end) return null;
  const onOrBefore = (days: number) => {
    const target = new Date(Date.parse(end.date) - days * DAY_MS).toISOString().slice(0, 10);
    return bars.findLast((b) => b.date <= target);
  };
  const starts: Record<ReturnPeriod, DailyBar | undefined> = {
    "1d": bars.at(-2), "1m": onOrBefore(30), "1y": onOrBefore(365),
  };
  const values: Record<string, number> = {};
  const meta: Record<string, unknown> = {};
  for (const period of RETURN_PERIODS) {
    const start = starts[period];
    if (!start) continue;
    values[period] = Math.round((end.close / start.close - 1) * 10_000) / 100;
    meta[period] = { start: start.date, end: end.date, price_basis: "split-adjusted-close", verified: true };
  }
  return adaptReturns(values, meta, false);
}

let cache: { key: string; expiresAt: number; bars: Promise<Map<string, DailyBar[]>> } | null = null;

function loadBars(tickers: string[]): Promise<Map<string, DailyBar[]>> {
  const end = lastCompletedDate();
  const key = `${end}:${tickers.join(",")}`;
  if (cache && cache.key === key && cache.expiresAt > Date.now()) return cache.bars;
  const start = new Date(Date.parse(end) - LOOKBACK_DAYS * DAY_MS).toISOString().slice(0, 10);
  const bars = fetchAlpacaDailyBars(tickers, start, end).then((result) => {
    // Never remember a failed fetch.
    if (result.size === 0 && cache?.key === key) cache = null;
    return result;
  });
  cache = { key, expiresAt: Date.now() + CACHE_TTL_MS, bars };
  return bars;
}

export async function hydrateReturns<T extends DigestPayload>(digest: T): Promise<T> {
  const tickers = [...new Set(digest.signals.map((s) => s.ticker))].sort();
  if (!tickers.length) return digest;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bars = await Promise.race([
    loadBars(tickers),
    new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), WAIT_MS); }),
  ]);
  clearTimeout(timer);
  if (!bars?.size) return digest;
  return {
    ...digest,
    signals: digest.signals.map((s) => {
      const computed = returnsFromBars(bars.get(s.ticker) ?? []);
      if (!computed) return s;
      const returns = Object.fromEntries(RETURN_PERIODS.map((p) =>
        [p, computed[p].status === "missing" && s.returns ? s.returns[p] : computed[p]])) as SignalReturns;
      return { ...s, returns };
    }),
  };
}
