import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { type OptimizerSuggestion } from "@/lib/portfolio";
import { getWatchlist } from "@/lib/watchlist-store";
import { localPortfolioSuggestions } from "@/lib/portfolio-health-local";

// Suggestions are derived from portal-owned ticker_cards for this user's
// watchlist. gcp3 has no per-user portfolio suggestions endpoint.
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_SIZE = 500;
const cache = new Map<string, { suggestions: OptimizerSuggestion[]; expiresAt: number }>();

function pruneCache() {
  if (cache.size < MAX_CACHE_SIZE) return;
  const now = Date.now();
  for (const [key, val] of cache) {
    if (val.expiresAt < now) cache.delete(key);
  }
  // Expired-only cleanup doesn't bound the Map when every entry is still
  // fresh (a 15-minute TTL limits age, not count) — evict the oldest fresh
  // entry too so a new insert can never push the cache past MAX_CACHE_SIZE.
  if (cache.size >= MAX_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
}

export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  // Read the watchlist before the cache lookup and key on it, the same way
  // the health route beside it does. Keying on `userId` alone served stale
  // suggestions computed for a *previous* watchlist for up to the full
  // 15-minute TTL after any add/remove.
  //
  // A Neon read failure here is not "this user has no watchlist" — collapsing
  // it to [] previously produced a false empty-suggestions result that then
  // got cached for 15 minutes, masking a retriable dependency failure as
  // "nothing to suggest."
  let watchlist;
  try {
    watchlist = await getWatchlist(userId);
  } catch {
    return NextResponse.json({ error: "watchlist_unavailable" }, { status: 503 });
  }
  const tickers = watchlist.map((w) => w.ticker);
  const cacheKey = `${userId}:${[...tickers].sort().join(",")}`;

  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return NextResponse.json(cached.suggestions);

  const suggestions = await localPortfolioSuggestions(tickers);

  pruneCache();
  cache.set(cacheKey, { suggestions, expiresAt: Date.now() + CACHE_TTL_MS });
  return NextResponse.json(suggestions);
}
