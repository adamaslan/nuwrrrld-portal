import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FreshnessBadge } from "./FreshnessBadge";

afterEach(() => cleanup());

describe("FreshnessBadge", () => {
  it("shows the data date with no stale marker when within cadence", () => {
    render(<FreshnessBadge asOf="2026-12-03" today="2026-12-04" cadenceDays={4} />);
    expect(screen.getByText(/through 2026-12-03/)).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("marks the data stale with its age once past cadence", () => {
    render(<FreshnessBadge asOf="2026-11-20" today="2026-12-04" cadenceDays={4} />);
    expect(screen.getByRole("status").textContent).toBe("stale · 14 days old");
  });

  it("says the data date is missing when there is none", () => {
    render(<FreshnessBadge asOf={null} today="2026-12-04" cadenceDays={4} />);
    expect(screen.getByText("no data date")).toBeTruthy();
  });

  it("does not claim freshness before the reader's date is known", () => {
    render(<FreshnessBadge asOf="2026-11-20" today={null} cadenceDays={4} />);
    expect(screen.getByText(/through 2026-11-20/)).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
