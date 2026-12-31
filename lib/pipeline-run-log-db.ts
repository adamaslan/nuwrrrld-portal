/**
 * pipeline-run-log-db — one row per model-spending pipeline run; final
 * session aggregates can opt into replacement on retries.
 *
 * Unlike followed-tickers-db (the eval's system of record, where a failed write
 * is fatal), this table is pure observability: scripts/model-usage-report.mjs
 * reads it to build the dated markdown in docs/model-usage/, and nothing in a
 * request path ever reads it back. So `logPipelineRun` swallows and logs its
 * own errors — losing an audit row must never break a pipeline run.
 *
 * See lib/db/schema.sql `pipeline_run_log` for the column contract.
 */
import { randomUUID } from "node:crypto";
import sql from "@/lib/db";
import { deriveRunStatus } from "@/lib/shared/run-status";

export type PipelineName =
  | "followed-tickers"
  | "followed-tickers-select"
  | "followed-tickers-judge"
  | "precompute-ai"
  | "hydrate-universe"
  | "paper-portfolios"
  | "gcp3-signals"
  | "homebase-signals"
  | "signal-articles"
  | "litmus-54";

/** How a run's coverage broke down against what it expected to fill. */
export interface RunCoverage {
  expected: number;
  filled: number;
  /** Capped at 50 — enough to diagnose a miss without bloating the row. */
  missing?: string[];
  missingCount?: number;
  staleCount?: number;
}

/** How one unit of work resolved. `skip` = no model call was attempted. */
export type RunItemOutcome = "ok" | "empty" | "fail" | "skip";

export interface RunItem {
  /** ticker, comma-joined ticker batch, pick:horizon — whatever the pipeline's unit is. */
  subject: string;
  seat?: string;
  /** The model that actually served, or null when none did (skip / fail-before-response). */
  model: string | null;
  outcome: RunItemOutcome;
  latencyMs?: number;
  /** True when the seat's primary lost and a FREE_MODEL_CHAIN entry served instead. */
  fallback?: boolean;
}

export interface PerModelStats {
  calls: number;
  empty: number;
  fallbacks: number;
  avgLatencyMs: number | null;
}

export interface PipelineRunLog {
  pipeline: PipelineName;
  dryRun: boolean;
  session?: string | null;
  /** Replace the final aggregate for this pipeline/session on retries. Requires a session. */
  upsertSession?: boolean;
  itemsTotal: number;
  items: RunItem[];
  summary: Record<string, unknown>;
  /** Where the run executed. Optional so the three pre-existing callers keep compiling unchanged. */
  host?: "gha" | "modal" | "gcp" | "local" | null;
  /** Computed by lib/shared/run-status.ts. Optional for the same reason as `host`. */
  status?: "ok" | "degraded" | "partial" | "fail" | null;
  coverage?: RunCoverage | null;
}

/** Fold a flat item list into the per-model rollup stored in the `models` column. */
export function rollupModels(items: RunItem[]): Record<string, PerModelStats> {
  const acc: Record<string, PerModelStats & { _latencySum: number; _latencyN: number }> = {};
  for (const it of items) {
    if (!it.model) continue;
    const m = (acc[it.model] ??= {
      calls: 0,
      empty: 0,
      fallbacks: 0,
      avgLatencyMs: null,
      _latencySum: 0,
      _latencyN: 0,
    });
    m.calls += 1;
    if (it.outcome === "empty") m.empty += 1;
    if (it.fallback) m.fallbacks += 1;
    if (typeof it.latencyMs === "number") {
      m._latencySum += it.latencyMs;
      m._latencyN += 1;
    }
  }
  const out: Record<string, PerModelStats> = {};
  for (const [model, m] of Object.entries(acc)) {
    out[model] = {
      calls: m.calls,
      empty: m.empty,
      fallbacks: m.fallbacks,
      avgLatencyMs: m._latencyN > 0 ? Math.round(m._latencySum / m._latencyN) : null,
    };
  }
  return out;
}

/**
 * Persist one pipeline run. Best-effort: never throws, returns whether the row
 * was written so a caller can note it in its response `meta` if it wants.
 */
export async function logPipelineRun(run: PipelineRunLog): Promise<boolean> {
  const models = rollupModels(run.items);
  const itemsAi = run.items.filter((it) => it.model != null).length;
  // Never write a null status: a caller that did not compute one gets it
  // derived from its item outcomes.
  const status = run.status ?? deriveRunStatus(run.items);
  try {
    if (run.upsertSession) {
      if (!run.session?.trim()) throw new Error("Session upsert requires a non-empty session");
      // Take the lock in a separate statement: at READ COMMITTED the write's
      // snapshot then includes the preceding writer's committed aggregate.
      await sql.transaction((tx) => [
        tx`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([run.pipeline, run.session])}, 0))`,
        tx`
          WITH updated AS (
            UPDATE pipeline_run_log
            SET dry_run = ${run.dryRun}, items_total = ${run.itemsTotal},
                items_ai = ${itemsAi}, models = ${JSON.stringify(models)}::jsonb,
                items = ${JSON.stringify(run.items)}::jsonb,
                summary = ${JSON.stringify(run.summary)}::jsonb,
                host = ${run.host ?? null}, status = ${status},
                coverage = ${JSON.stringify(run.coverage ?? {})}::jsonb
            WHERE pipeline = ${run.pipeline} AND session = ${run.session}
            RETURNING id
          )
          INSERT INTO pipeline_run_log
            (id, pipeline, dry_run, session, items_total, items_ai, models, items, summary,
             host, status, coverage)
          SELECT ${randomUUID()}, ${run.pipeline}, ${run.dryRun}, ${run.session},
                 ${run.itemsTotal}, ${itemsAi}, ${JSON.stringify(models)}::jsonb,
                 ${JSON.stringify(run.items)}::jsonb, ${JSON.stringify(run.summary)}::jsonb,
                 ${run.host ?? null}, ${status}, ${JSON.stringify(run.coverage ?? {})}::jsonb
          WHERE NOT EXISTS (SELECT 1 FROM updated)
        `,
      ], { isolationLevel: "ReadCommitted" });
      return true;
    }
    // Generate the id application-side rather than leaning on the column
    // default. Postgres has `DEFAULT gen_random_uuid()`, but the generated
    // SQLite schema (lib/db/schema.sqlite.sql, used by the backup/parity path)
    // has no default on `id TEXT PRIMARY KEY` — an omitted id there stores NULL.
    await sql`
      INSERT INTO pipeline_run_log
        (id, pipeline, dry_run, session, items_total, items_ai, models, items, summary,
         host, status, coverage)
      VALUES (
        ${randomUUID()},
        ${run.pipeline},
        ${run.dryRun},
        ${run.session ?? null},
        ${run.itemsTotal},
        ${itemsAi},
        ${JSON.stringify(models)},
        ${JSON.stringify(run.items)},
        ${JSON.stringify(run.summary)},
        ${run.host ?? null},
        ${status},
        ${JSON.stringify(run.coverage ?? {})}
      )
    `;
    return true;
  } catch (err) {
    console.warn(
      `[pipeline-run-log] insert failed for ${run.pipeline} (non-fatal): ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    return false;
  }
}

// ── read side ───────────────────────────────────────────────────────────────
// The table was write-only for a long time: only scripts/model-usage-report.mjs
// and scripts/pipeline-run-report.mjs read it, both over their own direct
// connection. /dashboard/nulogdash/pipelines is the first *request path* reader,
// so unlike `logPipelineRun` these throw — a dashboard that silently renders
// "no runs" when the query failed is worse than one that errors.

/** One `pipeline_run_log` row as stored, with the jsonb columns parsed. */
export interface PipelineRunRow {
  id: string;
  pipeline: PipelineName;
  runAt: string;
  dryRun: boolean;
  session: string | null;
  itemsTotal: number;
  itemsAi: number;
  models: Record<string, PerModelStats>;
  /** Full per-item array. Empty on the runs list, which reads `outcomes` instead. */
  items: RunItem[];
  /** Per-outcome counts. Computed in SQL on the list, from `items` on one run. */
  outcomes: Record<RunItemOutcome, number>;
  summary: Record<string, unknown>;
  host: string | null;
  status: string | null;
  coverage: RunCoverage | Record<string, never>;
}

/** `models`/`items`/`summary` come back as objects from Postgres (jsonb) but as
 * strings from the SQLite parity path, so normalise both. */
function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function toRow(r: Record<string, unknown>): PipelineRunRow {
  const items = parseJson<RunItem[]>(r.items, []);
  // Older/parity writers may store an array as a JSON string. Only those
  // exceptional rows transfer their payload; normal jsonb arrays stay compact.
  const legacyItems = parseJson<unknown>(r.legacy_items, []);
  const legacyOutcomes = Array.isArray(legacyItems)
    ? summarizeOutcomes(legacyItems.filter(
        (item): item is RunItem => item != null && typeof item === "object",
      ))
    : { ok: 0, empty: 0, fail: 0, skip: 0 };
  return {
    id: String(r.id),
    pipeline: r.pipeline as PipelineName,
    runAt: r.run_at instanceof Date ? r.run_at.toISOString() : String(r.run_at),
    dryRun: Boolean(r.dry_run),
    session: (r.session as string | null) ?? null,
    itemsTotal: Number(r.items_total ?? 0),
    itemsAi: Number(r.items_ai ?? 0),
    models: parseJson<Record<string, PerModelStats>>(r.models, {}),
    items,
    outcomes:
      r.legacy_items != null
        ? legacyOutcomes
        : r.outcome_counts === undefined
          ? summarizeOutcomes(items)
          : outcomesFromCounts(r.outcome_counts),
    summary: parseJson<Record<string, unknown>>(r.summary, {}),
    host: (r.host as string | null) ?? null,
    status: (r.status as string | null) ?? null,
    coverage: parseJson<RunCoverage | Record<string, never>>(r.coverage, {}),
  };
}

/** Most recent runs across all three pipelines, newest first.
 *  Does not transfer each run's `items` array: the list only shows outcome
 *  counts, which are counted in SQL. Errors propagate; they are not an empty list. */
export async function listPipelineRuns(limit = 50): Promise<PipelineRunRow[]> {
  // Clamped because `limit` is reachable from a query string; an unbounded
  // value would let one request pull the whole audit table into memory.
  const n = Math.min(Math.max(Math.trunc(limit) || 0, 1), 200);
  const rows = (await sql`
    SELECT id, pipeline, run_at, dry_run, session, items_total, items_ai, models, summary,
           host, status, coverage,
           CASE WHEN jsonb_typeof(items) = 'string'
                THEN items #>> '{}' ELSE NULL END AS legacy_items,
           (SELECT jsonb_object_agg(o.outcome, o.n)
              FROM (SELECT it->>'outcome' AS outcome, count(*)::int AS n
                      FROM jsonb_array_elements(
                             CASE WHEN jsonb_typeof(items) = 'array' THEN items ELSE '[]'::jsonb END
                           ) AS it
                     WHERE jsonb_typeof(it) = 'object' AND it->>'outcome' IS NOT NULL
                     GROUP BY 1) o) AS outcome_counts
    FROM pipeline_run_log ORDER BY run_at DESC LIMIT ${n}
  `) as Record<string, unknown>[];
  return rows.map(toRow);
}

/** The newest run of every pipeline that has ever logged one, for the status
 *  cards. Separate from `listPipelineRuns` because a page of recent runs says
 *  nothing about a pipeline whose last run is older than that page. Same
 *  projection as the list: `items` stays in the database. The rows are picked
 *  in a subquery so outcomes are counted for those only, not the whole table. */
export async function listLatestPipelineRuns(): Promise<PipelineRunRow[]> {
  const rows = (await sql`
    SELECT id, pipeline, run_at, dry_run, session, items_total, items_ai, models, summary,
           host, status, coverage,
           CASE WHEN jsonb_typeof(items) = 'string'
                THEN items #>> '{}' ELSE NULL END AS legacy_items,
           (SELECT jsonb_object_agg(o.outcome, o.n)
              FROM (SELECT it->>'outcome' AS outcome, count(*)::int AS n
                      FROM jsonb_array_elements(
                             CASE WHEN jsonb_typeof(items) = 'array' THEN items ELSE '[]'::jsonb END
                           ) AS it
                     WHERE jsonb_typeof(it) = 'object' AND it->>'outcome' IS NOT NULL
                     GROUP BY 1) o) AS outcome_counts
    FROM (SELECT DISTINCT ON (pipeline) * FROM pipeline_run_log
           ORDER BY pipeline, run_at DESC) AS latest
  `) as Record<string, unknown>[];
  return rows.map(toRow);
}

/** One run by id, or null if there is no such row. */
export async function getPipelineRun(id: string): Promise<PipelineRunRow | null> {
  // Guard the cast: a non-uuid id makes Postgres raise 22P02 rather than
  // returning zero rows, which would surface as a 500 on a mistyped URL.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const rows = (await sql`
    SELECT id, pipeline, run_at, dry_run, session, items_total, items_ai, models, items, summary,
           host, status, coverage
    FROM pipeline_run_log WHERE id = ${id}
  `) as Record<string, unknown>[];
  return rows[0] ? toRow(rows[0]) : null;
}

/** Fold a run's items into outcome counts — the summary cards' source. */
export function summarizeOutcomes(items: RunItem[]): Record<RunItemOutcome, number> {
  const acc: Record<RunItemOutcome, number> = { ok: 0, empty: 0, fail: 0, skip: 0 };
  for (const it of items) {
    if (it.outcome in acc) acc[it.outcome] += 1;
  }
  return acc;
}

/** Outcome counts from the SQL `jsonb_object_agg` payload (a string on the
 *  SQLite parity path). Unknown keys are dropped and a missing outcome is zero,
 *  so the result matches `summarizeOutcomes` on the same items. */
export function outcomesFromCounts(raw: unknown): Record<RunItemOutcome, number> {
  const counts = parseJson<unknown>(raw, null);
  const acc: Record<RunItemOutcome, number> = { ok: 0, empty: 0, fail: 0, skip: 0 };
  if (counts == null || typeof counts !== "object" || Array.isArray(counts)) return acc;
  for (const key of Object.keys(acc) as RunItemOutcome[]) {
    const n = Number((counts as Record<string, unknown>)[key] ?? 0);
    acc[key] = Number.isFinite(n) ? n : 0;
  }
  return acc;
}
