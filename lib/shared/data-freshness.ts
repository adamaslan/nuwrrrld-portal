// Pure freshness rule for any panel that shows data "through" a date.
// A panel states its source age; when that age exceeds the cadence the
// panel expects, it is marked stale. No clock is read here: the caller
// passes `today`, so the rule is deterministic and testable.

export type FreshnessState = "fresh" | "stale" | "unknown";

export type Freshness = {
  state: FreshnessState;
  /** Whole calendar days from asOf to today; null when either date is unusable. */
  ageDays: number | null;
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Parse YYYY-MM-DD as a UTC day number; null for anything else or an impossible date. */
export function dayNumber(iso: string | null | undefined): number | null {
  if (typeof iso !== "string" || !ISO_DAY.test(iso)) return null;
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  if (new Date(ms).toISOString().slice(0, 10) !== iso) return null;
  return Math.round(ms / 86_400_000);
}

/**
 * @param asOf      the date the panel's data runs through (YYYY-MM-DD) or null
 * @param today     the reader's current date (YYYY-MM-DD)
 * @param cadenceDays the largest calendar-day age the panel expects before it is stale
 */
export function freshnessOf(
  asOf: string | null | undefined,
  today: string | null | undefined,
  cadenceDays: number,
): Freshness {
  const a = dayNumber(asOf);
  const t = dayNumber(today);
  if (a == null || t == null || !Number.isFinite(cadenceDays) || cadenceDays < 0) {
    return { state: "unknown", ageDays: null };
  }
  const ageDays = t - a;
  // Data dated after "today" is a clock or input problem, not fresh data.
  if (ageDays < 0) return { state: "unknown", ageDays: null };
  return { state: ageDays > cadenceDays ? "stale" : "fresh", ageDays };
}
