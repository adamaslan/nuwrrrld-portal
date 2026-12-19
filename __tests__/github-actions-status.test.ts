import { describe, expect, it, vi, afterEach } from "vitest";
import {
  describeFailure,
  describeRun,
  getRepoActions,
  REQUEST_TIMEOUT_MS,
  type FetchLike,
  type LiveRun,
} from "@/lib/github-actions-status";

// Payload shapes copied from GitHub's REST API responses for
// adamaslan/gcp3 (workflow_runs[].path / status / conclusion / html_url).
const WORKFLOWS = {
  workflows: [
    { id: 11, name: "Industry tracker feed", path: ".github/workflows/tracker-feed.yml", state: "active" },
    { id: 12, name: "Slot 1 scheduler (replaces Cloud Scheduler)", path: ".github/workflows/slot1-scheduler.yml", state: "active" },
    { id: 13, name: "Backup Neon to SQLite", path: ".github/workflows/backup-to-sqlite.yml", state: "disabled_manually" },
    { id: 14, name: "Weekly rarely-run", path: ".github/workflows/weekly.yml", state: "active" },
  ],
};
const run = (id: number, path: string, conclusion: string | null, status = "completed", at = "2026-12-08T07:59:37Z") => ({
  id, path, status, conclusion, event: "schedule", created_at: at,
  html_url: `https://github.com/adamaslan/gcp3/actions/runs/${id}`, head_branch: "main",
});
const RUNS = {
  workflow_runs: [
    run(3, ".github/workflows/tracker-feed.yml", "failure"),
    run(2, ".github/workflows/slot1-scheduler.yml", "success", "completed", "2026-12-08T07:14:36Z"),
    run(1, ".github/workflows/tracker-feed.yml", "success", "completed", "2026-12-05T04:01:18Z"),
  ],
};

function ok(body: unknown) {
  return { ok: true, status: 200, headers: new Headers(), json: async () => body };
}
function router(extra: Record<string, unknown> = {}): { fn: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fn: FetchLike = async (url) => {
    calls.push(url);
    if (url.includes("/actions/workflows?")) return ok(WORKFLOWS);
    if (url.includes("/actions/runs?")) return ok(RUNS);
    const m = url.match(/workflows\/(\d+)\/runs/);
    if (m && m[1] in extra) return ok(extra[m[1]]);
    return ok({ workflow_runs: [] });
  };
  return { fn, calls };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("getRepoActions", () => {
  it("returns the newest run per workflow path, not an older one", async () => {
    const { fn } = router();
    const res = await getRepoActions("adamaslan", "gcp3", fn);
    if (!res.ok) throw new Error("expected ok");
    const tracker = res.workflows.find((w) => w.path.endsWith("tracker-feed.yml"))!;
    expect(tracker.latest?.id).toBe(3);
    expect(tracker.latest?.conclusion).toBe("failure");
    expect(res.workflows.find((w) => w.path.endsWith("slot1-scheduler.yml"))!.latest?.id).toBe(2);
  });

  it("marks a manually disabled workflow as not enabled", async () => {
    const { fn } = router();
    const res = await getRepoActions("adamaslan", "gcp3", fn);
    if (!res.ok) throw new Error("expected ok");
    const backup = res.workflows.find((w) => w.path.endsWith("backup-to-sqlite.yml"))!;
    expect(backup.enabled).toBe(false);
    expect(backup.state).toBe("disabled_manually");
    expect(res.workflows.find((w) => w.path.endsWith("tracker-feed.yml"))!.enabled).toBe(true);
  });

  it("looks up a workflow missing from the repo-wide page individually", async () => {
    const { fn, calls } = router({ "14": { workflow_runs: [run(9, ".github/workflows/weekly.yml", "success", "completed", "2026-11-30T10:00:00Z")] } });
    const res = await getRepoActions("adamaslan", "gcp3", fn);
    if (!res.ok) throw new Error("expected ok");
    expect(res.workflows.find((w) => w.path.endsWith("weekly.yml"))!.latest?.id).toBe(9);
    // Only workflows with no run in the repo-wide page are looked up.
    expect(calls.filter((c) => /workflows\/\d+\/runs/.test(c)).sort()).toEqual([
      "https://api.github.com/repos/adamaslan/gcp3/actions/workflows/13/runs?per_page=1&exclude_pull_requests=true",
      "https://api.github.com/repos/adamaslan/gcp3/actions/workflows/14/runs?per_page=1&exclude_pull_requests=true",
    ]);
  });

  it("reports no run as null rather than inventing one", async () => {
    const { fn } = router();
    const res = await getRepoActions("adamaslan", "gcp3", fn);
    if (!res.ok) throw new Error("expected ok");
    expect(res.workflows.find((w) => w.path.endsWith("weekly.yml"))!.latest).toBeNull();
  });

  it("returns rate_limited on 403 with no remaining quota, and on 429", async () => {
    const limited: FetchLike = async () => ({
      ok: false, status: 403, headers: new Headers({ "x-ratelimit-remaining": "0" }), json: async () => ({}),
    });
    expect(await getRepoActions("a", "b", limited)).toMatchObject({ ok: false, reason: "rate_limited" });
    const tooMany: FetchLike = async () => ({ ok: false, status: 429, headers: new Headers(), json: async () => ({}) });
    expect(await getRepoActions("a", "b", tooMany)).toMatchObject({ ok: false, reason: "rate_limited" });
  });

  it("returns http_error for a plain 404 and network for a thrown fetch", async () => {
    const notFound: FetchLike = async () => ({ ok: false, status: 404, headers: new Headers(), json: async () => ({}) });
    expect(await getRepoActions("a", "b", notFound)).toMatchObject({ ok: false, reason: "http_error" });
    const boom: FetchLike = async () => { throw new Error("offline"); };
    expect(await getRepoActions("a", "b", boom)).toMatchObject({ ok: false, reason: "network", detail: "offline" });
  });

  it("returns bad_payload when the workflow list is not an array", async () => {
    const weird: FetchLike = async () => ok({ workflows: "nope" });
    expect(await getRepoActions("a", "b", weird)).toMatchObject({ ok: false, reason: "bad_payload" });
  });

  it("does not fail the whole repo when one per-workflow lookup fails", async () => {
    const fn: FetchLike = async (url) => {
      if (url.includes("/actions/workflows?")) return ok(WORKFLOWS);
      if (url.includes("/actions/runs?")) return ok(RUNS);
      throw new Error("lookup failed");
    };
    const res = await getRepoActions("adamaslan", "gcp3", fn);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.workflows.find((w) => w.path.endsWith("weekly.yml"))).toMatchObject({
        latest: null,
        latestError: "network",
      });
    }
  });

  it("sends the optional token only as an Authorization header, and none when unset", async () => {
    const seen: Array<Record<string, string>> = [];
    const fn: FetchLike = async (url, init) => {
      seen.push((init?.headers ?? {}) as Record<string, string>);
      return ok(url.includes("/workflows?") ? WORKFLOWS : { workflow_runs: [] });
    };
    vi.stubEnv("GITHUB_ACTIONS_READ_TOKEN", "");
    await getRepoActions("a", "b", fn);
    expect(seen.every((h) => !("Authorization" in h))).toBe(true);
    vi.stubEnv("GITHUB_ACTIONS_READ_TOKEN", "t0ken");
    seen.length = 0;
    const res = await getRepoActions("a", "b", fn);
    expect(seen.every((h) => h.Authorization === "Bearer t0ken")).toBe(true);
    expect(JSON.stringify(res)).not.toContain("t0ken");
  });

  it("aborts a stalled GitHub request when its deadline expires", async () => {
    const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => nativeTimeout(1));
    const stalled: FetchLike = async (_url, init) => new Promise((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) return reject(new Error("request has no abort signal"));
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const result = await getRepoActions("a", "b", stalled);
    expect(timeout).toHaveBeenCalledWith(REQUEST_TIMEOUT_MS);
    expect(REQUEST_TIMEOUT_MS).toBe(10_000);
    expect(result).toMatchObject({ ok: false, reason: "network" });
  });

  it("asks Next to cache for 15 minutes so the page cannot burn the rate limit", async () => {
    const inits: Array<{ next?: { revalidate?: number } } | undefined> = [];
    const fn: FetchLike = async (url, init) => {
      inits.push(init);
      return ok(url.includes("/workflows?") ? WORKFLOWS : { workflow_runs: [] });
    };
    await getRepoActions("a", "b", fn);
    expect(inits.every((i) => i?.next?.revalidate === 900)).toBe(true);
  });
});

describe("describeRun", () => {
  const base: LiveRun = { id: 1, status: "completed", conclusion: "success", event: "schedule", createdAt: "x", htmlUrl: "u", branch: "main" };
  it("maps conclusions to tones", () => {
    expect(describeRun(base)).toEqual({ label: "success", tone: "pass" });
    expect(describeRun({ ...base, conclusion: "failure" }).tone).toBe("fail");
    expect(describeRun({ ...base, conclusion: "timed_out" })).toEqual({ label: "timed out", tone: "fail" });
    expect(describeRun({ ...base, conclusion: "cancelled" }).tone).toBe("not_run");
  });
  it("shows an unfinished run by status, not as a pass", () => {
    expect(describeRun({ ...base, status: "in_progress", conclusion: null })).toEqual({ label: "in progress", tone: "blocked" });
  });
  it("has a sentence for every failure reason", () => {
    for (const r of ["rate_limited", "http_error", "network", "bad_payload"] as const) {
      expect(describeFailure(r).length).toBeGreaterThan(10);
    }
  });
});

describe("lookup cap", () => {
  it("marks workflows past the cap as not checked, never as no run", async () => {
    const workflows = Array.from({ length: 26 }, (_, i) => ({ id: i + 1, name: `w${i}`, path: `.github/workflows/w${i}.yml`, state: "active" }));
    const fetchFn = async (url: string) => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => (url.includes("/workflows?") ? { workflows } : { workflow_runs: [] }),
    });
    const res = await getRepoActions("o", "r", fetchFn);
    if (!res.ok) throw new Error(res.detail);
    expect(res.workflows.filter((w) => w.latestError === "not_checked")).toHaveLength(2);
    expect(res.workflows.filter((w) => !w.latestError)).toHaveLength(24);
  });
});

describe("null run entries", () => {
  const workflows = [{ id: 1, name: "w", path: ".github/workflows/w.yml", state: "active" }];
  const reply = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });

  it("skips a null repo-wide run and reports a null targeted run as bad payload", async () => {
    const res = await getRepoActions("o", "r", async (url: string) =>
      reply(url.includes("/workflows?") ? { workflows } : { workflow_runs: [null] }),
    );
    if (!res.ok) throw new Error(res.detail);
    expect(res.workflows[0].latestError).toBe("bad_payload");
  });
});
