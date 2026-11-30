/**
 * POST /api/retention/digest-email
 * Sends the weekly signal digest email for a single user.
 * Called by a cron job (every Monday 08:00 UTC) with CRON_SECRET bearer.
 * Body: { userId: string }
 */
import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import { bearerTokenMatches } from "@/lib/http-auth";
import { fetchTopSignalsHtml, renderDigestEmail } from "@/lib/email/digest";
import { sendEmail } from "@/lib/email/resend";

const MCP_URL = process.env.MCP_BACKEND_URL;

export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!bearerTokenMatches(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) return NextResponse.json({ error: "RESEND_API_KEY not set" }, { status: 503 });
  if (!MCP_URL) return NextResponse.json({ error: "MCP_BACKEND_URL not set" }, { status: 503 });

  const body = await req.json().catch(() => ({})) as { userId?: string };
  const userId = typeof body.userId === "string" ? body.userId : "";
  if (!userId) return NextResponse.json({ error: "userId required" }, { status: 400 });

  const clerk = await clerkClient();
  let user;
  try {
    user = await clerk.users.getUser(userId);
  } catch {
    return NextResponse.json({ error: "user not found" }, { status: 404 });
  }

  // Only send to verified email addresses to avoid bounces.
  const verifiedEmail = user.emailAddresses.find(e => e.verification?.status === "verified")?.emailAddress;
  if (!verifiedEmail) return NextResponse.json({ error: "no verified email" }, { status: 400 });

  const prefs = user.privateMetadata?.retentionPrefs as { emailDigest?: string } | undefined;
  if (prefs?.emailDigest === "off") return NextResponse.json({ skipped: true });

  const signalHtml = await fetchTopSignalsHtml(MCP_URL);
  const { subject, html } = renderDigestEmail(user.firstName, signalHtml, "weekly");
  const result = await sendEmail({ to: [verifiedEmail], subject, html });
  if (!result.sent) return NextResponse.json({ error: "email failed" }, { status: 502 });

  return NextResponse.json({ sent: true, to: verifiedEmail });
}
