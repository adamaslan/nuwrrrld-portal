/**
 * publication-gate — pure decision on whether universe card rows may feed LLM
 * synthesis (R1, docs/nuai-signals-01-remaining-todo.md §1).
 *
 * The gate reuses universeFreshness, so "stale", "partial" and "missing" mean
 * the same thing on the page and in the gate. It adds two rules the page does
 * not need: each row's barDate must be a valid YYYY-MM-DD date no older than the
 * allowed age, and every row must name the producer run that wrote it. A card
 * with no run id cannot be traced back, so it must not be turned into published
 * prose.
 *
 * Nothing here does I/O. The caller loads the rows and the aggregate state,
 * then asks this module whether synthesis may run.
 */
import {
  calendarAgeDays,
  DEFAULT_MAX_AGE_DAYS,
  universeFreshness,
  type UniverseFreshnessInput,
} from "./universe-freshness";

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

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
  /** The newest session, or any row's session, is older than the allowed age or is not a valid date. */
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

/** True when the row's date is malformed, or is older than `maxAge` UTC calendar days. */
function isStaleRow(row: GateRow, now: Date, maxAge: number): boolean {
  if (!isCalendarDate(row.barDate)) return true;
  const age = calendarAgeDays(row.barDate, now);
  return age === null || age > maxAge;
}

/** YYYY-MM-DD that names a real calendar day (rejects e.g. 2026-02-31). */
function isCalendarDate(value: string): boolean {
  if (!CALENDAR_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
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
  const maxAge = input.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  if (input.rows.some((row) => isStaleRow(row, input.now, maxAge))) {
    return { allowed: false, reason: "stale" };
  }
  if (input.rows.some((row) => !row.sourceRunId)) {
    return { allowed: false, reason: "unattributed" };
  }
  return { allowed: true, reason: "ok" };
}
