import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { ManageBillingButton } from "./ManageBillingButton";
import { resolveTierWithPendingBeta } from "@/lib/subscription-admin-server";
import type { SubscriptionStatus } from "@/lib/subscription";
import "./billing.css";

export const metadata: Metadata = {
  title: "Billing · NuWrrrld Financial",
};

export default async function BillingPage() {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in?redirect_url=/dashboard/billing");

  const user = await currentUser();
  const meta = user?.publicMetadata ?? {};

  const status = (meta.subscription_status as SubscriptionStatus) ?? "free";
  // The effective tier, resolved the same way the dashboard header resolves it
  // (pending-beta grants included). Billing previously used the raw payment
  // status, so a beta-program Pro user saw "Plan: Free" and an "Upgrade to
  // Pro" button here while the dashboard said "Pro · all features unlocked".
  // Status below stays the raw payment status — that row is about Stripe.
  const tier = await resolveTierWithPendingBeta(status, user);
  const proViaBeta = tier === "pro" && status === "free";
  const trialEndSeconds = meta.trial_end as number | undefined;
  const periodEndSeconds = meta.current_period_end as number | undefined;
  const hasStripeCustomer = Boolean(meta.stripe_customer_id);

  const formatDate = (seconds: number) =>
    new Date(seconds * 1000).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });

  return (
    <main className="billing-page">
      <div className="billing-header">
        <Link href="/dashboard" className="billing-back">← Dashboard</Link>
        <h1>Billing & subscription</h1>
      </div>

      <div className="billing-card">
        <div className="billing-row">
          <span className="billing-label">Plan</span>
          <span className={`billing-tier billing-tier--${tier}`}>
            {tier === "pro" ? "Pro" : "Free"}
          </span>
        </div>

        <div className="billing-row">
          <span className="billing-label">Status</span>
          <span className={`billing-status billing-status--${status}`}>
            {status.replace("_", " ")}
          </span>
        </div>

        {status === "trialing" && trialEndSeconds && (
          <div className="billing-row">
            <span className="billing-label">Trial ends</span>
            <span>{formatDate(trialEndSeconds)}</span>
          </div>
        )}

        {status === "active" && periodEndSeconds && (
          <div className="billing-row">
            <span className="billing-label">Next renewal</span>
            <span>{formatDate(periodEndSeconds)}</span>
          </div>
        )}

        <div className="billing-actions">
          {hasStripeCustomer ? (
            <>
              <ManageBillingButton />
              {status === "active" && (
                <Link href="/dashboard/upgrade" className="billing-upgrade-btn billing-upgrade-btn--annual">
                  Switch to annual — save 33%
                </Link>
              )}
            </>
          ) : proViaBeta ? (
            <span className="billing-note">Pro access is active through the beta program — no payment method on file.</span>
          ) : (
            <Link href="/pricing" className="billing-upgrade-btn">
              Upgrade to Pro
            </Link>
          )}
        </div>
      </div>

      <p className="billing-note">
        Billing is managed through Stripe. Cancel anytime from the billing portal.
        This is not financial advice.
      </p>
    </main>
  );
}
