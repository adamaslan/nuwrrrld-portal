/**
 * POST /api/retention/digest-email
 * Sends the weekly signal digest email for a single user.
 * Called by a cron job (every Monday 08:00 UTC) with CRON_SECRET bearer.
 * Body: { userId: string }
 */
import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import { bearerTokenMatches } from "@/lib/http-auth";
import { adaptLiveSignals } from "@/lib/digest";
import type { EmailProvider } from "@/lib/notify/email";
import { emailIdempotencyKey } from "@/lib/notify/idempotency";
import { selectEmailProvider } from "@/lib/notify/select";

const SITE_URL = "https://financial.nuwrrrld.com";
const MCP_URL = process.env.MCP_BACKEND_URL;

function isResendIdempotentPayloadConflict(status: number, errorText: string): boolean {
  if (status !== 409) return false;
  try {
    const error = JSON.parse(errorText) as { name?: unknown };
    return error.name === "invalid_idempotent_request";
  } catch {
    return false;
  }
}

function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!bearerTokenMatches(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let provider: EmailProvider;
  try {
    provider = selectEmailProvider(process.env);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "email provider not configured" }, { status: 503 });
  }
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

  let signalHtml = "<p>No signals available this week.</p>";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const sRes = await fetch(`${MCP_URL}/signals`, {
      signal: controller.signal,
      next: { revalidate: 900 },
    });
    if (sRes.ok) {
      const digest = adaptLiveSignals(await sRes.json());
      const top3 = (digest?.signals ?? []).slice(0, 3);
      if (top3.length > 0) {
        signalHtml = `<ul>${top3.map(s =>
          `<li><strong>${escHtml(s.ticker ?? '')}</strong> — ${escHtml(s.title ?? '')} <em>(${escHtml(s.direction ?? '')})</em></li>`
        ).join("")}</ul>`;
      }
    }
  } catch { /* signals unavailable — send without */ } finally {
    clearTimeout(timer);
  }

  const name = escHtml(user.firstName ?? "there");
  const html = `
<p>Hi ${name},</p>
<p>Here are your top signals this week:</p>
${signalHtml}
<p><a href="${SITE_URL}/dashboard/signals" style="background:#2563eb;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;">See full digest →</a></p>
<p style="font-size:11px;color:#9ca3af;">Not financial advice. <a href="${SITE_URL}/dashboard/settings">Manage email preferences</a></p>
  `.trim();

  try {
    const res = await provider.send({
      from: "NuWrrrld Financial <noreply@financial.nuwrrrld.com>",
      to: [verifiedEmail],
      subject: "Your weekly signal digest",
      html,
    }, provider.supportsIdempotencyKey ? {
      idempotencyKey: emailIdempotencyKey(verifiedEmail, "digest"),
    } : undefined);
    if (!res.ok) {
      if (provider.name === "resend" && res.status === 409) {
        const errorText = await res.errorText().catch(() => "");
        if (isResendIdempotentPayloadConflict(res.status, errorText)) {
          // The key was used by an earlier request with a different body. That
          // shows a prior attempt, not that it was delivered, so say so.
          console.warn("[digest-email] send skipped after Resend idempotency conflict; delivery unconfirmed");
          return NextResponse.json({ sent: false, uncertain: true, skipped: "an earlier send used this idempotency key; delivery unconfirmed" });
        }
      }
      return NextResponse.json({ error: "email failed" }, { status: 502 });
    }
  } catch {
    return NextResponse.json({ error: "network error sending email" }, { status: 502 });
  }

  return NextResponse.json({ sent: true, to: verifiedEmail });
}
