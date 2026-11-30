/**
 * digest — the signal-digest email, shared by the single-user route
 * (POST /api/retention/digest-email) and the 5th pipeline's fan-out
 * (POST /api/pipeline/email-digest). The fan-out fetches signals once per run
 * and renders per user; it must not hit the MCP backend once per recipient.
 */
import { adaptLiveSignals } from "@/lib/digest";
import type { EmailDigestFrequency } from "@/lib/retention";
import { escHtml } from "@/lib/email/resend";

const SITE_URL = "https://financial.nuwrrrld.com";
const SIGNALS_TIMEOUT_MS = 8_000;
const TOP_SIGNALS = 3;
const NO_SIGNALS_HTML = "<p>No signals available this week.</p>";

/** Top signals as an HTML list, or a placeholder when the backend is down. */
export async function fetchTopSignalsHtml(mcpUrl: string | undefined): Promise<string> {
  if (!mcpUrl) return NO_SIGNALS_HTML;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SIGNALS_TIMEOUT_MS);
  try {
    const res = await fetch(`${mcpUrl}/signals`, { signal: controller.signal, next: { revalidate: 900 } });
    if (!res.ok) return NO_SIGNALS_HTML;
    const top = (adaptLiveSignals(await res.json())?.signals ?? []).slice(0, TOP_SIGNALS);
    if (top.length === 0) return NO_SIGNALS_HTML;
    return `<ul>${top
      .map(
        (s) =>
          `<li><strong>${escHtml(s.ticker ?? "")}</strong> — ${escHtml(s.title ?? "")} <em>(${escHtml(s.direction ?? "")})</em></li>`,
      )
      .join("")}</ul>`;
  } catch {
    return NO_SIGNALS_HTML;
  } finally {
    clearTimeout(timer);
  }
}

export function renderDigestEmail(firstName: string | null, signalHtml: string, frequency: "daily" | "weekly") {
  const name = escHtml(firstName ?? "there");
  const period = frequency === "daily" ? "today" : "this week";
  const html = `
<p>Hi ${name},</p>
<p>Here are your top signals ${period}:</p>
${signalHtml}
<p><a href="${SITE_URL}/dashboard/signals" style="background:#2563eb;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold;">See full digest →</a></p>
<p style="font-size:11px;color:#9ca3af;">Not financial advice. <a href="${SITE_URL}/dashboard/settings">Manage email preferences</a></p>
  `.trim();
  return { subject: `Your ${frequency} signal digest`, html };
}

/**
 * Does this user's preference match the cadence being sent? Unset means
 * weekly — the single-user route has always sent to anyone not "off".
 */
export function wantsDigest(pref: EmailDigestFrequency | undefined, frequency: "daily" | "weekly"): boolean {
  return (pref ?? "weekly") === frequency;
}
