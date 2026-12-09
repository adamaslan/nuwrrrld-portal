import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// The 2026-12-08 production finding: a beta-program Pro user saw "Plan: Free"
// plus an "Upgrade to Pro" button on /dashboard/billing while the dashboard
// header said "Pro · all features unlocked". The billing page must resolve
// the tier the same way the dashboard does (pending-beta grants included).

const mockCurrentUser = vi.fn();
vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => ({ userId: "user_test" })),
  currentUser: () => mockCurrentUser(),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
const mockHasPendingEmailBeta = vi.fn();
vi.mock("@/lib/beta-email-registry", () => ({
  hasPendingEmailBeta: (user: unknown) => mockHasPendingEmailBeta(user),
}));

import BillingPage from "./page";

describe("BillingPage", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows Pro, not Free + Upgrade, for a beta-program Pro user", async () => {
    mockCurrentUser.mockResolvedValue({ publicMetadata: { subscription_status: "free" } });
    mockHasPendingEmailBeta.mockResolvedValue(true);
    render(await BillingPage());

    expect(screen.getByText("Pro")).toBeInTheDocument();
    expect(screen.queryByText("Upgrade to Pro")).not.toBeInTheDocument();
    expect(screen.getByText(/through the beta program/)).toBeInTheDocument();
    // The payment status row still tells the truth about Stripe.
    expect(screen.getByText("free")).toBeInTheDocument();
  });

  it("keeps Free + Upgrade for a genuinely free user", async () => {
    mockCurrentUser.mockResolvedValue({ publicMetadata: { subscription_status: "free" } });
    mockHasPendingEmailBeta.mockResolvedValue(false);
    render(await BillingPage());

    expect(screen.getByText("Free")).toBeInTheDocument();
    expect(screen.getByText("Upgrade to Pro")).toBeInTheDocument();
  });

  it("shows Pro with the manage-billing button for a paying user", async () => {
    mockCurrentUser.mockResolvedValue({
      publicMetadata: { subscription_status: "active", stripe_customer_id: "cus_123" },
    });
    mockHasPendingEmailBeta.mockResolvedValue(false);
    render(await BillingPage());

    expect(screen.getByText("Pro")).toBeInTheDocument();
    expect(screen.queryByText("Upgrade to Pro")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /manage subscription/i })).toBeInTheDocument();
  });
});
