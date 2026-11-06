import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { flagLive } from "@/lib/flags";
import { loadHistoricalReplay } from "@/lib/historical-replay-store";

/**
 * GET /api/research/historical-replay
 * Read-only view of the reconstructed (point-in-time replay) research artifact.
 * Always labelled research: it is not the live track record, not a prior, and
 * not wired to the old /api/backtest 2y proxy, the AI cache, or any DB.
 * 204 while the surface is dark-launched off; otherwise
 * { status: "not_computed" | "invalid_run" | "partial" | "complete", view }.
 */
export async function GET() {
  if (!flagLive("historical_replay_research")) return new NextResponse(null, { status: 204 });

  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const result = await loadHistoricalReplay();
  return NextResponse.json(result, { headers: { "cache-control": "private, no-store" } });
}
