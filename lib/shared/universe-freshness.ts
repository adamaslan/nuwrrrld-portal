/**
 * universe-freshness — pure classification of how current the universe data
 * is (docs/NUAI-SIGNALS-01-full-universe-plan.md). Shared by the universe
 * page policy and the publication gate, so "stale", "partial" and "missing"
 * mean the same thing in both.
 *
 * Nothing here does I/O.
 */

/** What the page should say about the data it is showing. */
export type UniverseDataState =
  /** No rows at all: the aggregate has never been written. */
  | "missing"
  /** The newest session is older than the allowed age. */
  | "stale"
  /** The newest run finished only part of the universe. Its numbers are shown, labelled. */
  | "partial"
  /** Newest session is within the allowed age and the run completed. */
  | "fresh";

export const UNIVERSE_DATA_LABEL: Record<UniverseDataState, string> = {
  missing: "No universe data has been written yet.",
  stale: "The newest universe data is outside the allowed date range.",
  partial: "The newest run covered only part of the universe. Counts are partial.",
  fresh: "Universe data is current.",
};

/** Default allowed age, in calendar days. A weekend-spanning run is still fresh on Monday. */
export const DEFAULT_MAX_AGE_DAYS = 3;

export interface UniverseFreshnessInput {
  /** Newest session date in the aggregate (YYYY-MM-DD), or null when there are no rows. */
  latestBarDate: string | null;
  /** True when the newest run recorded fewer symbols than it attempted. */
  runPartial: boolean;
  now: Date;
  maxAgeDays?: number;
}

export interface UniverseFreshness {
  state: UniverseDataState;
  /** Whole calendar days since `latestBarDate`, or null when unknown. */
  ageDays: number | null;
}

/**
 * Whole UTC calendar days from `barDate` (YYYY-MM-DD) to the UTC day of `now`,
 * negative for a future session. Null for an invalid day or clock. Shared by universeFreshness
 * and the publication gate's per-row check.
 */
export function calendarAgeDays(barDate: string, now: Date): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(barDate) || !Number.isFinite(now.getTime())) return null;
  const d = new Date(`${barDate}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== barDate) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.floor((today - d.getTime()) / 86_400_000);
}

/**
 * Classify the universe data. Order matters: no rows is `missing` before any
 * age check; `stale` wins over `partial` because a stale partial run is the
 * more urgent thing to say.
 */
export function universeFreshness(input: UniverseFreshnessInput): UniverseFreshness {
  if (input.latestBarDate === null) return { state: "missing", ageDays: null };
  const ageDays = calendarAgeDays(input.latestBarDate, input.now);
  if (ageDays === null) return { state: "missing", ageDays: null };
  const maxAge = input.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  if (ageDays < 0) return { state: "stale", ageDays: null };
  if (ageDays > maxAge) return { state: "stale", ageDays };
  if (input.runPartial) return { state: "partial", ageDays };
  return { state: "fresh", ageDays };
}

/** One pipeline_run_log row for a run, reduced to the two fields completeness reads. */
export interface RunLogRow {
  /** True only on the final post, where the run sets `summary.complete`. */
  complete: boolean;
  /** The `status` column from lib/shared/run-status.ts, or null when none was recorded. */
  status: string | null;
}

export type RunCompleteness = "complete" | "partial";

/**
 * Classify one universe run from its run-log rows. Fails closed: a run counts
 * as complete only when a final post was logged with status `ok` or `degraded`.
 * A run with no final row (a crashed host, a killed job, or a host that never
 * sends the final post) is partial.
 */
export function classifyRunCompleteness(rows: readonly RunLogRow[]): RunCompleteness {
  const final = rows.find((r) => r.complete);
  if (!final) return "partial";
  return final.status === "ok" || final.status === "degraded" ? "complete" : "partial";
}
