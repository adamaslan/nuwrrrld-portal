// READ-ONLY dry run: plan each trading bot's trades against Alpaca closes for CLOSE_DATE.
// Writes nothing. Uses the repo's own query + pure planner functions.
import fs from "fs";
for (const l of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
}
const CLOSE_DATE = process.env.CLOSE_DATE ?? "2026-10-05";

async function main() {
  const db = await import("../lib/paper-db");
  const core = await import("../lib/shared/paper-engine-core");
  const pol = await import("../lib/shared/paper-policy");
  const { buildTieBreak } = await import("../lib/shared/paper-persona");
  const { latestCardBarDate } = await import("../lib/ticker-cards-db");
  const { toAlpacaSymbol } = await import("../lib/alpaca-latest-price");
  const { ALPACA_FEED } = await import("../lib/shared/hydration-constants");

  const barDate = await latestCardBarDate();
  const accounts = await db.listAccounts();
  const tickers = new Set<string>();
  for (const a of pol.TRADING_ACCOUNTS) {
    for (const w of await db.listActiveWatchlist(a)) tickers.add(w.ticker);
    for (const p of await db.getPositions(a)) tickers.add(p.ticker);
  }

  // Alpaca daily-bar close for CLOSE_DATE
  const closes = new Map<string, number>();
  const list = [...tickers];
  for (let i = 0; i < list.length; i += 50) {
    const chunk = list.slice(i, i + 50);
    const url = new URL("https://data.alpaca.markets/v2/stocks/bars");
    url.searchParams.set("symbols", chunk.map(toAlpacaSymbol).join(","));
    url.searchParams.set("timeframe", "1Day");
    url.searchParams.set("start", `${CLOSE_DATE}T00:00:00-04:00`);
    url.searchParams.set("end", `${CLOSE_DATE}T23:59:59-04:00`);
    url.searchParams.set("adjustment", "split");
    url.searchParams.set("feed", ALPACA_FEED);
    const r = await fetch(url, {
      headers: {
        "APCA-API-KEY-ID": process.env.ALPACA_API_KEY!,
        "APCA-API-SECRET-KEY": process.env.ALPACA_API_SECRET!,
      },
    });
    if (!r.ok) throw new Error(`alpaca bars ${r.status}`);
    const j = (await r.json()) as { bars: Record<string, { c: number }[]> };
    for (const t of chunk) {
      const b = j.bars?.[toAlpacaSymbol(t)];
      if (b?.length) closes.set(t, b[b.length - 1].c);
    }
  }
  console.log(`bar_date(cards)=${barDate} feed=${ALPACA_FEED} closes=${closes.size}/${list.length}`);
  const prices = Object.fromEntries(closes);

  const results: Record<string, { orders: any[]; nav: number }> = {};
  const planFor = async (acct: (typeof pol.TRADING_ACCOUNTS)[number]) => {
    const policy = pol.policyFor(acct)!;
    const dbA = accounts.find((x) => x.account === acct)!;
    const positions = await db.getPositions(acct);
    const watch = new Set((await db.listActiveWatchlist(acct)).map((w) => w.ticker));
    const horizons = policy.cardHorizon === "both" ? (["t1", "t2"] as const) : ([policy.cardHorizon] as const);
    const rows = await db.getScreenCandidates(acct, [...horizons] as any, policy.dataQualityGate, barDate!);
    const best = new Map<string, any>();
    for (const r of rows) {
      const c = best.get(r.ticker);
      if (!c || r.score > c.score) best.set(r.ticker, { ticker: r.ticker, score: r.score, dataQuality: r.dataQuality, tokens: r.tokens });
    }
    const candidates = [...best.values()];
    const marked = positions.map((p) => ({
      ticker: p.ticker, quantity: p.quantity, avgCost: p.avgCost, runsHeld: p.runsHeld + 1,
      highWater: Math.max(p.highWater, prices[p.ticker] ?? p.avgCost),
    }));
    const nav = dbA.cash + marked.reduce((s, p) => s + p.quantity * (prices[p.ticker] ?? p.avgCost), 0);
    let plan;
    if (acct === "chair") {
      plan = { orders: [], turnoverUsed: 0 } as any; // filled after siblings
      return { policy, nav, marked, watch, dbA, candidates, plan };
    }
    plan = core.planRun({
      policy, nav, cash: dbA.cash, positions: marked, candidates, activeWatchlist: watch, prices,
      tieBreak: buildTieBreak(acct as any, candidates), tieBreakSeed: CLOSE_DATE,
    });
    return { policy, nav, marked, watch, dbA, candidates, plan };
  };

  const ctx: Record<string, Awaited<ReturnType<typeof planFor>>> = {};
  for (const a of pol.TRADING_ACCOUNTS) ctx[a] = await planFor(a);

  // CHAIR: consensus of the five siblings' proposed orders
  const buy = new Map<string, number>(), sell = new Map<string, number>();
  const siblings = pol.TRADING_ACCOUNTS.filter((a) => a !== "chair");
  for (const a of siblings) for (const o of ctx[a].plan.orders) (o.side === "buy" ? buy : sell).set(o.ticker, ((o.side === "buy" ? buy : sell).get(o.ticker) ?? 0) + 1);
  const votes = [...new Set([...buy.keys(), ...sell.keys()])].map((t) => ({ ticker: t, buyVotes: buy.get(t) ?? 0, sellVotes: sell.get(t) ?? 0, totalSeats: siblings.length }));
  const c = ctx.chair;
  c.plan = core.planChairConsensus(c.policy, c.nav, c.dbA.cash, c.marked, votes, c.watch, prices);

  for (const a of pol.TRADING_ACCOUNTS) {
    const x = ctx[a];
    const avg = new Map(x.marked.map((p) => [p.ticker, p.avgCost]));
    const filled = core.fillOrders(x.plan.orders, avg);
    const top = [...x.candidates].sort((p, q) => q.score - p.score).slice(0, 3).map((t) => `${t.ticker}:${t.score}`).join(" ");
    console.log(`\n== ${a}  nav=${x.nav.toFixed(2)} cash=${x.dbA.cash.toFixed(2)} cands=${x.candidates.length} buyThr=${x.policy.buyThreshold} top=${top}`);
    for (const o of filled) console.log(`  ${o.side.padEnd(4)} ${o.ticker.padEnd(6)} qty=${o.quantity.toFixed(4)} ref=${o.refPrice} fill=${o.fillPrice.toFixed(4)} notional=${o.notional.toFixed(2)} reason=${(o as any).reason}`);
    if (!filled.length) console.log("  (no orders)");
    results[a] = { orders: filled, nav: x.nav };
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
