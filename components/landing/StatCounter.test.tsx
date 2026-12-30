import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  setupIntersectionMocking,
  mockAllIsIntersecting,
  resetIntersectionMocking,
  destroyIntersectionMocking,
} from "react-intersection-observer/test-utils";
import { StatCounter } from "./StatCounter";
import { setReducedMotion } from "@/test/reducedMotion";

describe("StatCounter", () => {
  beforeEach(() => {
    setupIntersectionMocking(vi.fn);
  });

  afterEach(() => {
    resetIntersectionMocking();
    destroyIntersectionMocking();
    setReducedMotion(false);
    vi.restoreAllMocks();
  });

  it("under prefers-reduced-motion, renders the final value immediately with no animation", () => {
    setReducedMotion(true);
    render(<StatCounter value={1200} prefix="+" suffix="%" />);
    expect(screen.getByText("+1200%")).toBeInTheDocument();
  });

  it("starts at 0 before the element scrolls into view", () => {
    setReducedMotion(false);
    render(<StatCounter value={500} />);
    expect(screen.getByText("0")).toBeInTheDocument();
  });

  it("counts up to the final value once in view", async () => {
    setReducedMotion(false);
    render(<StatCounter value={100} durationMs={50} />);
    mockAllIsIntersecting(true);

    await vi.waitFor(() => expect(screen.getByText("100")).toBeInTheDocument(), { timeout: 2000 });
  });

  it("only triggers once (triggerOnce) — re-leaving view doesn't reset it to 0", async () => {
    setReducedMotion(false);
    render(<StatCounter value={42} durationMs={50} />);
    mockAllIsIntersecting(true);
    await vi.waitFor(() => expect(screen.getByText("42")).toBeInTheDocument(), { timeout: 2000 });

    mockAllIsIntersecting(false);
    expect(screen.getByText("42")).toBeInTheDocument();
  });
});

describe("StatCounter server render", () => {
  it("renders the real value in server HTML, not 0", async () => {
    const { renderToString } = await import("react-dom/server");
    const html = renderToString(<StatCounter value={1064} />);
    expect(html).toContain("1064");
    expect(html).not.toMatch(/>0</);
  });

  it("stays at the value when already visible on mount (no flash to 0)", () => {
    setReducedMotion(false);
    const spy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 40, height: 20, top: 10, bottom: 30, left: 0, right: 40, x: 0, y: 10, toJSON: () => ({}) } as DOMRect);
    render(<StatCounter value={77} />);
    expect(screen.getByText("77")).toBeInTheDocument();
    spy.mockRestore();
  });

  it("shows a new value on a counter that was visible at mount", () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 10, height: 10, top: 0, bottom: 10 } as DOMRect);
    const { container, rerender } = render(<StatCounter value={5} />);
    rerender(<StatCounter value={288} />);
    expect(container.textContent).toBe("288");
    rect.mockRestore();
  });
});
