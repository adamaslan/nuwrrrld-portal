import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SignalStandouts } from "./SignalStandouts";
import type { Standouts } from "@/lib/shared/signal-standouts";

const full: Standouts = {
  strongest: [{ ticker: "HACK", value: 1, direction: "bullish" }, { ticker: "CCC", value: -0.9, direction: "bearish" }],
  moves: [{ ticker: "BOAT", value: -6.82, direction: "bearish" }],
  leaders: [{ ticker: "HACK", value: 99.3, direction: "bullish" }],
};
const empty: Standouts = { strongest: [], moves: [], leaders: [] };

describe("SignalStandouts", () => {
  it("names every picked fund in the chart text", () => {
    const { container } = render(<SignalStandouts standouts={full} yearLabel="Trailing 365 calendar days" />);
    const desc = container.querySelector("desc")!.textContent!;
    expect(desc).toContain("HACK +1.00");
    expect(desc).toContain("CCC -0.90");
    expect(screen.getByText("Top signals, Trailing 365 calendar days")).toBeTruthy();
  });

  it("shows an honest empty state for each chart", () => {
    render(<SignalStandouts standouts={empty} yearLabel="1y" />);
    expect(screen.getByText("No fresh signals with a score yet.")).toBeTruthy();
    expect(screen.getByText("No fresh 1-day returns to compare.")).toBeTruthy();
    expect(screen.getByText("No 1-year returns for the top signals yet.")).toBeTruthy();
  });

  it("scrolls to the card when a bar is clicked", () => {
    const card = document.createElement("div");
    card.id = "signal-HACK";
    card.scrollIntoView = vi.fn();
    document.body.appendChild(card);
    const { container } = render(<SignalStandouts standouts={full} yearLabel="1y" />);
    fireEvent.click(container.querySelector(".standout-row")!);
    expect(card.scrollIntoView).toHaveBeenCalled();
    card.remove();
  });
});
