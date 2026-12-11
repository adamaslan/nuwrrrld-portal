import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => ({ userId: "user_1" })),
  currentUser: vi.fn(async () => ({
    primaryEmailAddress: { emailAddress: "founder@example.com" },
    emailAddresses: [{ emailAddress: "founder@example.com" }],
  })),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

import BetaPage from "./page";

describe("BetaPage", () => {
  it("does not advertise a Schwab connection that does not exist in the product", async () => {
    render(await BetaPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(/what we're fixing this week/i)).toBeInTheDocument();
    expect(screen.queryByText(/schwab/i)).not.toBeInTheDocument();
  });

  it("still lists real in-progress work and the feedback channels", async () => {
    render(await BetaPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(/faster signal digest load time/i)).toBeInTheDocument();
    expect(screen.getByText(/discord\.gg\/nuwrrrld/i)).toBeInTheDocument();
  });
});
