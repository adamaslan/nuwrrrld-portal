import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { Greeting, greetingForHour } from "./Greeting";

describe("greetingForHour", () => {
  it("uses morning before noon, afternoon before 5pm, evening after", () => {
    expect(greetingForHour(0)).toBe("Good morning");
    expect(greetingForHour(11)).toBe("Good morning");
    expect(greetingForHour(12)).toBe("Good afternoon");
    expect(greetingForHour(16)).toBe("Good afternoon");
    expect(greetingForHour(17)).toBe("Good evening");
    expect(greetingForHour(23)).toBe("Good evening");
  });
});

describe("Greeting", () => {
  it("resolves to the greeting for the browser's local hour", async () => {
    render(<Greeting firstName="Adam" />);
    const expected = greetingForHour(new Date().getHours());
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: `${expected}, Adam.` })).toBeInTheDocument(),
    );
  });
});
