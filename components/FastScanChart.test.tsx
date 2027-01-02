import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { FastScanChart } from "./FastScanChart";

const closes = { dates: ["2026-12-26", "2026-12-29", "2026-12-30"], values: [10, 12, 11] };

describe("FastScanChart (F22)", () => {
  it("draws the line with a labelled image, an event dot and a level line", () => {
    const { container } = render(<FastScanChart closes={closes} eventDate="2026-12-29" level={11.5} label="Broke support" />);
    const svg = screen.getByRole("img", { name: /Broke support: last 3 closes from 2026-12-26 to 2026-12-30/ });
    expect(svg).toBeTruthy();
    expect(container.querySelector("path")).toBeTruthy();
    expect(container.querySelector("circle")).toBeTruthy();
    expect(container.querySelector("line")).toBeTruthy();
  });

  it("omits the dot and level line when the event and level are absent", () => {
    const { container } = render(<FastScanChart closes={closes} eventDate={null} level={null} label="X" />);
    expect(container.querySelector("circle")).toBeNull();
    expect(container.querySelector("line")).toBeNull();
  });

  it("renders nothing with fewer than two closes", () => {
    const { container } = render(<FastScanChart closes={{ dates: ["2026-12-30"], values: [10] }} eventDate={null} level={null} label="X" />);
    expect(container.querySelector("svg")).toBeNull();
  });
});
