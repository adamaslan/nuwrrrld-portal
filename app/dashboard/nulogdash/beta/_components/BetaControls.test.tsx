import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { axe } from "jest-axe";

vi.mock("@/lib/nulogdash-beta-actions", () => ({
  grantBeta: vi.fn(),
  renewBeta: vi.fn(),
  revokeBeta: vi.fn(),
  revokePendingBeta: vi.fn(),
}));

import { grantBeta, renewBeta, revokeBeta } from "@/lib/nulogdash-beta-actions";
import { GrantForm, TesterTable } from "./BetaControls";

describe("GrantForm", () => {
  it("disables granting when the admin has no second factor", () => {
    render(<GrantForm canMutate={false} />);
    expect(screen.getByRole("button", { name: /add to beta/i })).toBeDisabled();
  });

  it("enables granting for an MFA'd admin", () => {
    render(<GrantForm canMutate />);
    expect(screen.getByRole("button", { name: /add to beta/i })).toBeEnabled();
  });

  it("keeps optional fields collapsed and submits only the email by default", async () => {
    vi.mocked(grantBeta).mockResolvedValue({ ok: true, message: "Added" });
    render(<GrantForm canMutate />);
    expect(screen.getByText("Optional expiry and note").closest("details")).not.toHaveAttribute("open");
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "tester@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to beta" }));
    await waitFor(() => expect(grantBeta).toHaveBeenCalledWith({ email: "tester@example.com", expiresAt: "", note: "" }));
  });

  it("shows a normal signup link only after an explicit successful submission", async () => {
    vi.mocked(grantBeta).mockResolvedValue({ ok: true, message: "Email added", signupUrl: "/sign-up?redirect_url=/dashboard" });
    render(<GrantForm canMutate />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "tester@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to beta" }));
    await waitFor(() => expect(screen.getByRole("link", { name: "Signup link (no access token)" })).toHaveAttribute("href", "/sign-up?redirect_url=/dashboard"));
    expect(screen.getByText(/Beta requires a verified primary email/)).toBeVisible();
  });

  it("has no accessibility violations", async () => {
    const { container } = render(<GrantForm canMutate />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

const expired = {
  userId: "user_tester", email: "tester@example.com", renewalEmail: "tester@example.com",
  grantedAt: "2026-10-13", expiresAt: "2026-12-12", active: false, note: "Keep me",
};
const permanent = {
  userId: "user_other", email: "other@example.com", renewalEmail: null,
  grantedAt: "2026-10-01", expiresAt: null, active: true, note: null,
};

describe("TesterTable", () => {
  it("requires a date and explicit save for the selected tester, and keeps server errors visible", async () => {
    vi.mocked(renewBeta).mockResolvedValueOnce({ ok: false, error: "Grant changed. Refresh before renewing." });
    render(<TesterTable grants={[expired, permanent]} canMutate />);
    expect(screen.queryByRole("button", { name: "Renew other@example.com" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Renew tester@example.com" }));
    const input = screen.getByLabelText("New expiry (UTC)");
    expect(input).toBeRequired();
    expect(input).toHaveValue("");
    expect(renewBeta).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "2099-03-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save renewal" }));
    await waitFor(() => expect(renewBeta).toHaveBeenCalledWith({
      userId: expired.userId, expectedEmail: expired.renewalEmail, expectedExpiry: expired.expiresAt, expiresAt: "2099-03-01",
    }));
    expect(await screen.findByText("Grant changed. Refresh before renewing.")).toBeVisible();
  });

  it("filters by email and status, and restores the full list when cleared", () => {
    render(<TesterTable grants={[expired, permanent]} canMutate />);
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "expired" } });
    expect(screen.getByText(expired.email)).toBeVisible();
    expect(screen.queryByText(permanent.email)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Find a tester"), { target: { value: "not-a-tester" } });
    expect(screen.getByText("No testers match these filters.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText(permanent.email)).toBeVisible();
  });

  it("requires confirmation before revoking and cancellation writes nothing", () => {
    render(<TesterTable grants={[expired]} canMutate />);
    fireEvent.click(screen.getByRole("button", { name: "Revoke tester@example.com" }));
    expect(screen.getByRole("button", { name: "Confirm revoke" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(revokeBeta).not.toHaveBeenCalled();
  });

  it("keeps row actions disabled without MFA", () => {
    render(<TesterTable grants={[expired]} canMutate={false} />);
    expect(screen.getByRole("button", { name: "Renew tester@example.com" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Revoke tester@example.com" })).toBeDisabled();
  });
});
