import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect, notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { isNulogdashAdmin, canPerformAdminAction } from "@/lib/nulogdash";
import { listBetaGrants, listPendingBetaEmails } from "@/lib/beta-grant-list";
import { NulogdashTabs, MfaNotice } from "../ReportComponents";
import { GrantForm, TesterTable, RevokePendingButton } from "./_components/BetaControls";
import { RequestDecisionButtons } from "./_components/BetaRequestControls";
import { listRequests } from "@/lib/beta-program-db";
import { parseBetaProgramConfig } from "@/lib/beta-program";
import "../nulogdash.css";

export const metadata: Metadata = {
  title: "nulogdash · beta testers",
};

// A grant should show up the moment it is made.
export const dynamic = "force-dynamic";

export default async function BetaTestersPage() {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in?redirect_url=/dashboard/nulogdash/beta");

  const user = await currentUser();
  if (!isNulogdashAdmin(user)) notFound();

  const canMutate = canPerformAdminAction(user);
  const betaProgram = parseBetaProgramConfig(process.env);
  const [accountGrants, pending, requests] = await Promise.all([
    listBetaGrants().catch(() => {
      console.warn("[nulogdash] could not load beta grants");
      return null;
    }),
    listPendingBetaEmails(userId),
    listRequests(),
  ]);

  return (
    <main className="nld-page">
      <Link href="/dashboard" className="nld-back">← Dashboard</Link>
      <h1>nulogdash</h1>
      <NulogdashTabs active="beta" />
      {!canMutate && <MfaNotice />}

      <section>
        <h2>Beta testers</h2>
        <p className="nld-meta">
          Renew a dated grant for a verified tester by choosing a later expiry. Access ends at the start of that day (UTC).
          Grants without an expiry do not need renewal. Renewals do not send email.
        </p>
        {accountGrants ? (
          <>
            <TesterTable grants={accountGrants.grants} canMutate={canMutate} />
            {accountGrants.truncated && <p className="nld-meta" role="status">Only the 500 newest accounts were scanned. Counts and search exclude older accounts.</p>}
          </>
        ) : <p className="nld-result nld-result--err" role="alert">Could not load account grants. Refresh the page to try again.</p>}
        <p className="nld-meta">This list does not include the built-in owner grant or the private email-based grants below.</p>
      </section>

      <section>
        <h2>Add someone to beta</h2>
        <p className="nld-meta">
          Enter their email. Existing verified accounts get beta Pro immediately. For someone new,
          their email is saved privately until they sign up and verify it as their primary email.
          No invitation or email is sent. The signup link is ordinary navigation, not an access token.
          Beta access has no expiry unless you choose one below. This applies only to this Clerk environment.
        </p>
        <GrantForm canMutate={canMutate} />
      </section>

      <section>
        <h2>Email-based beta grants ({pending.length})</h2>
        <p className="nld-meta">These grants apply only after ordinary verified-primary-email signup. Your private registry holds up to 10 emails. Revoke here to stop this email-based access. Other admins&apos; grants are separate.</p>
        {pending.length === 0 ? <p className="nld-empty">No email-based grants.</p> :
          <ul>{pending.map((i) => <li key={i.id}>
            {i.email} - {i.active ? "Eligible after verified signup" : "Expired"} - expires {i.expiresAt ?? "never"}
            <RevokePendingButton emailId={i.id} canMutate={canMutate} />
          </li>)}</ul>}
        <Link href="/sign-up?redirect_url=/dashboard" style={{ textDecoration: "underline" }}>Signup link (no access token)</Link>
      </section>

      <section>
        <h2>Beta requests ({requests.pendingCount} pending)</h2>
        <p className="nld-meta">
          Requests from /beta while <code>NWF_BETA_REQUESTS=true</code> (currently{" "}
          {betaProgram.requestsEnabled ? "on" : "off"}; unset the flag to close the form).
          Approving grants beta Pro with no expiry. Members&apos; invite links (currently{" "}
          {betaProgram.invitesEnabled ? "on" : "off"} via <code>NWF_BETA_INVITES</code>) skip this
          queue and appear in the tester list with an expiry two months out.
        </p>
        {!requests.available ? (
          <p className="nld-empty">The beta_requests table is not readable from this deployment yet.</p>
        ) : requests.rows.length === 0 ? (
          <p className="nld-empty">No requests yet.</p>
        ) : (
          <div className="nld-table-wrap">
            <table className="nld-table">
              <thead>
                <tr><th>Email</th><th>Requested</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {requests.rows.map((r) => (
                  <tr key={r.clerkUserId} className={r.status === "pending" ? undefined : "nld-row--not_run"}>
                    <td>{r.email}</td>
                    <td>{r.requestedAt.slice(0, 10)}</td>
                    <td>
                      <span className={`nld-badge nld-badge--${r.status === "pending" ? "not_run" : r.status === "approved" ? "pass" : "fail"}`}>
                        {r.status}
                      </span>
                    </td>
                    <td>
                      {r.status === "pending" && (
                        <RequestDecisionButtons userId={r.clerkUserId} canMutate={canMutate} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

