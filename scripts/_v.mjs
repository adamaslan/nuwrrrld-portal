import { neon } from "@neondatabase/serverless";
import fs from "fs";
const sql = neon(fs.readFileSync(".env.local","utf8").split("\n").find(l=>l.startsWith("DATABASE_URL=")).slice(13).replace(/^"|"$/g,""));
console.table(await sql`select account, side, ticker, round(quantity::numeric,3) qty, round(fill_price::numeric,2) fill, round(notional::numeric,2) notional from paper_orders where created_at > now() - interval '15 minutes' order by account, side, ticker`);
console.table(await sql`select account, count(*) n from paper_positions group by 1 order by 1`);
