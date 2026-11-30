/**
 * POST /api/pipeline/app-report
 *
 * Final step of the 5th pipeline (Modal app `nwf5`): receives the run report,
 * records it in pipeline_run_log (pipeline = "app-verify"), and emails it via
 * Resend to OPS_REPORT_EMAILS (falling back to NULOGDASH_ADMIN_EMAILS).
 *
 * The Resend key lives here, on Vercel, rather than in the Modal container —
 * same reason hydration posts through the portal: the compute host holds a
 * bearer secret, not every vendor credential.
 *
 * A failed send is reported in the response, never a 5xx: the run already
 * happened and its log row is the durable record.
 *
 * Auth: Bearer CRON_SECRET.
 */
import { NextRequest, NextResponse } from "next/server";
import { bearerTokenMatches } from "@/lib/http-auth";
import { parseAppRunReport, renderAppReportEmail, reportOverall } from "@/lib/app-report";
import { logPipelineRun, type RunItemOutcome } from "@/lib/pipeline-run-log-db";
import { parseRecipients, sendEmail } from "@/lib/email/resend";

export const dynamic = "force-dynamic";

const OUTCOME: Record<string, RunItemOutcome> = { ok: "ok", warn: "empty", fail: "fail", skip: "skip" };

export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("[app-report] CONFIG_ERROR: CRON_SECRET is not set.");
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }
  if (!bearerTokenMatches(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const report = parseAppRunReport(await req.json().catch(() => null));
  if (!report) return NextResponse.json({ error: "invalid report" }, { status: 400 });

  const overall = reportOverall(report);
  const items = [...report.after, ...report.hydration, ...report.pages, ...report.health].map((i) => ({
    subject: i.id,
    model: null,
    outcome: OUTCOME[i.status] ?? "fail",
  }));
  const logged = await logPipelineRun({
    pipeline: "app-verify",
    dryRun: report.dryRun,
    session: report.runId,
    itemsTotal: items.length,
    items,
    summary: {
      overall,
      before: report.before,
      after: report.after,
      hydration: report.hydration,
      emails: report.emails,
      startedAt: report.startedAt,
      finishedAt: report.finishedAt,
    },
  });

  const recipients = parseRecipients(process.env.OPS_REPORT_EMAILS || process.env.NULOGDASH_ADMIN_EMAILS);
  const { subject, html } = renderAppReportEmail(report);
  const email = await sendEmail({ to: recipients, subject, html });
  if (!email.sent) console.warn(`[app-report] report email not sent: ${email.reason}`);

  return NextResponse.json({
    ok: true,
    overall,
    logged,
    email: email.sent ? { sent: true, recipients: recipients.length } : email,
  });
}
