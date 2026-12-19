import type { Metadata } from "next";
import Link from "next/link";
import { StateNotice, ActionTimeline, ScoreHeatmap, ScoreHistogram } from "@/components/universe/UniverseCharts";
import { topCardsOrThrow, type RankedCard } from "@/lib/ticker-cards-db";
import { runCompleteness } from "@/lib/universe-runs-db";
import {
  dailyActionCounts,
  heatmapCells,
  runLineage,
  scoreDistribution,
  universeFreshness,
  type UniverseGraphRow,
} from "@/lib/shared/universe-graph-policy";
import "../scans.css";

/** Read at request time: the cards change nightly, and a build-time snapshot would show a stale universe as current. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Universe graphs",
  description: "Action counts, score bands and a per-ticker heatmap for the stock universe, with data date and source.",
  robots: { index: false, follow: true },
};

const SOURCE = "ticker_cards, 1-day horizon, quality-filtered";

export default async function UniverseGraphsPage() {
  let cards: RankedCard[];
  try {
    cards = await topCardsOrThrow("t1", 500, "stock");
  } catch (err) {
    console.error(`[universe] card read failed: ${err instanceof Error ? err.message : String(err)}`);
    return (
      <main className="ev-page">
        <p><Link href="/scans">← All scans</Link></p>
        <h1>Universe graphs</h1>
        <p>Universe data is temporarily unavailable.</p>
      </main>
    );
  }
  const rows: UniverseGraphRow[] = cards.map((c) => ({
    ticker: c.ticker,
    universe: c.universe,
    action: c.action,
    score: c.score,
    barDate: c.barDate,
    sourceRunId: c.sourceRunId,
  }));
  // Freshness comes from the rows on screen, so the banner cannot describe a newer universe than the one shown.
  const latest = rows.reduce<string | null>((max, r) => (max === null || r.barDate > max ? r.barDate : max), null);
  const lineage = runLineage(rows);
  // A run is partial unless its final post was logged complete. Cards with no run id
  // cannot be shown to come from a finished run, so they count as partial too. If the
  // run-log read fails, the page fails closed and labels the data partial.
  let runPartial = lineage.unattributed > 0;
  try {
    const states = await runCompleteness(lineage.runIds);
    if ([...states.values()].some((s) => s === "partial")) runPartial = true;
  } catch (err) {
    runPartial = true;
    console.error(`[universe] run completeness read failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const freshness = universeFreshness({ latestBarDate: latest, runPartial, now: new Date() });
  const hasData = rows.length > 0 && latest !== null;
  const latestDate = latest ?? "none";

  return (
    <main className="ev-page">
      <p><Link href="/scans">← All scans</Link></p>
      <h1>Universe graphs</h1>
      <StateNotice state={freshness.state} />
      {hasData ? (
        <>
          <p>{rows.length} stock cards in this view. Latest session {latestDate}{freshness.ageDays === null ? ". Session age unverified." : `, ${freshness.ageDays} day(s) old.`}</p>
          <p data-testid="run-lineage">
            {lineage.runIds.length === 1 ? `Source run ${lineage.runIds[0]}` : `${lineage.runIds.length} source runs`}
            {lineage.unattributed > 0 ? `, ${lineage.unattributed} card(s) with no run id` : ""}.
          </p>
          <h2>Actions</h2>
          <ActionTimeline days={dailyActionCounts(rows)} source={SOURCE} />
          <h2>Score bands</h2>
          <ScoreHistogram distribution={scoreDistribution(rows)} source={SOURCE} latestDate={latestDate} />
          <h2>Heatmap</h2>
          <ScoreHeatmap cells={heatmapCells(rows)} source={SOURCE} latestDate={latestDate} />
        </>
      ) : null}
    </main>
  );
}
