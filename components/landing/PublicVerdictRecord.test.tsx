import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { PublicVerdictRecordContent } from "./PublicVerdictRecord";

vi.mock("@/lib/council-db", () => ({ recentPublicVerdictRecord: vi.fn() }));

describe("PublicVerdictRecordContent", () => {
  it("shows the full rolling direction counts and links the latest public call", () => {
    render(
      <PublicVerdictRecordContent
        record={{
          total: 12,
          bullish: 5,
          bearish: 4,
          neutral: 3,
          latestTicker: "NVDA",
          latestAt: "2026-11-05T14:10:00.000Z",
        }}
      />,
    );

    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText(/not a win rate/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "$NVDA verdict →" })).toHaveAttribute("href", "/verdict/NVDA");
  });

  it("shows an explicit empty state instead of zero-valued claims", () => {
    render(<PublicVerdictRecordContent record={null} />);

    expect(screen.getByText("No public ticker verdicts have been recorded in the last 30 days.")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });
});
