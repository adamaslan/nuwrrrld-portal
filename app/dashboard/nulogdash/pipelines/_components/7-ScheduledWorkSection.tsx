import type { CatalogEntry } from "@/lib/nulogdash-catalog";
import { formatRunTimeET } from "@/lib/format-time";
import type { PipelineRunRow } from "@/lib/pipeline-run-log-db";
import type { ReactNode } from "react";

/** Run evidence line. A catalog entry with no `pipeline` writes no
 * pipeline_run_log row, so the honest answer is to say so rather than
 * imply a missing run. */
function EvidenceLine({ entry, latestRun }: { entry: CatalogEntry; latestRun: PipelineRunRow | null }) {
  if (!entry.pipeline) {
    return <span className="nld-card-sub">No linked run log row. Check the owning platform execution history.</span>;
  }
  if (!latestRun) {
    return <span className="nld-card-sub">No run recorded in pipeline_run_log yet.</span>;
  }
  const outcomes = latestRun.outcomes;
  return (
    <span className="nld-card-sub">
      Last recorded {formatRunTimeET(latestRun.runAt)} ·{" "}
      {latestRun.dryRun ? "dry run" : "live"} · {outcomes.ok} ok · {outcomes.fail} fail
    </span>
  );
}

/** One scheduled workload — a GHA workflow or a Modal app — with its trigger,
 * latest recorded run, and sub-features (jobs or functions) folded under a
 * disclosure so a phone screen stays readable. */
export function ScheduledWorkCard({
  entry,
  latestRun,
  liveLine,
}: {
  entry: CatalogEntry;
  latestRun: PipelineRunRow | null;
  /** Optional live status line (GitHub Actions). Absent for Modal. */
  liveLine?: ReactNode;
}) {
  return (
    <article className="nld-card nld-work" aria-label={entry.label}>
      <strong>{entry.label}</strong>
      <span className="nld-card-sub">{entry.trigger}</span>
      {entry.deployment === "unverified" && <span className="nld-card-sub">Source-configured only. Current deployment and schedule unverified.</span>}
      <EvidenceLine entry={entry} latestRun={latestRun} />
      {liveLine}
      <details className="nld-subfeatures">
        <summary>{entry.subFeatures.length} sub-features</summary>
        <ul>
          {entry.subFeatures.map((f) => (
            <li key={f.label}>
              <code>{f.label}</code> — {f.detail}
            </li>
          ))}
        </ul>
      </details>
      <code className="nld-source">{entry.source}</code>
    </article>
  );
}

/** A category of scheduled work: GitHub Actions or Modal. `latestRunFor`
 * resolves the evidence row for an entry; the page supplies it from the runs
 * it already loaded so no extra query runs here. */
export function ScheduledWorkSection({
  id,
  title,
  description,
  entries,
  latestRunFor,
  liveLineFor,
}: {
  id: string;
  title: string;
  description: string;
  entries: readonly CatalogEntry[];
  latestRunFor: (entry: CatalogEntry) => PipelineRunRow | null;
  liveLineFor?: (entry: CatalogEntry) => ReactNode;
}) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <p className="nld-meta">{description}</p>
      <div className="nld-cards nld-cards--work">
        {entries.map((entry) => (
          <ScheduledWorkCard key={entry.id} entry={entry} latestRun={latestRunFor(entry)} liveLine={liveLineFor?.(entry)} />
        ))}
      </div>
    </section>
  );
}
