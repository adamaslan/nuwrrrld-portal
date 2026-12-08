import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import type { Metadata } from "next";
import { PreLoginNav, PreLoginFooter } from "@/components/landing/PreLoginShell";
import { getBetaProgramState } from "@/lib/beta-program-actions";
import { BetaPanel } from "./_components/BetaPanel";
import "../landing.css";

export const metadata: Metadata = {
  title: "Join the nwf beta",
};

// Membership and request state are per-session and must never be cached.
export const dynamic = "force-dynamic";

export default async function BetaPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string }>;
}) {
  const { invite } = await searchParams;
  const { userId } = await auth();
  const state = userId ? await getBetaProgramState(invite) : await getBetaProgramState(invite);

  const redirectSuffix = state.inviteCode ? `?invite=${state.inviteCode}` : "";
  const redirectUrl = encodeURIComponent(`/beta${redirectSuffix}`);

  return (
    <div className="nwf-landing">
      <PreLoginNav />
      <main className="public-auth">
        <h1>Join the nwf beta</h1>
        <p>
          Beta testers get full Pro access. Request a spot below, or use an invite link from a
          friend in the beta. Requests are approved by the admin; invite links give{" "}
          two months of access right away.
        </p>
        {userId ? (
          <BetaPanel state={state} />
        ) : (
          <div>
            <p>
              <Link href={`/sign-up?redirect_url=${redirectUrl}`} style={{ textDecoration: "underline" }}>
                Sign up
              </Link>{" "}
              to {state.inviteCode ? "use your invite" : "request beta access"}.
            </p>
            <p>
              Already have an account?{" "}
              <Link href={`/sign-in?redirect_url=${redirectUrl}`} style={{ textDecoration: "underline" }}>
                Sign in
              </Link>
            </p>
          </div>
        )}
      </main>
      <PreLoginFooter />
    </div>
  );
}
