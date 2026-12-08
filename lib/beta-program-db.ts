/**
 * `beta_requests` / `beta_invites` / `beta_invite_uses` table access (schema
 * in lib/db/schema.sql). These tables are the audit trail, the pending cap
 * count and the per-member invite count; `publicMetadata.beta` stays the
 * synchronous gating read path (docs/beta-testers-robust-plan.md §7).
 *
 * The sql client is imported lazily so importing a caller (e.g. the panel's
 * server actions in a test without DATABASE_URL) never constructs the Neon
 * client; only an actual query does.
 *
 * Failure modes are deliberately asymmetric:
 * - Visitor-path calls (find/count/insert/record) throw
 *   BetaProgramUnavailable: an unreadable cap must never become unlimited
 *   access, and a lost audit row must not pretend a join succeeded.
 * - Admin-panel reads (listRequests) fail open: an outage shows an empty
 *   section, never a broken console.
 */
import { randomBytes } from "node:crypto";
import { INVITES_PER_MEMBER } from "@/lib/beta-program";

export class BetaProgramUnavailable extends Error {
  constructor() {
    super("beta program tables unavailable");
    this.name = "BetaProgramUnavailable";
  }
}

type Sql = typeof import("@/lib/db")["default"];

async function getSql(): Promise<Sql> {
  const { default: sql } = await import("@/lib/db");
  return sql;
}

export type BetaRequestStatus = "pending" | "approved" | "rejected";

export interface BetaRequestRow {
  clerkUserId: string;
  email: string;
  status: BetaRequestStatus;
  requestedAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
}

interface RawRequest {
  clerk_user_id: string;
  email: string;
  status: string;
  requested_at: string | Date;
  decided_at: string | Date | null;
  decided_by: string | null;
}

function toRequest(r: RawRequest): BetaRequestRow {
  return {
    clerkUserId: r.clerk_user_id,
    email: r.email,
    status: r.status as BetaRequestStatus,
    requestedAt: new Date(r.requested_at).toISOString(),
    decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
    decidedBy: r.decided_by,
  };
}

// ── Requests (visitor path: fail closed) ────────────────────────────────────

export async function findRequest(clerkUserId: string): Promise<BetaRequestRow | null> {
  try {
    const sql = await getSql();
    const rows = (await sql`
      SELECT clerk_user_id, email, status, requested_at, decided_at, decided_by
      FROM beta_requests WHERE clerk_user_id = ${clerkUserId} LIMIT 1
    `) as RawRequest[];
    return rows.length ? toRequest(rows[0]) : null;
  } catch {
    throw new BetaProgramUnavailable();
  }
}

export async function countPendingRequests(): Promise<number> {
  try {
    const sql = await getSql();
    const rows = (await sql`
      SELECT count(*)::int AS n FROM beta_requests WHERE status = 'pending'
    `) as { n: number }[];
    return Number(rows[0]?.n ?? 0);
  } catch {
    throw new BetaProgramUnavailable();
  }
}

/** True when the request was recorded; false when the user already had one. */
export async function insertRequest(clerkUserId: string, email: string): Promise<boolean> {
  try {
    const sql = await getSql();
    const rows = (await sql`
      INSERT INTO beta_requests (clerk_user_id, email) VALUES (${clerkUserId}, ${email})
      ON CONFLICT (clerk_user_id) DO NOTHING
      RETURNING clerk_user_id
    `) as { clerk_user_id: string }[];
    return rows.length > 0;
  } catch {
    throw new BetaProgramUnavailable();
  }
}

/**
 * Admin path: decide a pending request. True when this call made the decision;
 * false when the request was missing or already decided (concurrent admins).
 */
export async function decideRequest(
  clerkUserId: string,
  adminId: string,
  status: "approved" | "rejected",
): Promise<boolean> {
  const sql = await getSql();
  const rows = (await sql`
    UPDATE beta_requests SET status = ${status}, decided_at = now(), decided_by = ${adminId}
    WHERE clerk_user_id = ${clerkUserId} AND status = 'pending'
    RETURNING clerk_user_id
  `) as { clerk_user_id: string }[];
  return rows.length > 0;
}

// ── Requests (panel path: fail open) ────────────────────────────────────────

export interface RequestList {
  rows: BetaRequestRow[];
  pendingCount: number;
  /** False when the table was not readable (e.g. migration not applied yet). */
  available: boolean;
}

export async function listRequests(limit = 100): Promise<RequestList> {
  try {
    const sql = await getSql();
    const rows = (await sql`
      SELECT clerk_user_id, email, status, requested_at, decided_at, decided_by
      FROM beta_requests
      ORDER BY (status = 'pending') DESC, requested_at DESC
      LIMIT ${limit}
    `) as RawRequest[];
    const counts = (await sql`
      SELECT count(*)::int AS n FROM beta_requests WHERE status = 'pending'
    `) as { n: number }[];
    return { rows: rows.map(toRequest), pendingCount: Number(counts[0]?.n ?? 0), available: true };
  } catch {
    return { rows: [], pendingCount: 0, available: false };
  }
}

// ── Invites (visitor path: fail closed) ─────────────────────────────────────

export async function findInviteByCode(code: string): Promise<{ clerkUserId: string } | null> {
  try {
    const sql = await getSql();
    const rows = (await sql`
      SELECT clerk_user_id FROM beta_invites WHERE code = ${code} LIMIT 1
    `) as { clerk_user_id: string }[];
    return rows.length ? { clerkUserId: rows[0].clerk_user_id } : null;
  } catch {
    throw new BetaProgramUnavailable();
  }
}

/** Fetch the member's invite code, creating it on first use. */
export async function getOrCreateInvite(clerkUserId: string): Promise<{ code: string }> {
  try {
    const sql = await getSql();
    const existing = (await sql`
      SELECT code FROM beta_invites WHERE clerk_user_id = ${clerkUserId} LIMIT 1
    `) as { code: string }[];
    if (existing.length) return { code: existing[0].code };
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = randomBytes(12).toString("base64url");
      const rows = (await sql`
        INSERT INTO beta_invites (clerk_user_id, code) VALUES (${clerkUserId}, ${code})
        ON CONFLICT (clerk_user_id) DO NOTHING
        RETURNING code
      `) as { code: string }[];
      if (rows.length) return { code: rows[0].code };
      // Lost a race with ourselves, or a 1-in-2^96 code collision: re-read.
      const again = (await sql`
        SELECT code FROM beta_invites WHERE clerk_user_id = ${clerkUserId} LIMIT 1
      `) as { code: string }[];
      if (again.length) return { code: again[0].code };
    }
    throw new Error("invite code allocation failed");
  } catch {
    throw new BetaProgramUnavailable();
  }
}

export async function countInviteUses(inviterId: string): Promise<number> {
  try {
    const sql = await getSql();
    const rows = (await sql`
      SELECT count(*)::int AS n FROM beta_invite_uses WHERE inviter_id = ${inviterId}
    `) as { n: number }[];
    return Number(rows[0]?.n ?? 0);
  } catch {
    throw new BetaProgramUnavailable();
  }
}

/**
 * Record one invite use, atomically bounded by INVITES_PER_MEMBER: the INSERT
 * only lands while the inviter is under the cap. False when the invitee
 * already used an invite or the inviter is out of invites.
 */
export async function recordInviteUse(inviterId: string, inviteeId: string): Promise<boolean> {
  try {
    const sql = await getSql();
    const rows = (await sql`
      INSERT INTO beta_invite_uses (inviter_id, invitee_id)
      SELECT ${inviterId}, ${inviteeId}
      WHERE (SELECT count(*) FROM beta_invite_uses WHERE inviter_id = ${inviterId}) < ${INVITES_PER_MEMBER}
      ON CONFLICT (invitee_id) DO NOTHING
      RETURNING invitee_id
    `) as { invitee_id: string }[];
    return rows.length > 0;
  } catch {
    throw new BetaProgramUnavailable();
  }
}
