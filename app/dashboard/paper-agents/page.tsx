import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { hasEntitlement } from "@/lib/subscription";
import type { SubscriptionStatus } from "@/lib/subscription";
import { resolveTier } from "@/lib/subscription-admin";
import { getAccount, getPositions, listOrders, type Account, type OrderRow, type Position } from "@/lib/paper-db";
import {
  ACCOUNT_SEAT,
  PAPER_ACCOUNTS,
  PAPER_POLICY,
  isTradingAccount,
  type TradingAccount,
} from "@/lib/shared/paper-policy";
import DisclaimerFooter from "@/components/DisclaimerFooter";
import "../council/portfolios/paper-portfolios.css";

export const metadata: Metadata = {
  title: "Paper Agents · NuWrrrld Financial",
  description:
    "The six paper-trading agents, one per AI council seat: their current holdings and recent orders, decided from the prior session's close.",
};

// Same entitlement as the council portfolios page — both surface the app's
// own paper track record, so they share one gate.
const REQUIRED_ENTITLEMENT = "pro_signals" as const;

interface AgentView {
  account: TradingAccount;
  dbAccount: Account | null;
  positions: Position[];
  orders: OrderRow[];
}

async function loadAgent(account: TradingAccount): Promise<AgentView> {
  const [dbAccount, positions, orders] = await Promise.all([
    getAccount(account),
    getPositions(account),
    listOrders(account, 5),
  ]);
  return { account, dbAccount, positions, orders };
}

export default async function PaperAgentsPage() {
  const { userId } = await auth();
  if (!userId) redirect("/sign-in?redirect_url=/dashboard/paper-agents");

  const user = await currentUser();
  const status = (user?.publicMetadata?.subscription_status as SubscriptionStatus) ?? "free";
  const tier = resolveTier(status, user);

  if (!hasEntitlement(REQUIRED_ENTITLEMENT, tier)) {
    redirect("/pricing?source=paper-agents");
  }

  const agents = await Promise.all(PAPER_ACCOUNTS.filter(isTradingAccount).map(loadAgent));

  return (
    <main className="pp-page">
      <header className="pp-header">
        <Link href="/dashboard" className="pp-back">← Dashboard</Link>
        <h1>Paper Agents</h1>
        <p className="pp-sub">
          Six simulated agents, one per council seat. Each slot decides from the last
          completed close, so every order below was placed on yesterday&apos;s price. No real
          money, no broker, no order ever leaves the database.
        </p>
      </header>

      {agents.map((agent) => (
        <AgentCard key={agent.account} agent={agent} />
      ))}

      <DisclaimerFooter surface="paper" />
    </main>
  );
}

function AgentCard({ agent }: { agent: AgentView }) {
  const { account, dbAccount, positions, orders } = agent;
  const policy = PAPER_POLICY[account];
  const seat = ACCOUNT_SEAT[account];

  return (
    <section className="pp-agent" aria-labelledby={`agent-${account}`}>
      <h2 id={`agent-${account}`}>
        {dbAccount?.label ?? account.toUpperCase()} <span className="pp-seat">{seat}</span>
      </h2>
      {!dbAccount && <p className="pp-sub">No account row yet — seed paper_accounts first.</p>}
      {dbAccount && (
        <p className="pp-sub">
          Cash ${dbAccount.cash.toFixed(2)} · {positions.length} open ·{" "}
          Buy ≥ {policy.buyThreshold} · Sell ≤ {policy.sellThreshold} · policy {dbAccount.policyVersion}
        </p>
      )}

      <h3>Holdings</h3>
      {positions.length === 0 ? (
        <p className="pp-sub">No open positions.</p>
      ) : (
        <table>
          <thead>
            <tr><th>Ticker</th><th>Qty</th><th>Avg cost</th><th>Runs held</th></tr>
          </thead>
          <tbody>
            {positions.map((p) => (
              <tr key={p.ticker}>
                <td>{p.ticker}</td>
                <td>{p.quantity.toFixed(4)}</td>
                <td>${p.avgCost.toFixed(2)}</td>
                <td>{p.runsHeld}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3>Recent orders</h3>
      {orders.length === 0 ? (
        <p className="pp-sub">No orders yet.</p>
      ) : (
        <table>
          <thead>
            <tr><th>When</th><th>Side</th><th>Ticker</th><th>Qty</th><th>Price</th><th>Reason</th></tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td>{o.createdAt.slice(0, 10)}</td>
                <td>{o.side}</td>
                <td>{o.ticker}</td>
                <td>{o.quantity.toFixed(4)}</td>
                <td>${o.fillPrice.toFixed(2)}</td>
                <td>{o.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
