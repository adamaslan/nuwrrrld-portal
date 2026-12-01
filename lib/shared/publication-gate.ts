/**
 * publication-gate — pure decision on whether universe card rows may feed LLM
 * synthesis (R1, docs/nuai-signals-01-remaining-todo.md §1).
 *
 * The gate reuses universeFreshness, so "stale", "partial" and "missing" mean
 * the same thing on the page and in the gate. It adds one rule the page does
 * not need: every row must name the producer run that wrote it. A card with
 * no run id cannot be traced back, so it must not be turned into published
 * prose.
 *
 * Nothing here does I/O. The caller loads the rows and the aggregate state,
 * then asks this module whether synthesis may run.
 */
import { universeFreshness, type UniverseFreshnessInput } from "./universe-freshness";

/** The two row fields the gate reads. Structurally compatible with `UniverseGraphRow`. */
interface GateRow {
  /** Session the card describes (YYYY-MM-DD). */
  barDate: string;
  /** Producer run that wrote the card. Null or absent when it predates run ids. */
  sourceRunId?: string | null;
}

export type PublicationGateReason =
  /** Every check passed. */
  | "ok"
  /** No rows: nothing to synthesize from. */
  | "missing"
  /** The newest session is older than the allowed age. */
  | "stale"
  /** The newest run covered only part of the universe. */
  | "partial"
  /** At least one row has no producer run id, so it cannot be traced. */
  | "unattributed";

export interface PublicationGateInput extends Omit<UniverseFreshnessInput, "latestBarDate"> {
  /** Rows the synthesis would read. */
  rows: readonly GateRow[];
  /** Newest session date (YYYY-MM-DD), or null when there are no rows. */
  latestBarDate: string | null;
}

export interface PublicationGateResult {
  allowed: boolean;
  reason: PublicationGateReason;
}

/**
 * Allow synthesis only for fresh, complete, fully attributed rows. The checks
 * run in the order the page reports them, so the reason names the first
 * problem a reader would see.
 */
export function publicationGate(input: PublicationGateInput): PublicationGateResult {
  const freshness = universeFreshness({
    latestBarDate: input.latestBarDate,
    runPartial: input.runPartial,
    now: input.now,
    maxAgeDays: input.maxAgeDays,
  });
  if (freshness.state === "missing") return { allowed: false, reason: "missing" };
  if (freshness.state === "stale") return { allowed: false, reason: "stale" };
  if (freshness.state === "partial") return { allowed: false, reason: "partial" };
  if (input.rows.some((row) => !row.sourceRunId)) {
    return { allowed: false, reason: "unattributed" };
  }
  return { allowed: true, reason: "ok" };
}
