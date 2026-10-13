import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { hasEntitlement } from "@/lib/subscription";
import type { SubscriptionStatus } from "@/lib/subscription";
import { resolveTier } from "@/lib/subscription-admin";
import { listAccounts, getLatestRunsBySlot, getLatestRunsAnySlot, getLatestNavByAccount, type NavPoint, type RunRow } from "@/lib/paper-db";
import { PAPER_ACCOUNTS, type PaperAccount } from "@/lib/shared/paper-policy";
import { buildLeaderboardView, RUN_LOOKUP_FAILED, type AccountMetrics, type LatestRunSummary } from "@/lib/shared/paper-view";
import { PaperPortfoliosClient } from "./PaperPortfoliosClient";
import DisclaimerFooter from "@/components/DisclaimerFooter";
import "./paper-portfolios.css";

export const metadata: Metadata = {
  title: "Council Paper Portfolios · NuWrrrld Financial",
  description:
    "Eight simulated $10,000 paper-trading books — one per AI council seat, plus two baselines — tracked against realized prices four times a trading day.",
};

// Entitlement: no explicit call in the design doc (docs/council-paper-portfolios.md
// §6 lists the route but not its gate) — pro_signals is followed-tickers' own
// choice for a comparable "the app's own track record" surface, adopted here
// as the same default rather than left ambiguous. Flagged in
// docs/paper-portfolios-remaining-todo.md's Phase 7 section as a decision
// made, not silently assumed.
const REQUIRED_ENTITLEMENT = "pro_signals" as const;

function summarizeRun(run: RunRow | undefined): LatestRunSummary | null {
  return run ? { status: run.status, startedAt: run.startedAt } : null;
}

export default async function PaperPortfoliosPage() {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in?redirect_url=/dashboard/council/portfolios");

  const user = await currentUser();
  const status = (user?.publicMetadata?.subscription_status as SubscriptionStatus) ?? "free";
  const tier = resolveTier(status, user);

  if (!hasEntitlement(REQUIRED_ENTITLEMENT, tier)) {
    redirect("/pricing?source=paper-portfolios");
  }

  // A null anyRuns means the lookup threw: every account shows the error state.
  // Four batched reads (was listAccounts + 3 per-account queries × 8).
  const [accounts, settleRuns, navs, anyRuns] = await Promise.all([
    listAccounts(),
    getLatestRunsBySlot(PAPER_ACCOUNTS, "settle"),
    getLatestNavByAccount(PAPER_ACCOUNTS),
    getLatestRunsAnySlot(PAPER_ACCOUNTS).catch((err) => {
      console.error("[paper] latest run lookup failed", err);
      return null;
    }),
  ]);
  const metricsByAccount = new Map<PaperAccount, AccountMetrics | null>();
  const latestNavByAccount = new Map<PaperAccount, NavPoint | null>();
  const latestRunByAccount = new Map<PaperAccount, LatestRunSummary | null>();
  for (const account of PAPER_ACCOUNTS) {
    metricsByAccount.set(account, (settleRuns.get(account)?.detail?.metrics as AccountMetrics | undefined) ?? null);
    latestNavByAccount.set(account, navs.get(account) ?? null);
    latestRunByAccount.set(account, anyRuns ? summarizeRun(anyRuns.get(account)) : RUN_LOOKUP_FAILED);
  }
  const initial = buildLeaderboardView(accounts, metricsByAccount, latestNavByAccount, latestRunByAccount);

  return (
    <main className="pp-page">
      <header className="pp-header">
        <Link href="/dashboard" className="pp-back">← Dashboard</Link>
        <h1>Council Paper Portfolios</h1>
        <p className="pp-sub">
          Eight simulated $10,000 accounts — one per AI council seat (T1, T2, RISK, MACRO,
          QUANT, CHAIR), plus two baselines (equal-weight and buy-and-hold) — trading a fixed,
          pre-chosen watchlist four times a trading day. No real money, no broker, no order ever
          leaves the database.
        </p>
      </header>

      <PaperPortfoliosClient initial={initial} />

      <DisclaimerFooter surface="paper" />
    </main>
  );
}
