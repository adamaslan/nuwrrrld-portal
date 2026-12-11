import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import type { PortfolioHealth } from "@/lib/portfolio";
import { getWatchlist } from "@/lib/watchlist-store";
import { localPortfolioHealth } from "@/lib/portfolio-health-local";
import { latestPortfolioSession } from "@/lib/portfolio-health-policy";

// Only local ticker cards support an auditable grade. The upstream response
// lacks the dates, final-bar status and coverage needed for this contract.
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_SIZE = 500;
const cache = new Map<string, { health: PortfolioHealth; expiresAt: number }>();

function respond(health: PortfolioHealth) {
  return NextResponse.json(health, { headers: { "X-Portfolio-Health-Source": "local" } });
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

  // Empty watchlist: never let gcp3's hardcoded DEFAULT_PORTFOLIO fallback be
  // presented as this user's score. 204 is an unambiguous "nothing to score"
  // signal distinct from every error path below.
  if (tickers.length === 0) return new NextResponse(null, { status: 204 });

  const now = new Date();
  const cacheKey = `${userId}:${latestPortfolioSession(now)}:${[...tickers].sort().join(",")}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return respond(cached.health);

  try {
    const health = await localPortfolioHealth(tickers, { now, strict: true });
    if (!health) return NextResponse.json({ error: "signal_cards_unavailable" }, { status: 503 });
    // Do not cache a withheld grade while the freshly settled cards arrive.
    if (health.gradeStatus === "graded") {
      if (cache.size >= MAX_CACHE_SIZE) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(cacheKey, { health, expiresAt: Date.now() + CACHE_TTL_MS });
    }
    return respond(health);
  } catch {
    return NextResponse.json({ error: "signal_cards_unavailable" }, { status: 503 });
  }
}
