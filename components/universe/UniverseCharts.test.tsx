import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ActionTimeline, ScoreHeatmap, StateNotice } from "./UniverseCharts";

describe("StateNotice", () => {
  it("says the data is partial rather than showing it as current", () => {
    render(<StateNotice state="partial" />);
    const note = screen.getByRole("status");
    expect(note.getAttribute("data-state")).toBe("partial");
    expect(note.textContent).toMatch(/covered only part/);
  });
});

describe("ActionTimeline", () => {
  it("labels its data date and source in the caption", () => {
    render(
      <ActionTimeline
        source="Alpaca daily bars"
        days={[{ date: "2026-11-27", buy: 2, hold: 3, sell: 1, total: 6 }]}
      />,
    );
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/latest 2026-11-27/);
    expect(screen.getByText(/Source: Alpaca daily bars/)).toBeTruthy();
  });
});

describe("ScoreHeatmap", () => {
  it("renders one labelled tile per ticker in the order given", () => {
    render(
      <ScoreHeatmap
        source="ticker_cards"
        latestDate="2026-11-27"
        cells={[
          { ticker: "AAA", universe: "stock", action: "BUY", score: 80 },
          { ticker: "BBB", universe: "stock", action: "SELL", score: 20 },
        ]}
      />,
    );
    const tiles = screen.getAllByRole("listitem");
    expect(tiles.map((t) => t.textContent)).toEqual(["AAA", "BBB"]);
  });
});
