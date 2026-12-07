import { nyseSessionsBetween } from "@/lib/shared/nyse-calendar";

/**
 * One definition of "the ranked universe is stale", shared by `/api/health`,
 * `GET /api/pipeline/hydrate-universe?meta=freshness`, and (through that
 * endpoint) `scripts/check-card-freshness.mjs`.
 *
 * `sessionsBehind` counts NYSE sessions after the newest card's bar date
 * through today's New York date, holidays excluded and today included when it
 * is a session. One session behind is normal: today's bar lands after the
 * close. Two means a nightly hydration run was missed, so that is the alert
 * threshold — one missed run, not five (P04, 2026-10-21: the old endpoint
 * counted weekdays strictly between and alerted only above 3, so the
 * 2026-10-14 outage was still green on 2026-10-20).
 */
export const CARDS_STALE_SESSIONS = 2;

export interface CardFreshness {
  latestBarDate: string;
  sessionsBehind: number;
  threshold: number;
  stale: boolean;
}

/** Normalize a `bar_date` value (Date or ISO-ish string) to YYYY-MM-DD. */
export function toIsoDate(value: unknown): string | null {
  if (value == null) return null;
  const iso = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

/** Sessions the newest card is behind `todayIso` (both YYYY-MM-DD, New York dates). */
export function cardSessionsBehind(latestBarDate: string, todayIso: string): number {
  return nyseSessionsBetween(new Date(`${latestBarDate}T00:00:00Z`), new Date(`${todayIso}T00:00:00Z`));
}

export function cardFreshness(
  latestBarDate: string,
  todayIso: string,
  threshold: number = CARDS_STALE_SESSIONS,
): CardFreshness {
  const sessionsBehind = cardSessionsBehind(latestBarDate, todayIso);
  return { latestBarDate, sessionsBehind, threshold, stale: sessionsBehind >= threshold };
}
