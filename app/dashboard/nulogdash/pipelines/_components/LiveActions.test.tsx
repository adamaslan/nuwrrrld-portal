import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";
import { GcpSection, LiveWorkflowLine } from "./LiveActions";
import type { RepoActionsResult } from "@/lib/github-actions-status";

const okResult: RepoActionsResult = {
  ok: true,
  repo: "adamaslan/gcp3",
  fetchedAt: "2026-12-08T17:00:00Z",
  workflows: [
    {
      path: ".github/workflows/tracker-feed.yml", name: "Industry tracker feed", state: "active", enabled: true,
      latest: { id: 3, status: "completed", conclusion: "failure", event: "schedule", createdAt: "2026-12-08T07:59:37Z", htmlUrl: "https://github.com/adamaslan/gcp3/actions/runs/3", branch: "main" },
    },
    {
      path: ".github/workflows/backup-to-sqlite.yml", name: "Backup Neon to SQLite", state: "disabled_manually", enabled: false,
      latest: { id: 4, status: "completed", conclusion: "failure", event: "schedule", createdAt: "2026-11-27T11:39:50Z", htmlUrl: "https://github.com/adamaslan/gcp3/actions/runs/4", branch: "main" },
    },
    { path: ".github/workflows/weekly.yml", name: "Weekly", state: "active", enabled: true, latest: null },
  ],
};

describe("LiveWorkflowLine", () => {
  it("shows a failed latest run with its link and Eastern time", () => {
    render(<LiveWorkflowLine result={okResult} path=".github/workflows/tracker-feed.yml" />);
    expect(screen.getByText("failure")).toHaveClass("nld-badge--fail");
    expect(screen.getByText(/2:59:37 AM EST/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "run" })).toHaveAttribute("href", "https://github.com/adamaslan/gcp3/actions/runs/3");
  });
  it("labels a disabled workflow as disabled while still showing its last run", () => {
    render(<LiveWorkflowLine result={okResult} path=".github/workflows/backup-to-sqlite.yml" />);
    expect(screen.getByText("disabled")).toBeInTheDocument();
    expect(screen.getByText(/disabled manually/)).toBeInTheDocument();
  });
  it("says so when no run exists", () => {
    render(<LiveWorkflowLine result={okResult} path=".github/workflows/weekly.yml" />);
    expect(screen.getByText(/no run found/)).toBeInTheDocument();
  });
  it("does not report no run when the targeted lookup failed", () => {
    const result: RepoActionsResult = {
      ...okResult,
      workflows: okResult.ok
        ? okResult.workflows.map((wf) =>
            wf.path.endsWith("weekly.yml") ? { ...wf, latestError: "rate_limited" as const } : wf,
          )
        : [],
    };
    const { container } = render(<LiveWorkflowLine result={result} path=".github/workflows/weekly.yml" />);
    expect(screen.getByText(/latest run unavailable/)).toBeInTheDocument();
    expect(screen.getByText(/rate limit/i)).toBeInTheDocument();
    expect(container.querySelector('[data-live="error"]')).not.toBeNull();
    expect(screen.queryByText(/no run found/)).toBeNull();
  });
  it("says so when the workflow is not in GitHub's list", () => {
    render(<LiveWorkflowLine result={okResult} path=".github/workflows/ghost.yml" />);
    expect(screen.getByText(/not in adamaslan\/gcp3's workflow list/)).toBeInTheDocument();
  });
  it("shows an unavailable state, never a fake run, when the read failed", () => {
    render(<LiveWorkflowLine result={{ ok: false, repo: "a/b", reason: "rate_limited", detail: "x" }} path="p" />);
    expect(screen.getByText(/Live GitHub status unavailable/)).toBeInTheDocument();
    expect(screen.getByText(/rate limit/i)).toBeInTheDocument();
    expect(screen.queryByText("success")).toBeNull();
  });
});

describe("GcpSection", () => {
  it("states that Google Cloud itself is not read", () => {
    render(<GcpSection result={okResult} />);
    expect(screen.getByRole("heading", { name: /GCP/ })).toBeInTheDocument();
    expect(screen.getByText(/Cloud Run and Cloud Scheduler on Google Cloud are not read/)).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });
  it("shows the failure instead of an empty list when GitHub could not be read", () => {
    render(<GcpSection result={{ ok: false, repo: "a/b", reason: "network", detail: "x" }} />);
    expect(screen.getByText(/Live status unavailable/)).toBeInTheDocument();
    expect(screen.queryAllByRole("article")).toHaveLength(0);
  });
  it("has no accessibility violations", async () => {
    const { container } = render(<GcpSection result={okResult} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
