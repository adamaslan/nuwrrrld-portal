import type { Metadata } from "next";
import Link from "next/link";
import type { CSSProperties } from "react";
import { SignalGroupChart } from "@/components/universe/SignalGroupChart";
import { buildSignalGroupCharts } from "@/lib/shared/signal-group-models";
import { SNDK_SAMPLE } from "@/lib/shared/signal-chart-sample";
import "../../scans.css";

export const metadata: Metadata = {
  title: "Signal group charts",
  description: "The universe page chart drawn once for each signal family, on one sample ticker.",
  robots: { index: false, follow: true },
};

const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const INK = "#111111";
const MUTE = "#6a6a66";
const RULE = "1px solid #111111";
const wall: CSSProperties = { background: "#f4f3ef", color: INK, fontFamily: FONT, minHeight: "100vh" };
const column: CSSProperties = { maxWidth: 1240, margin: "0 auto", padding: "72px 32px 120px", background: "transparent", color: INK };
const label: CSSProperties = { fontSize: 12, lineHeight: 1.5, color: INK, margin: 0 };
const small: CSSProperties = { fontSize: 11, lineHeight: 1.5, color: MUTE, margin: 0 };

export default function SignalGroupChartsPage() {
  const groups = buildSignalGroupCharts();
  return (
    <div style={wall}>
      <main className="ev-page" style={column}>
        <p style={{ ...small, letterSpacing: "0.08em", textTransform: "uppercase" }}>
          <Link href="/scans/universe" style={{ color: MUTE, textDecoration: "none" }}>← Universe graphs</Link>
        </p>
        <h1 style={{ fontSize: 56, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.05, margin: "40px 0 24px", fontFamily: FONT }}>
          Signal group charts
        </h1>
        <p role="note" data-testid="sample-notice" style={{ ...label, maxWidth: 640, fontSize: 14, lineHeight: 1.6 }}>
          Evidence page for the hand-rolled SVG chart. Every chart below is {SNDK_SAMPLE.ticker} sample data to {SNDK_SAMPLE.asOf}
          ({SNDK_SAMPLE.dates.length} sessions, {SNDK_SAMPLE.source}), not the live universe and not signals engine output. The
          overlays are computed from those bars by a plain demonstration of each family. Wiring the chart to live ticker data
          is a separate step, held while the database quota is exhausted.
        </p>
        <table data-testid="group-table" style={{ width: "100%", maxWidth: 900, borderCollapse: "collapse", margin: "56px 0 0", fontSize: 12, fontFamily: FONT }}>
          <thead>
            <tr style={{ borderBottom: RULE, textAlign: "left" }}>
              <th scope="col" style={{ padding: "8px 12px 8px 0", fontWeight: 700 }}>Family</th>
              <th scope="col" style={{ padding: "8px 12px", fontWeight: 700 }}>Signal categories</th>
              <th scope="col" style={{ padding: "8px 0 8px 12px", fontWeight: 700 }}>Events or levels drawn</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.id} style={{ borderBottom: "1px solid #c9c8c2" }}>
                <th scope="row" style={{ padding: "10px 12px 10px 0", textAlign: "left", fontWeight: 700 }}>{g.title}</th>
                <td style={{ padding: "10px 12px" }}>{g.categories}</td>
                <td style={{ padding: "10px 0 10px 12px" }}>{g.eventCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {groups.map((g, n) => (
          <section key={g.id} id={g.id} data-testid={`group-${g.id}`} style={{ marginTop: 120 }}>
            <figure className="universe-figure" style={{ margin: 0 }}>
              <div style={{ background: "#ffffff", border: "1px solid #deddd7", padding: "clamp(12px, 4vw, 48px)" }}>
                <SignalGroupChart model={g.model} />
              </div>
              <figcaption style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 4, marginTop: 20, maxWidth: 560 }}>
                <p style={{ ...small, letterSpacing: "0.08em", textTransform: "uppercase" }}>No. {n + 1} of {groups.length}</p>
                <h2 style={{ fontSize: 20, fontWeight: 700, margin: "4px 0 0", fontFamily: FONT }}>{g.title}</h2>
                <p style={label}>{g.draws}.</p>
                <p style={small}>
                  {SNDK_SAMPLE.ticker}, {SNDK_SAMPLE.dates[0]} to {SNDK_SAMPLE.asOf}. {g.eventCount} events or levels drawn.
                  Hand-rolled SVG, sample data. Hollow triangles mark experimental events (trend only).
                </p>
              </figcaption>
            </figure>
          </section>
        ))}
      </main>
    </div>
  );
}
