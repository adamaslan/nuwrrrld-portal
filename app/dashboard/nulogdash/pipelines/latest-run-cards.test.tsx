import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

// The database holds more newer rows of one pipeline than the "Recent runs"
// page can show, plus one older row for another. The fake answers the
// per-pipeline query with one row each, and the recent-runs query with the
// newest rows only, as Postgres would.
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

vi.mock("@/lib/db", () => ({
  default: (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    const newest = [...db.rows].sort((a, b) => String(b.run_at).localeCompare(String(a.run_at)));
    if (text.includes("DISTINCT ON (pipeline)")) {
      return Promise.resolve(newest.filter((r, i) => newest.findIndex((o) => o.pipeline === r.pipeline) === i));
    }
    return Promise.resolve(newest.slice(0, Number(values[0])));
  },
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: "user_test" }),
  currentUser: async () => ({}),
}));
vi.mock("@/lib/nulogdash", () => ({ isNulogdashAdmin: () => true, canPerformAdminAction: () => false }));
vi.mock("@/lib/paper-status-db", () => ({ getPaperAccountStatuses: async () => [] }));
vi.mock("@/lib/github-actions-status", () => ({ getRepoActions: async () => null }));
vi.mock("../ReportComponents", () => ({ NulogdashTabs: () => null }));
vi.mock("./_components/TriggerControls", () => ({ TriggerControls: () => null }));
vi.mock("./_components/PaperTradingSection", () => ({ PaperTradingSection: () => null }));
vi.mock("./_components/LiveActions", () => ({ GcpSection: () => null, LiveWorkflowLine: () => null }));

import PipelineRunsPage from "./page";
import { PIPELINE_LABEL } from "./RunComponents";

function row(n: number, pipeline: string, runAt: string) {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    pipeline,
    run_at: runAt,
    dry_run: false,
    session: null,
    items_total: 7,
    items_ai: 3,
    models: {},
    summary: {},
    outcome_counts: { ok: 3, fail: 1 },
  };
}

describe("pipeline cards", () => {
  beforeEach(() => {
    db.rows = [
      ...Array.from({ length: 60 }, (_, i) =>
        row(i, "followed-tickers", `2026-12-30T12:${String(i).padStart(2, "0")}:00Z`)),
      row(100, "precompute-ai", "2026-12-01T12:00:00Z"),
    ];
  });

  it("shows the last run of a pipeline older than the newest 50 rows", async () => {
    render(await PipelineRunsPage({ searchParams: Promise.resolve({}) }));
    const section = screen.getByRole("region", { name: "Model pipelines" });
    const card = within(section).getByText(PIPELINE_LABEL["precompute-ai"]!).closest(".nld-card") as HTMLElement;

    expect(card).not.toHaveTextContent("Never run");
    expect(card).toHaveTextContent("7 items");
    // A pipeline with no row at all still says so.
    const idle = within(section).getByText(PIPELINE_LABEL["followed-tickers-judge"]!).closest(".nld-card") as HTMLElement;
    expect(idle).toHaveTextContent("Never run");
  });
});
