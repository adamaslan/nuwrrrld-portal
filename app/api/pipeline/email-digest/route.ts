/**
 * POST /api/pipeline/email-digest
 *
 * User-facing email fan-out for the 5th pipeline (Modal app `nwf5`). Sends the
 * signal digest to every Clerk user whose `retentionPrefs.emailDigest` matches
 * the requested cadence — "daily" on every run, "weekly" on Mondays (the Modal
 * job decides which). Unset preference counts as weekly, matching the
 * single-user route.
 *
 * Off by default: real sends happen only when USER_EMAILS_ENABLED=true in the
 * Vercel env AND the body doesn't ask for a dry run. Otherwise the route
 * reports who *would* have been emailed (counts only — no addresses in the
 * response) so the pipeline can be exercised end-to-end before switching on.
 *
 * Body: { frequency: "daily" | "weekly", dry_run?: boolean }
 * Auth: Bearer CRON_SECRET.
 */
import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import { bearerTokenMatches } from "@/lib/http-auth";
import type { RetentionPreferences } from "@/lib/retention";
import { fetchTopSignalsHtml, renderDigestEmail, wantsDigest } from "@/lib/email/digest";
import { RESEND_BATCH_MAX, sendEmailBatch, type EmailMessage } from "@/lib/email/resend";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CLERK_PAGE_SIZE = 500;
/** Founding-user scale ceiling; past this the fan-out needs a queue, not a loop. */
const MAX_USERS_SCANNED = 2_000;
/** Spacing between batch calls, under Resend's default 2 req/s limit. */
const BATCH_SPACING_MS = 600;

export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("[email-digest] CONFIG_ERROR: CRON_SECRET is not set.");
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }
  if (!bearerTokenMatches(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as { frequency?: unknown; dry_run?: unknown };
  const frequency = body.frequency === "daily" || body.frequency === "weekly" ? body.frequency : null;
  if (!frequency) return NextResponse.json({ error: "frequency must be daily|weekly" }, { status: 400 });

  const enabled = process.env.USER_EMAILS_ENABLED === "true";
  const dryRun = body.dry_run === true || !enabled;

  const clerk = await clerkClient();
  const recipients: { email: string; firstName: string | null }[] = [];
  let scanned = 0;
  for (let offset = 0; offset < MAX_USERS_SCANNED; offset += CLERK_PAGE_SIZE) {
    const { data: users } = await clerk.users.getUserList({ limit: CLERK_PAGE_SIZE, offset });
    scanned += users.length;
    for (const user of users) {
      const prefs = (user.privateMetadata?.retentionPrefs ?? {}) as Partial<RetentionPreferences>;
      if (!wantsDigest(prefs.emailDigest, frequency)) continue;
      const email = user.emailAddresses.find((e) => e.verification?.status === "verified")?.emailAddress;
      if (email) recipients.push({ email, firstName: user.firstName });
    }
    if (users.length < CLERK_PAGE_SIZE) break;
  }

  if (dryRun || recipients.length === 0) {
    return NextResponse.json({
      ok: true,
      frequency,
      dryRun,
      reason: !enabled ? "USER_EMAILS_ENABLED is not true" : undefined,
      scanned,
      eligible: recipients.length,
      sent: 0,
    });
  }

  const signalHtml = await fetchTopSignalsHtml(process.env.MCP_BACKEND_URL);
  const messages: EmailMessage[] = recipients.map((r) => ({
    to: [r.email],
    ...renderDigestEmail(r.firstName, signalHtml, frequency),
  }));

  let sent = 0;
  const failures: string[] = [];
  for (let i = 0; i < messages.length; i += RESEND_BATCH_MAX) {
    if (i > 0) await new Promise((r) => setTimeout(r, BATCH_SPACING_MS));
    const batch = messages.slice(i, i + RESEND_BATCH_MAX);
    const result = await sendEmailBatch(batch);
    if (result.sent) sent += batch.length;
    else failures.push(result.reason);
  }

  return NextResponse.json({
    ok: failures.length === 0,
    frequency,
    dryRun: false,
    scanned,
    eligible: recipients.length,
    sent,
    failures,
  });
}
