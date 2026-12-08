"use server";

/**
 * Beta program (docs/beta-email-enrollment.md § "Open beta program").
 *
 * - Request: while NWF_BETA_REQUESTS=true, anyone signed in with a verified
 *   primary email can ask for beta on /beta. The request lands in the panel;
 *   an admin approves (same grant the panel already issues) or rejects.
 * - Invite: while NWF_BETA_INVITES=true, a member's invite link skips
 *   approval and grants INVITE_GRANT_MONTHS of Pro; each member can hand out
 *   INVITES_PER_MEMBER invites.
 *
 * The admin notification email is inert unless BETA_REQUEST_NOTIFY_TO and
 * BETA_REQUEST_NOTIFY_FROM are both set and RESEND_API_KEY exists; with none
 * of that configured nothing is ever sent.
 *
 * Every call re-derives identity from the session; nothing the client sends
 * about who it is is trusted.
 */
import { auth, clerkClient, currentUser } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { canPerformAdminAction } from "@/lib/nulogdash";
import { hasActiveBetaGrant } from "@/lib/beta-grant";
import { buildBetaGrant } from "@/lib/beta-grant-admin";
import { verifiedPrimaryEmail } from "@/lib/beta-email-registry";
import { rateLimit } from "@/lib/rate-limit";
import {
  INVITES_PER_MEMBER,
  buildInviteGrant,
  invitesExhausted,
  notificationConfigured,
  parseBetaProgramConfig,
  type BetaProgramConfig,
} from "@/lib/beta-program";
import {
  BetaProgramUnavailable,
  countInviteUses,
  countPendingRequests,
  decideRequest,
  findInviteByCode,
  findRequest,
  getOrCreateInvite,
  insertRequest,
  recordInviteUse,
  type BetaRequestRow,
} from "@/lib/beta-program-db";
import { createResendProvider } from "@/lib/notify/email";

const ACTIONS_PER_WINDOW = 10;
const ACTION_WINDOW_MS = 5 * 60_000;
const GLOBAL_PER_WINDOW = 60;
const CLERK_USER_ID_PATTERN = /^user_[A-Za-z0-9]+$/;
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{8,32}$/;
const BETA_PATH = "/beta";
const PANEL_PATH = "/dashboard/nulogdash/beta";

export type BetaActionResult = { ok: true; message: string } | { ok: false; error: string };

export interface BetaProgramState {
  requestsEnabled: boolean;
  invitesEnabled: boolean;
  /** The signed-in user already holds an active beta grant. */
  member: boolean;
  /** Their page request, if any. */
  request: "pending" | "approved" | "rejected" | null;
  /** Set when the URL carried a syntactically valid invite code. */
  inviteCode: string | null;
}

export async function getBetaProgramState(inviteCode?: string): Promise<BetaProgramState> {
  const config = parseBetaProgramConfig(process.env);
  const code =
    inviteCode && INVITE_CODE_PATTERN.test(inviteCode) ? inviteCode : null;
  const { userId } = await auth();
  if (!userId) {
    return { requestsEnabled: config.requestsEnabled, invitesEnabled: config.invitesEnabled, member: false, request: null, inviteCode: code };
  }
  const user = await currentUser();
  const member = hasActiveBetaGrant(user?.publicMetadata as Record<string, unknown> | undefined);
  let request: BetaProgramState["request"] = null;
  if (!member) {
    try {
      request = (await findRequest(userId))?.status ?? null;
    } catch {
      request = null; // reading state must never break the page; the action re-checks
    }
  }
  return { requestsEnabled: config.requestsEnabled, invitesEnabled: config.invitesEnabled, member, request, inviteCode: code };
}

function rateError(bucket: string): string | null {
  const per = rateLimit(`beta-program:${bucket}`, ACTIONS_PER_WINDOW, ACTION_WINDOW_MS);
  const global = rateLimit("beta-program:global", GLOBAL_PER_WINDOW, ACTION_WINDOW_MS);
  if (per.ok && global.ok) return null;
  return "Too many attempts. Try again in a few minutes.";
}

/**
 * Best-effort admin notification. Never throws and never blocks or fails a
 * join: a missed email is annoying, a failed grant is not acceptable.
 */
async function notifyAdmin(
  config: BetaProgramConfig,
  subject: string,
  html: string,
  idempotencyKey: string,
): Promise<void> {
  if (!notificationConfigured(config)) return;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn("[beta-program] notify addresses set but RESEND_API_KEY is missing; no email sent");
    return;
  }
  try {
    const provider = createResendProvider(apiKey);
    const result = await provider.send(
      { from: config.notifyFrom!, to: [config.notifyTo!], subject, html },
      { timeoutMs: 10_000, idempotencyKey },
    );
    if (!result.ok) console.warn("[beta-program] notify email failed", { status: result.status });
  } catch (exc) {
    console.warn("[beta-program] notify email error", { error: exc instanceof Error ? exc.message : "unknown" });
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Ask for beta access from /beta. Idempotent per user. */
export async function requestBeta(): Promise<BetaActionResult> {
  const { userId } = await auth();
  if (!userId) return { ok: false, error: "Sign in first." };
  const user = await currentUser();

  const config = parseBetaProgramConfig(process.env);
  if (!config.requestsEnabled) {
    return { ok: false, error: "Beta requests aren't open right now." };
  }

  if (hasActiveBetaGrant(user?.publicMetadata as Record<string, unknown> | undefined)) {
    return { ok: true, message: "You're already in the beta." };
  }

  const email = verifiedPrimaryEmail(user);
  if (!email) {
    return { ok: false, error: "Verify your primary email address first, then try again." };
  }

  const limited = rateError(`request:${userId}`);
  if (limited) return { ok: false, error: limited };

  let existing: BetaRequestRow | null;
  try {
    existing = await findRequest(userId);
  } catch (exc) {
    if (exc instanceof BetaProgramUnavailable) {
      return { ok: false, error: "Beta requests are temporarily unavailable. Try again shortly." };
    }
    throw exc;
  }
  if (existing?.status === "pending") {
    return { ok: true, message: "Your request is already in. You'll get access once it's approved." };
  }
  if (existing?.status === "approved") {
    // Approved but no active grant means an admin revoked it afterwards.
    return { ok: false, error: "Your beta access was revoked. Ask the admin to re-add you." };
  }
  if (existing?.status === "rejected") {
    return { ok: false, error: "Your request was declined." };
  }

  let pendingCount: number;
  try {
    pendingCount = await countPendingRequests();
  } catch (exc) {
    if (exc instanceof BetaProgramUnavailable) {
      return { ok: false, error: "Beta requests are temporarily unavailable. Try again shortly." };
    }
    throw exc;
  }
  if (pendingCount >= config.pendingCap) {
    return { ok: false, error: "Beta requests are full right now. Try again later." };
  }

  let inserted: boolean;
  try {
    inserted = await insertRequest(userId, email);
  } catch (exc) {
    if (exc instanceof BetaProgramUnavailable) {
      return { ok: false, error: "Beta requests are temporarily unavailable. Try again shortly." };
    }
    throw exc;
  }
  if (!inserted) {
    return { ok: true, message: "Your request is already in. You'll get access once it's approved." };
  }

  console.info("[beta-program] access requested", { userId, pendingCount: pendingCount + 1 });
  await notifyAdmin(
    config,
    "NWF beta access requested",
    `<p><strong>${escapeHtml(email)}</strong> requested beta access on /beta.</p><p>Approve or decline in nulogdash &gt; Beta testers.</p>`,
    `beta-request:${userId}`,
  );

  revalidatePath(BETA_PATH);
  revalidatePath(PANEL_PATH);
  return { ok: true, message: "Request sent. You'll get access once it's approved." };
}

/** Accept an invite link as the signed-in user: skips approval, time-boxed grant. */
export async function acceptBetaInvite(rawCode: string): Promise<BetaActionResult> {
  const { userId } = await auth();
  if (!userId) return { ok: false, error: "Sign in first." };
  const user = await currentUser();

  const config = parseBetaProgramConfig(process.env);
  if (!config.invitesEnabled) {
    return { ok: false, error: "Invites aren't open right now." };
  }

  const code = (rawCode ?? "").trim();
  if (!INVITE_CODE_PATTERN.test(code)) {
    return { ok: false, error: "That invite link isn't valid." };
  }

  if (hasActiveBetaGrant(user?.publicMetadata as Record<string, unknown> | undefined)) {
    return { ok: true, message: "You're already in the beta." };
  }

  const email = verifiedPrimaryEmail(user);
  if (!email) {
    return { ok: false, error: "Verify your primary email address first, then try again." };
  }

  const limited = rateError(`invite:${userId}`);
  if (limited) return { ok: false, error: limited };

  let invite: { clerkUserId: string } | null;
  try {
    invite = await findInviteByCode(code);
  } catch (exc) {
    if (exc instanceof BetaProgramUnavailable) {
      return { ok: false, error: "Invites are temporarily unavailable. Try again shortly." };
    }
    throw exc;
  }
  if (!invite) return { ok: false, error: "That invite link isn't valid." };
  if (invite.clerkUserId === userId) {
    return { ok: false, error: "You can't use your own invite link." };
  }

  // A link dies when its owner leaves the beta.
  const clerk = await clerkClient();
  const inviter = await clerk.users.getUser(invite.clerkUserId).catch(() => null);
  if (!inviter || !hasActiveBetaGrant(inviter.publicMetadata as Record<string, unknown>)) {
    return { ok: false, error: "That invite link is no longer active." };
  }

  let used: number;
  try {
    used = await countInviteUses(invite.clerkUserId);
  } catch (exc) {
    if (exc instanceof BetaProgramUnavailable) {
      return { ok: false, error: "Invites are temporarily unavailable. Try again shortly." };
    }
    throw exc;
  }
  if (invitesExhausted(used)) {
    return { ok: false, error: "That invite link has no invites left." };
  }

  // Grant first, then record the use. If the record fails (inviter hit the
  // cap in a race, or this account already used an invite) the grant is
  // rolled back so access and the audit trail never disagree.
  const grant = buildInviteGrant();
  await clerk.users.updateUserMetadata(userId, { publicMetadata: { beta: grant } });
  let recorded: boolean;
  try {
    recorded = await recordInviteUse(invite.clerkUserId, userId);
  } catch (exc) {
    if (exc instanceof BetaProgramUnavailable) {
      recorded = false;
    } else {
      throw exc;
    }
  }
  if (!recorded) {
    try {
      await clerk.users.updateUserMetadata(userId, { publicMetadata: { beta: null } });
    } catch {
      console.warn("[beta-program] rollback of an unrecorded invite grant failed", { userId });
    }
    return { ok: false, error: "That invite couldn't be used. It may be out of invites." };
  }

  console.info("[beta-program] invite accepted", { userId, inviter: invite.clerkUserId, expiresAt: grant.expiresAt });
  await notifyAdmin(
    config,
    "NWF beta invite used",
    `<p><strong>${escapeHtml(email)}</strong> joined the beta through an invite link (access until ${grant.expiresAt}).</p>`,
    `beta-invite:${userId}`,
  );

  revalidatePath(BETA_PATH);
  return { ok: true, message: "You're in. You may need to refresh or sign in again to see Pro." };
}

export type InviteLinkResult =
  | { ok: true; url: string; remaining: number }
  | { ok: false; error: string };

/** The member's own invite link, created on first ask. Members only. */
export async function getMyInviteLink(): Promise<InviteLinkResult> {
  const { userId } = await auth();
  if (!userId) return { ok: false, error: "Sign in first." };
  const user = await currentUser();
  if (!hasActiveBetaGrant(user?.publicMetadata as Record<string, unknown> | undefined)) {
    return { ok: false, error: "Invite links are for beta members." };
  }
  const limited = rateError(`myinvite:${userId}`);
  if (limited) return { ok: false, error: limited };
  try {
    const [{ code }, used] = await Promise.all([getOrCreateInvite(userId), countInviteUses(userId)]);
    return { ok: true, url: `${BETA_PATH}?invite=${code}`, remaining: Math.max(0, INVITES_PER_MEMBER - used) };
  } catch (exc) {
    if (exc instanceof BetaProgramUnavailable) {
      return { ok: false, error: "Invite links are temporarily unavailable. Try again shortly." };
    }
    throw exc;
  }
}

async function requireAdmin(): Promise<{ userId: string }> {
  const { userId } = await auth();
  if (!userId) throw new Error("Not authenticated.");
  const user = await currentUser();
  if (!canPerformAdminAction(user)) {
    throw new Error(
      "This action needs a verified allowlisted admin account and the configured MFA policy.",
    );
  }
  return { userId };
}

/** Approve a pending /beta request: the same Pro grant the panel issues. */
export async function approveBetaRequest(raw: { userId: string }): Promise<BetaActionResult> {
  const { userId: adminId } = await requireAdmin();
  const targetId = raw?.userId;
  if (typeof targetId !== "string" || !CLERK_USER_ID_PATTERN.test(targetId)) {
    return { ok: false, error: "Invalid user." };
  }
  const limited = rateError(`approve:${adminId}`);
  if (limited) return { ok: false, error: limited };

  let request: BetaRequestRow | null;
  try {
    request = await findRequest(targetId);
  } catch (exc) {
    if (exc instanceof BetaProgramUnavailable) {
      return { ok: false, error: "The requests table is temporarily unavailable. Try again shortly." };
    }
    throw exc;
  }
  if (!request || request.status !== "pending") {
    return { ok: false, error: "That request is no longer pending." };
  }

  const clerk = await clerkClient();
  await clerk.users.updateUserMetadata(targetId, {
    publicMetadata: {
      beta: buildBetaGrant({ email: request.email, expiresAt: null, note: "Approved from a /beta request" }),
    },
  });

  let decided: boolean;
  try {
    decided = await decideRequest(targetId, adminId, "approved");
  } catch {
    decided = false;
  }
  if (!decided) {
    console.warn("[beta-program] approved but could not mark the request row", { target: targetId });
  }

  console.info("[beta-program] request approved", { by: adminId, target: targetId });
  revalidatePath(PANEL_PATH);
  revalidatePath(BETA_PATH);
  return { ok: true, message: "Approved. They may need to refresh or sign in again to see Pro." };
}

/** Reject a pending /beta request. No account mutation. */
export async function rejectBetaRequest(raw: { userId: string }): Promise<BetaActionResult> {
  const { userId: adminId } = await requireAdmin();
  const targetId = raw?.userId;
  if (typeof targetId !== "string" || !CLERK_USER_ID_PATTERN.test(targetId)) {
    return { ok: false, error: "Invalid user." };
  }
  const limited = rateError(`reject:${adminId}`);
  if (limited) return { ok: false, error: limited };

  let decided: boolean;
  try {
    decided = await decideRequest(targetId, adminId, "rejected");
  } catch (exc) {
    if (exc instanceof BetaProgramUnavailable) {
      return { ok: false, error: "The requests table is temporarily unavailable. Try again shortly." };
    }
    throw exc;
  }
  if (!decided) return { ok: false, error: "That request is no longer pending." };

  console.info("[beta-program] request rejected", { by: adminId, target: targetId });
  revalidatePath(PANEL_PATH);
  return { ok: true, message: "Request declined." };
}
