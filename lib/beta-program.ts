/**
 * Beta program (docs/beta-email-enrollment.md § "Open beta program"): pure
 * config and grant-shape helpers behind lib/beta-program-actions.ts.
 * No Clerk, no DB, no I/O — every function takes its inputs so the policy is
 * unit-testable.
 *
 * Two ways in:
 * - Request: anyone asks on /beta; an admin approves in the panel (no expiry,
 *   same grant the panel already issues).
 * - Invite: a member's link skips approval and grants INVITE_GRANT_MONTHS of
 *   Pro; every member can hand out at most INVITES_PER_MEMBER invites.
 */
import type { BetaGrant } from "./beta-grant-admin";

export const INVITES_PER_MEMBER = 10;
export const INVITE_GRANT_MONTHS = 2;
export const DEFAULT_PENDING_CAP = 500;
/** Guard against a misconfigured cap silently becoming "unlimited". */
const MAX_PENDING_CAP = 10_000;

export interface BetaProgramConfig {
  /** /beta request form. Only the exact string "true" opens it. */
  requestsEnabled: boolean;
  /** Invite-link acceptance. Only the exact string "true" opens it. */
  invitesEnabled: boolean;
  /** Maximum simultaneously-pending page requests. */
  pendingCap: number;
  /**
   * Admin notification addresses. BOTH must be set (and RESEND_API_KEY must
   * exist) before any email can leave the app; unset means the notification
   * path is inert.
   */
  notifyTo: string | null;
  notifyFrom: string | null;
}

export function parseBetaProgramConfig(env: Record<string, string | undefined>): BetaProgramConfig {
  const rawCap = Number(env.NWF_BETA_REQUESTS_PENDING_CAP);
  const pendingCap =
    Number.isInteger(rawCap) && rawCap >= 1
      ? Math.min(rawCap, MAX_PENDING_CAP)
      : DEFAULT_PENDING_CAP;
  const notifyTo = (env.BETA_REQUEST_NOTIFY_TO ?? "").trim();
  const notifyFrom = (env.BETA_REQUEST_NOTIFY_FROM ?? "").trim();
  return {
    requestsEnabled: env.NWF_BETA_REQUESTS === "true",
    invitesEnabled: env.NWF_BETA_INVITES === "true",
    pendingCap,
    notifyTo: notifyTo || null,
    notifyFrom: notifyFrom || null,
  };
}

/** No address pair, no email — the notification path stays inert by default. */
export function notificationConfigured(config: BetaProgramConfig): boolean {
  return config.notifyTo !== null && config.notifyFrom !== null;
}

/** YYYY-MM-DD that many calendar months after `now` ( clamps short months). */
export function addMonthsDay(now: Date, months: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const targetMonth = d.getUTCMonth() + months;
  d.setUTCMonth(targetMonth);
  // Jan 31 + 1 month rolls into March; clamp back to the last day of the
  // intended month so the grant never runs long.
  if (d.getUTCMonth() !== ((targetMonth % 12) + 12) % 12) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

/** The exact object an invite-link join writes to `publicMetadata.beta`. */
export function buildInviteGrant(now: Date = new Date()): BetaGrant {
  return {
    tier: "pro",
    grantedAt: now.toISOString().slice(0, 10),
    expiresAt: addMonthsDay(now, INVITE_GRANT_MONTHS),
    grantedBy: "invite",
    note: `Joined via invite link (${INVITE_GRANT_MONTHS} months)`,
  };
}

export function invitesExhausted(usedCount: number): boolean {
  return usedCount >= INVITES_PER_MEMBER;
}
