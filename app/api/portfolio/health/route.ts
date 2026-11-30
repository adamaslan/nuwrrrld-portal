import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import type { PortfolioHealth } from "@/lib/portfolio";
import { getWatchlist } from "@/lib/watchlist-store";
import { localPortfolioHealth } from "@/lib/portfolio-health-local";

// Portfolio health is computed from portal-owned ticker_cards. The gcp3
// portfolio endpoint has never been deployed, so the local policy is the
// supported path rather than an upstream fallback.
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_SIZE = 500;

type HealthSource = "local";

// Bounded cache: evict all expired entries when at capacity. Keyed by
// user+ticker-set (not just userId) — a changed watchlist must not serve a
// stale score computed for the previous set of tickers.
const cache = new Map<string, { health: PortfolioHealth; source: HealthSource; expiresAt: number }>();

function pruneCache() {
  if (cache.size < MAX_CACHE_SIZE) return;
  const now = Date.now();
  for (const [key, val] of cache) {
    if (val.expiresAt < now) cache.delete(key);
  }
}

function respond(health: PortfolioHealth, source: HealthSource) {
  // The client renders a provenance note from this. Keep the response header
  // stable while the local card path becomes the single supported source.
  return NextResponse.json(health, { headers: { "X-Portfolio-Health-Source": source } });
}

export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  let watchlist;
  try {
    watchlist = await getWatchlist(userId);
  } catch {
    // A Neon read failure is not the same fact as "this user has no
    // watchlist" — collapsing it to [] previously produced a 204 ("nothing to
    // score") for a retriable service failure, indistinguishable from a user
    // who genuinely has no tickers.
    return NextResponse.json({ error: "watchlist_unavailable" }, { status: 503 });
  }
  const tickers = watchlist.map((w) => w.ticker);

  // Empty watchlist: return an unambiguous "nothing to score" signal,
  // distinct from every error path below.
  if (tickers.length === 0) return new NextResponse(null, { status: 204 });

  const cacheKey = `${userId}:${[...tickers].sort().join(",")}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return respond(cached.health, cached.source);

  const health = await localPortfolioHealth(tickers);
  const source: HealthSource = "local";

  // The honest no-score state: no watchlist ticker has a computed signal.
  if (!health) {
    return NextResponse.json(
      { error: "no signals computed for this watchlist yet" },
      { status: 503, headers: { "X-Portfolio-Health-Source": "local" } },
    );
  }

  pruneCache();
  cache.set(cacheKey, { health, source, expiresAt: Date.now() + CACHE_TTL_MS });
  return respond(health, source);
}
