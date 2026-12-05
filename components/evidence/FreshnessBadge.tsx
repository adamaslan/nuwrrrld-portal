import { freshnessOf } from "@/lib/shared/data-freshness";

/**
 * Shows the date a panel's data runs through, and marks it stale when that
 * date is older than the panel's cadence. Fails closed: with no usable date
 * or no reader date yet, it says the age is unknown rather than implying
 * freshness.
 */
export function FreshnessBadge({
  asOf,
  today,
  cadenceDays,
}: {
  asOf: string | null | undefined;
  /** Reader's date; pass null until mounted so server and client render alike. */
  today: string | null;
  cadenceDays: number;
}) {
  if (asOf == null) return <span className="ft-asof ft-asof--unknown">no data date</span>;
  const { state, ageDays } = freshnessOf(asOf, today, cadenceDays);
  if (state === "stale") {
    return (
      <span className="ft-asof">
        through {asOf}{" "}
        <span className="ft-stale-badge" role="status">
          stale · {ageDays} days old
        </span>
      </span>
    );
  }
  return <span className="ft-asof">through {asOf}</span>;
}
