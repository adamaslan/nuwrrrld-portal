/**
 * universe-runs-db — read-only completeness of the universe runs a page shows.
 *
 * Reads the `hydrate-universe` rows in pipeline_run_log (lib/db/schema.sql). The
 * classification itself is pure and lives in lib/shared/universe-freshness.ts.
 * Nothing here writes.
 */
import sql from "@/lib/db";
import {
  classifyRunCompleteness,
  type RunCompleteness,
  type RunLogRow,
} from "@/lib/shared/universe-freshness";

/**
 * Completeness of each run, keyed by run id. A run id with no rows is partial,
 * because nothing shows it finished. Throws on a database error; the caller
 * decides how to fail.
 */
export async function runCompleteness(runIds: readonly string[]): Promise<Map<string, RunCompleteness>> {
  const out = new Map<string, RunCompleteness>();
  const ids = [...new Set(runIds)];
  // One query per run: lineage shows a handful of runs at most, and this avoids
  // binding an array parameter.
  const perRun = await Promise.all(
    ids.map(async (id) => {
      const rows = (await sql`
        SELECT status, (summary->>'complete') = 'true' AS complete
        FROM pipeline_run_log
        WHERE pipeline = 'hydrate-universe' AND session = ${id}
      `) as { status: string | null; complete: boolean }[];
      const logged: RunLogRow[] = rows.map((r) => ({ complete: r.complete === true, status: r.status }));
      return [id, classifyRunCompleteness(logged)] as const;
    }),
  );
  for (const [id, state] of perRun) out.set(id, state);
  return out;
}
