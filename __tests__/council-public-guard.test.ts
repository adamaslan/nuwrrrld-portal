import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  fetchTickerEntry: vi.fn(),
  callCouncilSeat: vi.fn(),
  checkAndIncrementDemoQuota: vi.fn(),
  releaseDemoQuota: vi.fn(),
  getCachedDemoAnswer: vi.fn(),
  saveDemoAnswer: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ default: Object.assign(() => Promise.resolve([]), { transaction: () => Promise.resolve([]) }) }));
vi.mock("@/lib/shared/signal-lookup", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/shared/signal-lookup")>();
  return { ...real, fetchTickerEntry: mocks.fetchTickerEntry };
});
vi.mock("@/lib/openrouter", () => ({ callCouncilSeat: mocks.callCouncilSeat }));
vi.mock("@/lib/public-demo", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/shared/public-demo-policy")>();
  return {
    hashIp: real.hashIp,
    clientIpFromHeaders: real.clientIpFromHeaders,
    checkAndIncrementDemoQuota: mocks.checkAndIncrementDemoQuota,
    releaseDemoQuota: mocks.releaseDemoQuota,
    getCachedDemoAnswer: mocks.getCachedDemoAnswer,
    saveDemoAnswer: mocks.saveDemoAnswer,
  };
});
vi.mock("@/lib/flags", () => ({ flagLive: () => true }));
import { POST } from "@/app/api/council/public/route";

const req = (ticker: string) =>
  new NextRequest("https://example.test/api/council/public", { method: "POST", body: JSON.stringify({ ticker }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("OPENROUTER_API_KEY", "k");
  vi.stubEnv("IP_HASH_SECRET", "s");
  mocks.getCachedDemoAnswer.mockResolvedValue(null);
  mocks.checkAndIncrementDemoQuota.mockResolvedValue(true);
  mocks.callCouncilSeat.mockResolvedValue({ answer: "a", model: "m" });
  mocks.saveDemoAnswer.mockResolvedValue(undefined);
});

describe("council/public signal guard (PR #491)", () => {
  it("refunds and 503s when no signal entry exists at all", async () => {
    mocks.fetchTickerEntry.mockResolvedValue(null);
    const res = await POST(req("AAPL"));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "signal_data_unavailable" });
    expect(mocks.releaseDemoQuota).toHaveBeenCalledTimes(1);
    expect(mocks.callCouncilSeat).not.toHaveBeenCalled();
  });

  it("refunds and 503s when the entry has no usable brief text", async () => {
    mocks.fetchTickerEntry.mockResolvedValue({ foo: "bar" });
    const res = await POST(req("AAPL"));
    expect(res.status).toBe(503);
    expect(mocks.releaseDemoQuota).toHaveBeenCalledTimes(1);
    expect(mocks.callCouncilSeat).not.toHaveBeenCalled();
  });

  it("still serves a stale/outage entry without touching quota release", async () => {
    mocks.fetchTickerEntry.mockResolvedValue({ ai_action: "HOLD", ai_summary: "quiet tape" });
    const res = await POST(req("AAPL"));
    expect(res.status).toBe(200);
    expect(mocks.releaseDemoQuota).not.toHaveBeenCalled();
    expect(mocks.callCouncilSeat).toHaveBeenCalledTimes(1);
  });

  it("refunds when the model call fails after good signal data", async () => {
    mocks.fetchTickerEntry.mockResolvedValue({ ai_action: "HOLD" });
    mocks.callCouncilSeat.mockRejectedValue(new Error("provider down"));
    const res = await POST(req("AAPL"));
    expect(res.status).toBe(503);
    expect(mocks.releaseDemoQuota).toHaveBeenCalledTimes(1);
  });
});
