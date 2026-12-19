import { readBetaEmails, verifiedPrimaryEmail } from "@/lib/beta-email-registry";
import { hasActiveBetaGrant } from "@/lib/beta-grant";
/**
 * Lists users holding a `publicMetadata.beta` grant, for the nulogdash panel.
 *
 * Deliberately not a Server Action: it is only called from the panel's server
 * component, which has already passed isNulogdashAdmin. Reading needs no MFA
 * (same as the rest of the console); only grant/revoke do.
 */
import { clerkClient } from "@clerk/nextjs/server";
import { getDatedBetaExpiry, summarizeBetaGrant, type BetaGrantSummary } from "@/lib/beta-grant-admin";

// Clerk's page maximum. The grant list is filtered client-side of the API (there
// is no metadata filter), so at beta scale one page of recent users is enough;
// the panel says so when this cap is hit.
const USER_PAGE_SIZE = 500;

export type BetaGrantRow = BetaGrantSummary & { renewalEmail: string | null };

export interface BetaGrantList {
  grants: BetaGrantRow[];
  /** True when only part of the account list was scanned. */
  truncated: boolean;
}

export async function listBetaGrants(now: Date = new Date()): Promise<BetaGrantList> {
  const clerk = await clerkClient();
  const { data: users, totalCount } = await clerk.users.getUserList({ limit: USER_PAGE_SIZE, orderBy: "-created_at" });

  const grants: BetaGrantRow[] = [];
  for (const user of users) {
    const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId);
    const summary = summarizeBetaGrant(
      user.id,
      primary?.emailAddress ?? "(no primary email)",
      user.publicMetadata as Record<string, unknown>,
      now,
    );
    if (summary) grants.push({
      ...summary,
      renewalEmail: getDatedBetaExpiry(user.publicMetadata) ? verifiedPrimaryEmail(user) : null,
    });
  }

  // Active first, then most recently granted.
  grants.sort((a, b) => Number(b.active) - Number(a.active) || (b.grantedAt ?? "").localeCompare(a.grantedAt ?? ""));
  return { grants, truncated: totalCount > users.length };
}

export async function listPendingBetaEmails(adminId: string) {
  const clerk = await clerkClient();
  const admin = await clerk.users.getUser(adminId);
  return Object.entries(readBetaEmails(admin.privateMetadata)).map(([id, entry]) => ({
    id, email: entry.email, active: hasActiveBetaGrant({ beta: entry.grant }), expiresAt: entry.grant.expiresAt,
  }));
}
