import { formatRunTimeET } from "@/lib/format-time";
import {
  describeFailure,
  describeRun,
  type LiveWorkflow,
  type RepoActionsResult,
} from "@/lib/github-actions-status";

/** The live GitHub line under a workflow card. States are explicit: a failed
 * read, a missing workflow, a disabled workflow and "no run" each say so. */
export function LiveWorkflowLine({
  result,
  path,
}: {
  result: RepoActionsResult;
  path: string;
}) {
  if (!result.ok) {
    return (
      <span className="nld-card-sub" data-live="unavailable">
        Live GitHub status unavailable. {describeFailure(result.reason)}
      </span>
    );
  }
  const wf = result.workflows.find((w) => w.path === path);
  if (!wf) {
    return (
      <span className="nld-card-sub" data-live="not-found">
        Live GitHub: this workflow is not in {result.repo}&apos;s workflow list.
      </span>
    );
  }
  return <LiveWorkflowState wf={wf} />;
}

export function LiveWorkflowState({ wf }: { wf: LiveWorkflow }) {
  const disabled = !wf.enabled;
  const run = wf.latest;
  const failed = !run && wf.latestError;
  return (
    <span className="nld-card-sub" data-live={disabled ? "disabled" : run ? "run" : failed ? "error" : "no-run"}>
      Live GitHub:{" "}
      {disabled && (
        <>
          <span className="nld-badge nld-badge--blocked">disabled</span> ({wf.state.replace(/_/g, " ")}){" "}
        </>
      )}
      {run ? (
        <>
          last run <span className={`nld-badge nld-badge--${describeRun(run).tone}`}>{describeRun(run).label}</span>{" "}
          {formatRunTimeET(run.createdAt)} · {run.event.replace(/_/g, " ")} ·{" "}
          <a href={run.htmlUrl} rel="noreferrer">run</a>
        </>
      ) : failed ? (
        <>latest run unavailable. {describeFailure(failed)}</>
      ) : (
        "no run found."
      )}
    </span>
  );
}

/** GCP, as far as this page can see it: gcp3's GitHub Actions workflows.
 * Google Cloud itself (Cloud Run, Cloud Scheduler) is not queried. */
export function GcpSection({ result }: { result: RepoActionsResult }) {
  return (
    <section aria-labelledby="gcp-heading">
      <h2 id="gcp-heading">GCP (gcp3 workflows)</h2>
      <p className="nld-meta">
        Live status of the <code>gcp3</code> repo&apos;s GitHub Actions workflows, including the Slot 1
        scheduler that replaced GCP Cloud Scheduler. Cloud Run and Cloud Scheduler on Google Cloud are not read
        here, so a green workflow does not prove the Cloud Run work behind it succeeded.
      </p>
      {!result.ok ? (
        <p className="nld-empty">
          Live status unavailable. {describeFailure(result.reason)}
        </p>
      ) : result.workflows.length === 0 ? (
        <p className="nld-empty">gcp3 has no workflows.</p>
      ) : (
        <div className="nld-cards nld-cards--work">
          {result.workflows.map((wf) => (
            <article key={wf.path} className="nld-card nld-work" aria-label={wf.name}>
              <strong>{wf.name}</strong>
              <LiveWorkflowState wf={wf} />
              <code className="nld-source">{result.repo}/{wf.path}</code>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
