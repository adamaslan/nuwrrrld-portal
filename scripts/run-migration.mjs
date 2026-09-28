/**
 * Apply a single migrations/*.sql file to the database in DATABASE_URL.
 *
 * Deliberately separate from scripts/db-migrate.mjs, which only ever applies
 * the idempotent `CREATE TABLE IF NOT EXISTS` schema and cannot express a
 * one-time data backfill or its rollback. This script runs exactly one named
 * file, once, so a migration and its rollback are both explicit, auditable
 * commands rather than something folded into every deploy's prebuild step.
 *
 *   node scripts/run-migration.mjs migrations/0001_paper_policy_v1_to_v2.up.sql
 *
 * DATABASE_URL selects the target — point it at a Neon branch connection
 * string to test, or at the prod connection string to apply for real. This
 * script does not know or care which one it is; that's the caller's
 * responsibility (see docs on the paper-policy-v2 migration for the required
 * branch-test-then-confirm sequence before ever pointing this at prod).
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { neon } from "@neondatabase/serverless";

const fileArg = process.argv[2];
if (!fileArg) {
  console.error("Usage: node scripts/run-migration.mjs <path-to-migration.sql>");
  process.exit(1);
}

if (!process.env.DATABASE_URL) {
  try {
    const envLocal = readFileSync(join(process.cwd(), ".env.local"), "utf8");
    for (const line of envLocal.split("\n")) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m && !process.env[m[1]]) {
        let val = m[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        process.env[m[1]] = val;
      }
    }
  } catch {
    // .env.local doesn't exist — process.env is the only source.
  }
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set — cannot run migration.");
  process.exit(1);
}

const migrationPath = resolve(fileArg);
const sqlText = readFileSync(migrationPath, "utf8");

// Print which host this is about to run against, without ever printing the
// full connection string (it carries the password).
const hostMatch = url.match(/@([^/]+)\//);
console.log(`Target host: ${hostMatch ? hostMatch[1] : "(unparsed)"}`);
console.log(`Applying: ${migrationPath}`);

const sql = neon(url);
await sql.query(sqlText);

console.log("Migration applied.");
