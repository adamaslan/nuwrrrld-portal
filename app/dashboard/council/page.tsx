import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { hasEntitlement } from "@/lib/subscription";
import type { SubscriptionStatus } from "@/lib/subscription";
import { resolveTierWithPendingBeta } from "@/lib/subscription-admin-server";
import { CouncilDebateClient } from "./CouncilDebateClient";
import "./council-debate.css";

export const metadata: Metadata = {
  title: "AI Council Debate · NuWrrrld Financial",
};

export default async function CouncilDebatePage() {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in?redirect_url=/dashboard/council");

  const user = await currentUser();
  const status = (user?.publicMetadata?.subscription_status as SubscriptionStatus) ?? "free";
  const tier = await resolveTierWithPendingBeta(status, user);

  // Same entitlement gate the /api/council/deliberate route enforces.
  if (!hasEntitlement("nu_ai", tier)) {
    redirect("/pricing?source=council");
  }

  return (
    <main className="cd-page">
      <Link href="/dashboard" className="cd-back">← Dashboard</Link>
      <h1>AI Council Debate</h1>
      <p className="cd-lede">
        Five seats answer independently, the ones that disagree get one round to argue it out,
        then the Chair synthesizes and issues a verdict. You see every step.
      </p>
      <CouncilDebateClient />
    </main>
  );
}
