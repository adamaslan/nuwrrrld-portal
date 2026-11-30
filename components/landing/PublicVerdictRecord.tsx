import Link from "next/link";
import { recentPublicVerdictRecord, type PublicVerdictRecordSummary } from "@/lib/council-db";

export function PublicVerdictRecordContent({ record }: { record: PublicVerdictRecordSummary | null }) {
  const latestDate = record?.latestAt
    ? new Date(record.latestAt).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : null;

  return (
    <section className="public-verdict-record" aria-labelledby="public-verdict-record-title">
      <div className="wrap">
        <div className="kicker">Public record · rolling 30 days</div>
        <h2 id="public-verdict-record-title">The calls are on the record.</h2>
        <p className="section-copy public-verdict-record-copy">
          This is a count of recorded council directions, not a win rate. Settled outcomes
          are not yet stored in this ledger.
        </p>

        {record ? (
          <>
            <div className="public-verdict-record-grid">
              <article><strong>{record.total}</strong><span>Calls recorded</span></article>
              <article><strong>{record.bullish}</strong><span>Bullish</span></article>
              <article><strong>{record.bearish}</strong><span>Bearish</span></article>
              <article><strong>{record.neutral}</strong><span>Neutral</span></article>
            </div>
            {record.latestTicker && (
              <p className="public-verdict-record-latest">
                Latest recorded call{latestDate ? ` · ${latestDate}` : ""}: {" "}
                <Link href={`/verdict/${encodeURIComponent(record.latestTicker)}`}>
                  ${record.latestTicker} verdict →
                </Link>
              </p>
            )}
          </>
        ) : (
          <p className="public-verdict-record-empty">
            No public ticker verdicts have been recorded in the last 30 days.
          </p>
        )}
      </div>
    </section>
  );
}

/** Public rolling view of recorded calls; deliberately makes no win-rate claim. */
export async function PublicVerdictRecord() {
  return <PublicVerdictRecordContent record={await recentPublicVerdictRecord()} />;
}
