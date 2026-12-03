import type { Metadata } from "next";
import Link from "next/link";
import { SignalGroupChart } from "@/components/universe/SignalGroupChart";
import { buildSignalGroupCharts } from "@/lib/shared/signal-group-models";
import { SNDK_SAMPLE } from "@/lib/shared/signal-chart-sample";
import "../../scans.css";

export const metadata: Metadata = {
  title: "Signal group charts",
  description: "The universe page chart drawn once for each signal family, on one sample ticker.",
  robots: { index: false, follow: true },
};

export default function SignalGroupChartsPage() {
  const groups = buildSignalGroupCharts();
  return (
    <div style={{ background: "#0b0b0d", minHeight: "100vh" }}>
    <main className="ev-page" style={{ background: "#0b0b0d", color: "#d8d8dc", maxWidth: 1240, margin: "0 auto" }}>
      <p><Link href="/scans/universe" style={{ color: "#6fb4dd" }}>← Universe graphs</Link></p>
      <h1>Signal group charts</h1>
      <p role="note" data-testid="sample-notice">
        Evidence page for the hand-rolled SVG chart. Every chart below is {SNDK_SAMPLE.ticker} sample data to {SNDK_SAMPLE.asOf}
        ({SNDK_SAMPLE.dates.length} sessions, {SNDK_SAMPLE.source}), not the live universe and not signals engine output. The
        overlays are computed from those bars by a plain demonstration of each family. Wiring the chart to live ticker data
        is a separate step, held while the database quota is exhausted.
      </p>
      <table data-testid="group-table">
        <thead>
          <tr><th scope="col">Family</th><th scope="col">Signal categories</th><th scope="col">Events or levels drawn</th></tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.id}><th scope="row">{g.title}</th><td>{g.categories}</td><td>{g.eventCount}</td></tr>
          ))}
        </tbody>
      </table>
      {groups.map((g) => (
        <section key={g.id} id={g.id} data-testid={`group-${g.id}`}>
          <h2>{g.title}</h2>
          <p>{g.draws}.</p>
          <figure className="universe-figure">
            <SignalGroupChart model={g.model} />
            <figcaption>
              {SNDK_SAMPLE.ticker}, {SNDK_SAMPLE.dates[0]} to {SNDK_SAMPLE.asOf}. Hollow triangles mark experimental events (trend only).
            </figcaption>
          </figure>
        </section>
      ))}
    </main>
    </div>
  );
}
