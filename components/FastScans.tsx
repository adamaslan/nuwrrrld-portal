import {
  SCAN_GROUPS,
  SCAN_LABELS,
  SCAN_TITLES,
  fitWithCard,
  isStaleAsOf,
  settingsSentences,
  type ScanId,
  type ScanResult,
} from "@/lib/shared/fast-scans";
import { FastScanChart } from "@/components/FastScanChart";

/**
 * Fast-scan panel for an expanded signal card (F02, F03, F05, F08, F14, F15, F16).
 * Describes past price behaviour. It is not a buy or sell signal, and the settings are not validated.
 */
export interface FastScansProps {
  results: ScanResult[];
  asOf: string;
  lastSession: string;
  direction: "bullish" | "bearish" | "neutral";
  closes?: { dates: string[]; values: number[] };
}

const GROUP_TITLE: Record<keyof typeof SCAN_GROUPS, string> = {
  support_breaks: "Support breaks",
  selling_pressure: "Selling pressure",
  gaps: "Gaps",
};

export function FastScans({ results, asOf, lastSession, direction, closes }: FastScansProps) {
  const stale = isStaleAsOf(asOf, lastSession);
  const found = results.filter((r) => r.outcome === "found");
  const couldNotRun = results.filter((r) => r.outcome === "could_not_run").length;
  const ids = Object.keys(SCAN_TITLES) as ScanId[];

  return (
    <section className="fast-scans" aria-label="Scan results">
      <p className="signal-meta">
        Data through {asOf}
        {stale ? " · stale: older than the last completed session" : ""}
      </p>

      {found.length === 0 ? (
        <p className="fast-scans-none">No scan found a recent event for this ticker.</p>
      ) : (
        <ul className="fast-scans-list">
          {(Object.keys(GROUP_TITLE) as (keyof typeof SCAN_GROUPS)[]).map((group) => {
            const rows = found.filter((r) => (SCAN_GROUPS[group] as readonly string[]).includes(r.id));
            if (rows.length === 0) return null;
            return (
              <li key={group} className="fast-scans-group">
                <strong>{GROUP_TITLE[group]}</strong>
                <ul>
                  {rows.map((r) => {
                    const label = r.state ? SCAN_LABELS[r.id][r.state] ?? SCAN_TITLES[r.id] : SCAN_TITLES[r.id];
                    const fit = fitWithCard(r.lean, direction);
                    return (
                      <li key={`${r.id}-${r.eventDate}`}>
                        <span className="fast-scans-label">{label}</span>{" "}
                        <span className="signal-meta">
                          {SCAN_TITLES[r.id]}{r.eventDate ? `, event ${r.eventDate}` : ""}
                          {r.level != null ? `, level ${r.level.toFixed(2)}` : ""}
                          {r.sessionsLeft != null ? `, ${r.sessionsLeft} sessions left` : ""}
                        </span>
                        {fit && <span className={`fast-scans-fit fast-scans-fit--${fit}`}>
                          {fit === "fits" ? "Fits this card's direction" : "Conflicts with this card"}
                        </span>}
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
      )}

      {closes && found[0] && closes.values.length > 1 && (
        <FastScanChart
          closes={closes}
          eventDate={found[0].eventDate}
          level={found[0].level}
          label={SCAN_TITLES[found[0].id]}
        />
      )}

      {couldNotRun > 0 && (
        <p className="signal-meta">{couldNotRun} scan{couldNotRun === 1 ? "" : "s"} could not run for this ticker.</p>
      )}

      <p className="signal-meta">
        These describe past price behaviour. They are not buy or sell signals, and their settings are not validated.
      </p>

      <details className="fast-scans-how">
        <summary>How this works</summary>
        {ids.map((id) => (
          <div key={id}>
            <strong>{SCAN_TITLES[id]}</strong>
            <ul>{settingsSentences(id).map((s) => <li key={s}>{s}</li>)}</ul>
          </div>
        ))}
      </details>
    </section>
  );
}
