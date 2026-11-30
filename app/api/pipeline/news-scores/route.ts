/**
 * GET /api/pipeline/news-scores?session=YYYY-MM-DD — nwf4's per-ticker news
 * scores plus the active confluence weight, for one hydration run.
 *
 * docs/fin-api-and-4th-aws-modal-pipeline.md §8.2 ("Hydration wiring"):
 * `hydrate-local.mjs` calls this once per run (not once per ticker) and
 * computes `news_vote` locally from the returned `news_score`/`volume_z` via
 * `lib/shared/news-vote.mjs`, using whichever weight this route reports.
 *
 * Auth: Bearer PORTAL_PUSH_SECRET — same contract as
 * /api/pipeline/hydrate-universe, since the same script calls both.
 *
 * Fails loudly (503/500), never silently empty, because the caller's own
 * fallback — "if the route fails, hydration proceeds without news, weight
 * treated as 0" (§8.2) — must be a decision hydrate-local.mjs makes after
 * seeing a real error, not something this route hides by returning `{}`.
 */
import { NextRequest, NextResponse } from "next/server";
import { bearerTokenMatches } from "@/lib/http-auth";
import sql from "@/lib/db";

export const maxDuration = 30;

interface NewsScoreRow {
  ticker: string;
  news_score: number | null;
  news_state: "absent" | "neutral" | "bullish" | "bearish";
  volume_z: number | null;
}

function isValidSession(session: string | null): session is string {
  return !!session && /^\d{4}-\d{2}-\d{2}$/.test(session);
}

export async function GET(req: NextRequest) {
  const secret = process.env.PORTAL_PUSH_SECRET;
  if (!secret) {
    console.error("[news-scores] CONFIG_ERROR: PORTAL_PUSH_SECRET is not set.");
    return NextResponse.json({ error: "PORTAL_PUSH_SECRET not configured" }, { status: 503 });
  }
  if (!bearerTokenMatches(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const session = req.nextUrl.searchParams.get("session");
  if (!isValidSession(session)) {
    return NextResponse.json({ error: "session must be YYYY-MM-DD" }, { status: 400 });
  }

  try {
    // One row per ticker for this session, at whichever scorer_version is
    // currently active (the latest-written one — news_ticker_scores has no
    // separate "is_active" flag, so "most recently computed for this session"
    // is the correct read, matching how news_aggregate itself always upserts
    // the single row per (ticker, session_date, scorer_version)).
    const [scoreRows, weightRows] = await Promise.all([
      sql`
        SELECT DISTINCT ON (ticker) ticker, news_score, news_state, volume_z
        FROM news_ticker_scores
        WHERE session_date = ${session}
        ORDER BY ticker, computed_at DESC
      ` as unknown as Promise<NewsScoreRow[]>,
      sql`
        SELECT weight, weight_version
        FROM confluence_news_weights
        WHERE status IN ('active', 'shadow', 'override')
        ORDER BY effective_from DESC
        LIMIT 1
      `,
    ]);

    const scores: Record<string, { news_score: number | null; state: string; volume_z: number | null }> = {};
    for (const row of scoreRows) {
      scores[row.ticker] = {
        news_score: row.news_score,
        state: row.news_state,
        volume_z: row.volume_z,
      };
    }

    const active = weightRows[0] as { weight: number; weight_version: string } | undefined;

    return NextResponse.json({
      session,
      weight: active?.weight ?? 0,
      weight_version: active?.weight_version ?? null,
      scores,
    });
  } catch (err) {
    console.error(`[news-scores] query failed for session=${session}: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ error: "query failed" }, { status: 500 });
  }
}
