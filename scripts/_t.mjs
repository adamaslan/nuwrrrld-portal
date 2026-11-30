import { neon } from "@neondatabase/serverless";
import fs from "fs";
const sql = neon(fs.readFileSync(".env.local","utf8").split("\n").find(l=>l.startsWith("DATABASE_URL=")).slice(13).replace(/^"|"$/g,""));
for (const r of await sql`select account, slot, candidates_n, orders_n, policy_version, detail, started_at from paper_runs where trade_date='2026-10-12' and account in ('t1','quant','risk') order by slot, account`) {
  const d = r.detail ?? {}; const st = d.stale_prices;
  console.log(r.account, r.slot, "cands", r.candidates_n, "orders", r.orders_n, r.started_at.toISOString(), "late", d.late, "stale", st?.length, "turnover", d.turnoverUsed, "mismatch", d.policy_version_mismatch);
}
console.table(await sql`select min(traded_at) mn, max(traded_at) mx, count(*) n from live_prices`);
console.table(await sql`select bar_date::date, count(*) n, max(score) mx, count(*) filter (where score>=45) ge45 from ticker_cards group by 1 order by 1 desc limit 3`);
console.table(await sql`select account, cash::numeric(12,2) cash, policy_version from paper_accounts order by 1`);
console.table(await sql`select account, count(*) n, max(runs_held) maxheld from paper_positions group by 1 order by 1`);
