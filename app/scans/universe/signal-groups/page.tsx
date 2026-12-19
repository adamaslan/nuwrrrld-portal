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

/* Styled to match the NWF pre-signup landing page (app/landing.css): white page, #111 ink,
   #f3f3f3 panels, 2px #111 borders and rules, heavy tight headings, 900-weight uppercase kickers,
   square corners, hard black buttons and chips. */
const CSS = `
.sg { background:#fff; color:#111; font-family:Arial, Helvetica, sans-serif; min-height:100vh; }
.sg *, .sg *::before, .sg *::after { box-sizing:border-box; }
.sg a { color:#111; }
.sg-top { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:20px clamp(16px,5vw,64px); border-bottom:2px solid #111; background:#fff; }
.sg-brand { display:flex; align-items:center; gap:12px; font-weight:800; font-size:15px; text-decoration:none; }
.sg-mark { width:30px; height:30px; background:#111; color:#fff; font-size:9px; font-weight:900; display:grid; place-items:center; letter-spacing:0; }
.sg-back { font-size:14px; font-weight:700; text-decoration:none; border:2px solid #111; padding:0 16px; min-height:44px; display:inline-flex; align-items:center; background:#fff; }
.sg-back:hover { background:#111; color:#fff; }
.sg-wrap { max-width:1240px; margin:0 auto; padding:0 clamp(16px,5vw,64px); }
.sg-kicker { font-size:12.5px; font-weight:900; letter-spacing:0.14em; text-transform:uppercase; color:#333; margin:0 0 16px; }
.sg-hero { padding:clamp(40px,7vw,88px) 0 clamp(32px,5vw,56px); display:grid; grid-template-columns:minmax(0,1.15fr) minmax(0,1fr); gap:clamp(24px,4vw,56px); align-items:start; }
.sg h1 { font-family:Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; font-weight:700; font-size:clamp(40px,8.5vw,84px); line-height:1.0; letter-spacing:-0.06em; margin:0; color:#111; }
.sg-panel { border:2px solid #111; background:#f3f3f3; padding:20px; }
.sg-panel-head { display:flex; justify-content:space-between; gap:12px; font-size:11px; font-weight:900; letter-spacing:0.14em; text-transform:uppercase; margin-bottom:14px; }
.sg-panel p { margin:0; font-size:15px; line-height:1.6; color:#222; }
.sg-chips { display:flex; flex-wrap:wrap; gap:8px; padding:20px 0 0; }
.sg-chip { display:inline-flex; align-items:center; min-height:44px; padding:0 14px; border:2px solid #111; background:#fff; font-size:13px; font-weight:800; text-decoration:none; }
.sg-chip:hover { background:#111; color:#fff; }
.sg-band { border-top:2px solid #111; border-bottom:2px solid #111; background:#f3f3f3; }
.sg-table { width:100%; border-collapse:collapse; font-size:14px; }
.sg-table th, .sg-table td { text-align:left; padding:14px 12px 14px 0; border-bottom:1px solid #111; vertical-align:top; }
.sg-table thead th { font-size:11px; font-weight:900; letter-spacing:0.14em; text-transform:uppercase; border-bottom:2px solid #111; }
.sg-table tbody th { font-weight:800; }
.sg-table td:last-child, .sg-table th:last-child { text-align:right; padding-right:0; }
.sg-table tbody tr:last-child th, .sg-table tbody tr:last-child td { border-bottom:0; }
.sg-table-wrap { padding:clamp(20px,3vw,32px) 0; }
.sg-section { border-top:2px solid #111; padding:clamp(32px,5vw,64px) 0 clamp(40px,6vw,80px); }
.sg-section:first-of-type { border-top:0; }
.sg-section h2 { font-family:Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; font-weight:700; font-size:clamp(30px,5vw,52px); line-height:1.02; letter-spacing:-0.05em; margin:0 0 16px; color:#111; }
.sg-desc { font-size:clamp(15px,2vw,18px); line-height:1.6; color:#222; max-width:720px; margin:0 0 24px; }
.sg-card { border:2px solid #111; background:#f3f3f3; padding:16px; }
.sg-card-head { display:flex; justify-content:space-between; gap:12px; font-size:11px; font-weight:900; letter-spacing:0.14em; text-transform:uppercase; padding:0 0 12px; }
.sg-card-head span:last-child { text-align:right; }
.sg-mob { display:none; }
.sg-hint { display:none; font-size:12px; font-weight:700; color:#333; margin:12px 0 0; }
.sg-fine { font-size:12px; line-height:1.6; color:#444; margin:12px 0 0; max-width:720px; }
.sg-foot { border-top:2px solid #111; padding:32px clamp(16px,5vw,64px); font-size:12px; color:#333; }
@media (max-width: 1000px) {
  .sg-desk { display:none; }
  .sg-mob { display:block; }
  .sg-hint { display:block; }
}
@media (max-width: 900px) {
  .sg-hero { grid-template-columns:minmax(0,1fr); }
}
@media (max-width: 760px) {
  .sg-card { padding:12px; }
  .sg-card-head { flex-direction:column; gap:2px; }
  .sg-card-head span:last-child { text-align:left; }
  .sg-table { font-size:13px; }
  .sg-table th, .sg-table td { padding:12px 8px 12px 0; }
  .sg-chip { flex:1 1 calc(50% - 8px); justify-content:center; }
}
`;

export default function SignalGroupChartsPage() {
  const groups = buildSignalGroupCharts();
  return (
    <div className="sg">
      <style>{CSS}</style>
      <header className="sg-top">
        <Link href="/" className="sg-brand"><span className="sg-mark" aria-hidden="true">NWF</span>NuWrrrld Financial</Link>
        <Link href="/scans/universe" className="sg-back">← Universe graphs</Link>
      </header>
      <main className="ev-page" style={{ maxWidth: "none", margin: 0, padding: 0, background: "transparent", color: "#111" }}>
        <div className="sg-wrap">
          <div className="sg-hero">
            <div>
              <p className="sg-kicker">Five signal families. One sample ticker.</p>
              <h1>Signal group charts</h1>
              <nav className="sg-chips" aria-label="Signal families">
                {groups.map((g) => (<a key={g.id} className="sg-chip" href={`#${g.id}`}>{g.title}</a>))}
              </nav>
            </div>
            <aside className="sg-panel" role="note" data-testid="sample-notice">
              <div className="sg-panel-head"><span>Sample data</span><span>Not a live call</span></div>
              <p>
                Evidence page for the hand-rolled SVG chart. Every chart below is {SNDK_SAMPLE.ticker} sample data to {SNDK_SAMPLE.asOf}{" "}
                ({SNDK_SAMPLE.dates.length} sessions, {SNDK_SAMPLE.source}), not the live universe and not signals engine output. The
                overlays are computed from those bars by a plain demonstration of each family. Wiring the chart to live ticker data
                is a separate step, held while the database quota is exhausted.
              </p>
            </aside>
          </div>
        </div>
        <div className="sg-band">
          <div className="sg-wrap sg-table-wrap">
            <table className="sg-table" data-testid="group-table">
              <thead>
                <tr><th scope="col">Family</th><th scope="col">Signal categories</th><th scope="col">Events or levels drawn</th></tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.id}><th scope="row">{g.title}</th><td>{g.categories}</td><td>{g.eventCount}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="sg-wrap">
          {groups.map((g, n) => (
            <section key={g.id} id={g.id} data-testid={`group-${g.id}`} className="sg-section">
              <p className="sg-kicker">Family {n + 1} of {groups.length}</p>
              <h2>{g.title}</h2>
              <p className="sg-desc">{g.draws}.</p>
              <figure className="universe-figure" style={{ margin: 0 }}>
                <div className="sg-card">
                  <div className="sg-card-head"><span>{SNDK_SAMPLE.ticker} · sample data</span><span>{g.eventCount} events or levels</span></div>
                  <SignalGroupChart model={g.model} />
                  <p className="sg-hint">Pinch to zoom the chart.</p>
                </div>
                <figcaption className="sg-fine">
                  {SNDK_SAMPLE.dates[0]} to {SNDK_SAMPLE.asOf}. Hand-rolled SVG. Hollow triangles mark experimental events (trend only).
                </figcaption>
              </figure>
            </section>
          ))}
        </div>
      </main>
      <footer className="sg-foot">Sample data for layout evidence only. Not a signal, not investment advice.</footer>
    </div>
  );
}
