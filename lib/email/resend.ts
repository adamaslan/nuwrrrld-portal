/**
 * resend — the one place this app talks to the Resend API.
 *
 * The retention routes (digest-email, trial-nudge, launch/remind) each inlined
 * their own fetch; new senders go through here so the from-address, timeout
 * and "key not configured" behavior stay consistent. Never throws: a send
 * result is data the caller reports, since an email failure must not take a
 * pipeline run down with it.
 */

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 10_000;
export const DEFAULT_FROM = "NuWrrrld Financial <noreply@financial.nuwrrrld.com>";

export interface EmailMessage {
  to: string[];
  subject: string;
  html: string;
}

export type SendResult =
  | { sent: true; id: string | null }
  | { sent: false; reason: string };

export async function sendEmail(msg: EmailMessage): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { sent: false, reason: "RESEND_API_KEY not set" };
  if (msg.to.length === 0) return { sent: false, reason: "no recipients" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.RESEND_FROM || DEFAULT_FROM,
        to: msg.to,
        subject: msg.subject,
        html: msg.html,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return { sent: false, reason: `resend HTTP ${res.status}` };
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    return { sent: true, id: body.id ?? null };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : "network error" };
  } finally {
    clearTimeout(timer);
  }
}

const RESEND_BATCH_ENDPOINT = "https://api.resend.com/emails/batch";
/** Resend's documented per-call cap for the batch endpoint. */
export const RESEND_BATCH_MAX = 100;

/**
 * Send up to RESEND_BATCH_MAX messages in one API call — the fan-out path, so
 * a few hundred recipients cost a handful of requests instead of tripping
 * Resend's per-second rate limit with one call each. All-or-nothing per batch.
 */
export async function sendEmailBatch(msgs: EmailMessage[]): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { sent: false, reason: "RESEND_API_KEY not set" };
  if (msgs.length === 0) return { sent: false, reason: "no recipients" };
  if (msgs.length > RESEND_BATCH_MAX) return { sent: false, reason: `batch over ${RESEND_BATCH_MAX}` };

  const from = process.env.RESEND_FROM || DEFAULT_FROM;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetch(RESEND_BATCH_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(msgs.map((m) => ({ from, to: m.to, subject: m.subject, html: m.html }))),
      signal: controller.signal,
    });
    if (!res.ok) return { sent: false, reason: `resend batch HTTP ${res.status}` };
    return { sent: true, id: null };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : "network error" };
  } finally {
    clearTimeout(timer);
  }
}

/** Parse a comma-separated address list from env, dropping blanks. */
export function parseRecipients(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.includes("@"));
}

export function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
