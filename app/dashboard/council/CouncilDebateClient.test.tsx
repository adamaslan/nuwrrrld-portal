import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CouncilDebateClient } from "./CouncilDebateClient";

function res(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body } as unknown as Response;
}

const RESULT = {
  sessionId: "s1",
  ticker: "NVDA",
  seats: [
    { seat: "T1", answer: "OUTLOOK: bullish", critique: null, model: "m-a" },
    { seat: "RISK", answer: "OUTLOOK: bearish", critique: "DECIDER: the 50-day trend", model: "m-b" },
  ],
  degradedSeats: ["MACRO"],
  synthesis: "Council leans bullish with a risk caveat.",
  verdict: { direction: "bullish", confidence: "low", horizon: "3-12m", invalidation: "Close below 100" },
  quota: { used: 2, limit: 5 },
};

async function ask() {
  const user = userEvent.setup();
  render(<CouncilDebateClient />);
  await user.type(screen.getByLabelText("Question"), "Hold or fold?");
  await user.type(screen.getByLabelText(/Ticker/), "nvda");
  await user.click(screen.getByRole("button", { name: "Convene the council" }));
}

describe("CouncilDebateClient", () => {
  beforeEach(() => {
    global.fetch = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  it("disables the button until a question is typed", async () => {
    render(<CouncilDebateClient />);
    const btn = screen.getByRole("button", { name: "Convene the council" });
    expect(btn).toBeDisabled();
    await userEvent.setup().type(screen.getByLabelText("Question"), "x");
    expect(btn).toBeEnabled();
  });

  it("posts the question and renders every round, the synthesis and the verdict", async () => {
    vi.mocked(global.fetch).mockResolvedValue(res(RESULT));
    await ask();

    const [url, init] = vi.mocked(global.fetch).mock.calls[0];
    expect(url).toBe("/api/council/deliberate");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ question: "Hold or fold?", ticker: "nvda" });

    expect(await screen.findByText("OUTLOOK: bullish")).toBeInTheDocument();
    expect(screen.getByText("OUTLOOK: bearish")).toBeInTheDocument();
    expect(screen.getByText("DECIDER: the 50-day trend")).toBeInTheDocument();
    expect(screen.getByText("Council leans bullish with a risk caveat.")).toBeInTheDocument();
    expect(screen.getByText("Close below 100")).toBeInTheDocument();
    expect(screen.getByText(/No answer this run from: MACRO/)).toBeInTheDocument();
    expect(screen.getByText(/2\/5 council runs used/)).toBeInTheDocument();
  });

  it("says so when no seats disagreed instead of showing an empty round 2", async () => {
    vi.mocked(global.fetch).mockResolvedValue(
      res({ ...RESULT, seats: [RESULT.seats[0]], degradedSeats: [] }),
    );
    await ask();
    expect(await screen.findByText(/did not split on direction/)).toBeInTheDocument();
  });

  it("shows the daily limit on 429", async () => {
    vi.mocked(global.fetch).mockResolvedValue(res({ error: "quota_exceeded", used: 5, limit: 5 }, 429));
    await ask();
    expect(await screen.findByRole("alert")).toHaveTextContent("Daily council limit reached (5/5)");
  });

  it("shows the upgrade message on 403 and the no-grounding message on 422", async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(res({ error: "upgrade_required" }, 403));
    await ask();
    expect(await screen.findByRole("alert")).toHaveTextContent("Upgrade to Pro");
  });

  it("surfaces a no-grounding refusal's own message", async () => {
    vi.mocked(global.fetch).mockResolvedValue(res({ error: "no_grounding", ticker: "ZZZ", message: "No stored data for ZZZ." }, 422));
    await ask();
    expect(await screen.findByRole("alert")).toHaveTextContent("No stored data for ZZZ.");
  });

  it("reports a failed synthesis neutrally, without promising a refund or a charge", async () => {
    vi.mocked(global.fetch).mockResolvedValue(res({ error: "Council synthesis unavailable" }, 503));
    await ask();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The Chair could not synthesize this run. Try again shortly.");
    expect(alert.textContent).not.toMatch(/counted|refund|limit/i);
  });

  it("handles a network failure", async () => {
    vi.mocked(global.fetch).mockRejectedValue(new Error("boom"));
    await ask();
    expect(await screen.findByRole("alert")).toHaveTextContent("Network error");
  });
});
