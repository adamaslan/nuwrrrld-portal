/**
 * GET /api/pipeline/app-verify
 *
 * Data-freshness verification for the 5th pipeline (Modal app `nwf5`,
 * deploy/app-verify/modal_app.py). Read-only: one pass over Neon, evaluated by
 * the pure thresholds in lib/app-verify.ts. The Modal job calls this before and
 * after it hydrates, so the report can show what the run actually fixed.
 *
 * Always 200 when authorized — a red check is data, not a server error. The
 * caller decides whether the run failed from `overall`.
 *
 * Auth: Bearer CRON_SECRET.
 */
import { NextRequest, NextResponse } from "next/server";
import { bearerTokenMatches } from "@/lib/http-auth";
import { evaluateSnapshot, overallStatus } from "@/lib/app-verify";
import { readAppSnapshot } from "@/lib/app-verify-db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("[app-verify] CONFIG_ERROR: CRON_SECRET is not set.");
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }
  if (!bearerTokenMatches(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const snapshot = await readAppSnapshot();
  const checks = evaluateSnapshot(snapshot);
  return NextResponse.json({
    ok: true,
    overall: overallStatus(checks),
    checks,
    snapshot,
    ts: new Date().toISOString(),
  });
}
