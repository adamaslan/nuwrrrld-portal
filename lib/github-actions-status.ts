/**
 * github-actions-status — live GitHub Actions state for the nulogdash
 * pipelines console.
 *
 * The console's catalog says what SHOULD run. This module reads what GitHub
 * says DID run (latest run per workflow) and whether the workflow is enabled,
 * straight from the public Actions REST API. Nothing is written anywhere:
 * no database, no migration, no workflow change.
 *
 * Two repos are read: this one, and gcp3 (whose "Slot 1 scheduler" workflow
 * replaced GCP Cloud Scheduler). For GCP that is the only status this reads;
 * Cloud Run and Cloud Scheduler on Google's side are NOT queried, and the UI
 * says so.
 *
 * Rate limits: unauthenticated GitHub API calls allow 60/hour per IP. Results
 * are cached for 15 minutes via Next's fetch cache. If GITHUB_ACTIONS_READ_TOKEN
 * is set (a fine-grained, read-only "Actions: read" token) it is sent as a
 * bearer token for the 5000/hour limit; it is optional and never rendered.
 * Every failure is returned as a labelled state, never as an empty success.
 */

export interface LiveRun {
  id: number;
  /** queued | in_progress | completed | ... as GitHub reports it. */
  status: string;
  /** success | failure | cancelled | skipped | ... only when completed. */
  conclusion: string | null;
  event: string;
  createdAt: string;
  htmlUrl: string;
  branch: string | null;
}

export interface LiveWorkflow {
  /** Repo-relative path, e.g. ".github/workflows/ci.yml". */
  path: string;
  name: string;
  /** GitHub's workflow state: active | disabled_manually | disabled_inactivity | ... */
  state: string;
  enabled: boolean;
  /** Latest run, or null when GitHub returned none. */
  latest: LiveRun | null;
  /** Why a targeted latest-run lookup failed, when the repo-wide list lacked it. */
  latestError?: RepoActionsFailure;
}

export type RepoActionsFailure = "rate_limited" | "http_error" | "network" | "bad_payload" | "not_checked";

export type RepoActionsResult =
  | { ok: true; repo: string; fetchedAt: string; workflows: LiveWorkflow[] }
  | { ok: false; repo: string; reason: RepoActionsFailure; detail: string };

export type FetchLike = (
  url: string,
  init?: RequestInit & { next?: { revalidate?: number } },
) => Promise<Pick<Response, "ok" | "status" | "headers" | "json">>;

export const REVALIDATE_SECONDS = 900;
export const REQUEST_TIMEOUT_MS = 10_000;
/** The repo-wide list is one call and covers busy workflows; anything it
 * misses is looked up individually, capped so a page load stays cheap. */
const REPO_RUNS_PAGE = 100;
const MAX_PER_WORKFLOW_LOOKUPS = 24;

interface RawRun {
  id?: unknown;
  status?: unknown;
  conclusion?: unknown;
  event?: unknown;
  created_at?: unknown;
  html_url?: unknown;
  head_branch?: unknown;
  path?: unknown;
}

function toRun(raw: RawRun): LiveRun | null {
  if (typeof raw.id !== "number" || typeof raw.status !== "string") return null;
  if (typeof raw.created_at !== "string" || typeof raw.html_url !== "string") return null;
  return {
    id: raw.id,
    status: raw.status,
    conclusion: typeof raw.conclusion === "string" ? raw.conclusion : null,
    event: typeof raw.event === "string" ? raw.event : "unknown",
    createdAt: raw.created_at,
    htmlUrl: raw.html_url,
    branch: typeof raw.head_branch === "string" ? raw.head_branch : null,
  };
}

function headers(): Record<string, string> {
  const h: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_ACTIONS_READ_TOKEN;
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

class ApiFailure extends Error {
  constructor(
    readonly reason: RepoActionsFailure,
    message: string,
  ) {
    super(message);
  }
}

async function getJson(fetchFn: FetchLike, url: string): Promise<unknown> {
  let res;
  try {
    res = await fetchFn(url, {
      headers: headers(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      next: { revalidate: REVALIDATE_SECONDS },
    });
  } catch (err) {
    throw new ApiFailure("network", err instanceof Error ? err.message : "fetch failed");
  }
  if (!res.ok) {
    const limited =
      res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0");
    throw new ApiFailure(limited ? "rate_limited" : "http_error", `GitHub returned HTTP ${res.status}`);
  }
  try {
    return await res.json();
  } catch {
    throw new ApiFailure("bad_payload", "GitHub response was not JSON");
  }
}

/**
 * Latest run + enabled state for every workflow in `owner/repo`.
 * Never throws: failures come back as `{ ok: false, reason }`.
 */
export async function getRepoActions(
  owner: string,
  repo: string,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): Promise<RepoActionsResult> {
  const slug = `${owner}/${repo}`;
  const base = `https://api.github.com/repos/${slug}/actions`;
  try {
    const wfJson = (await getJson(fetchFn, `${base}/workflows?per_page=100`)) as {
      workflows?: Array<{ id?: unknown; name?: unknown; path?: unknown; state?: unknown }>;
    };
    if (!Array.isArray(wfJson?.workflows)) throw new ApiFailure("bad_payload", "no workflows array");

    const runsJson = (await getJson(
      fetchFn,
      `${base}/runs?per_page=${REPO_RUNS_PAGE}&exclude_pull_requests=true`,
    )) as { workflow_runs?: RawRun[] };
    const runs = Array.isArray(runsJson?.workflow_runs) ? runsJson.workflow_runs : [];

    // Runs come newest first, so the first run seen per path is the latest.
    const latestByPath = new Map<string, LiveRun>();
    const latestErrorByPath = new Map<string, RepoActionsFailure>();
    for (const raw of runs) {
      if (!raw || typeof raw.path !== "string") continue;
      // `path` on a run can carry "@refs/heads/main" for reusable workflows.
      const path = raw.path.split("@")[0];
      const run = toRun(raw);
      if (run && !latestByPath.has(path)) latestByPath.set(path, run);
    }

    const base_workflows = wfJson.workflows
      .filter((w) => typeof w.path === "string" && typeof w.name === "string" && typeof w.state === "string")
      .map((w) => ({
        id: w.id,
        path: w.path as string,
        name: w.name as string,
        state: w.state as string,
      }));

    const unlisted = base_workflows.filter((w) => !latestByPath.has(w.path));
    const missing = unlisted.slice(0, MAX_PER_WORKFLOW_LOOKUPS);
    // Past the cap nothing was asked, so these must not read as "no run found".
    for (const w of unlisted.slice(MAX_PER_WORKFLOW_LOOKUPS)) latestErrorByPath.set(w.path, "not_checked");
    await Promise.all(
      missing.map(async (w) => {
        if (typeof w.id !== "number") {
          latestErrorByPath.set(w.path, "bad_payload");
          return;
        }
        try {
          const one = (await getJson(
            fetchFn,
            `${base}/workflows/${w.id}/runs?per_page=1&exclude_pull_requests=true`,
          )) as { workflow_runs?: RawRun[] };
          if (!Array.isArray(one?.workflow_runs)) {
            throw new ApiFailure("bad_payload", "no workflow_runs array");
          }
          // Only an empty array is "no run"; a null or malformed entry is a bad payload.
          if (one.workflow_runs.length > 0) {
            const first = one.workflow_runs[0];
            const run = first ? toRun(first) : null;
            if (run) latestByPath.set(w.path, run);
            else latestErrorByPath.set(w.path, "bad_payload");
          }
        } catch (err) {
          // Preserve the repo-level result, but do not mislabel a failed
          // targeted lookup as a successful "no run found" result.
          latestErrorByPath.set(w.path, err instanceof ApiFailure ? err.reason : "network");
        }
      }),
    );

    return {
      ok: true,
      repo: slug,
      fetchedAt: new Date().toISOString(),
      workflows: base_workflows.map((w) => ({
        path: w.path,
        name: w.name,
        state: w.state,
        enabled: w.state === "active",
        latest: latestByPath.get(w.path) ?? null,
        latestError: latestErrorByPath.get(w.path),
      })),
    };
  } catch (err) {
    if (err instanceof ApiFailure) return { ok: false, repo: slug, reason: err.reason, detail: err.message };
    return { ok: false, repo: slug, reason: "network", detail: err instanceof Error ? err.message : "unknown error" };
  }
}

/** One human label for a run: its conclusion when finished, else its status. */
export function describeRun(run: LiveRun): { label: string; tone: "pass" | "fail" | "blocked" | "not_run" } {
  if (run.status !== "completed") return { label: run.status.replace(/_/g, " "), tone: "blocked" };
  switch (run.conclusion) {
    case "success":
      return { label: "success", tone: "pass" };
    case "failure":
    case "timed_out":
    case "startup_failure":
      return { label: run.conclusion.replace(/_/g, " "), tone: "fail" };
    case "cancelled":
    case "skipped":
    case "neutral":
      return { label: run.conclusion, tone: "not_run" };
    default:
      return { label: run.conclusion ?? "completed", tone: "not_run" };
  }
}

/** Why a repo read failed, in words for the page. */
export function describeFailure(reason: RepoActionsFailure): string {
  switch (reason) {
    case "rate_limited":
      return "GitHub rate limit reached. Retry in a few minutes, or set GITHUB_ACTIONS_READ_TOKEN for a higher limit.";
    case "http_error":
      return "GitHub returned an error for this repo.";
    case "network":
      return "Could not reach GitHub.";
    case "bad_payload":
      return "GitHub returned a response this page could not read.";
    case "not_checked":
      return "Not checked on this load: the per-workflow lookup limit was reached.";
  }
}
