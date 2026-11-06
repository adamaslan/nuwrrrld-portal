import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadHistoricalReplay } from "@/lib/historical-replay-store";

const seedHash = "a".repeat(64), engineHash = "b".repeat(64);
const manifest = {
  mode: "reconstructed_point_in_time", decision_start: "2025-11-06", observation_cutoff: "2026-11-05", computed_at: "2026-11-06T05:00:00Z",
  seed_sha256: seedHash, engine_source_sha256: engineHash, warmup_bars: 200, price_return_only: true,
  source: { source: "FIXTURE, not historical returns", adjustment: "fixture", calendar_policy: "fixture", retrieved_at: "2026-11-06T05:00:00Z" },
  mixed_input_basis: false, basis_policy: "single declared price basis",
  signal_suitability_policy: "fixture policy", distinct_input_bases: [{ source: "FIXTURE", adjustment: "fixture" }],
  horizons_observed_bars: [1, 5], requested_tickers: 2,
  ledger: [{ ticker: "AAPL", status: "ok", warmup_available: 250, decision_bars: 251, expected_decision_bars: 251, missing_decision_dates: [], unexpected_decision_dates: [], input_sha256: "c".repeat(64), first_decision: "2025-11-06", last_decision: "2026-11-05" }, { ticker: "BTC-USD", status: "missing_history" }],
  pooled_category_strength_horizon: [{ basis: "basis-0", category: "MACD", strength: "BULLISH", horizon_bars: 5, hits: 20, misses: 9, flat: 1, pending: 5, resolved_directional: 30, hit_rate: 20 / 30 }],
};
const expected = { tickers: ["AAPL", "BTC-USD"], seedHash, engineHash };
const now = () => new Date("2026-11-06T12:00:00Z");

describe("historical replay artifact loader", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "replay-")); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
  const put = async (body: string) => { const f = path.join(dir, "a.json"); await writeFile(f, body); return f; };

  it("treats a missing artifact as not computed, not an error", async () => {
    expect(await loadHistoricalReplay(path.join(dir, "absent.json"), now)).toEqual({ status: "not_computed", view: null });
  });
  it("rejects non-JSON and malformed envelopes without throwing", async () => {
    expect((await loadHistoricalReplay(await put("{nope"), now)).status).toBe("invalid_run");
    expect((await loadHistoricalReplay(await put(JSON.stringify({ manifest })), now)).status).toBe("invalid_run");
    expect((await loadHistoricalReplay(await put(JSON.stringify({ expected: { tickers: [1] }, manifest })), now)).status).toBe("invalid_run");
  });
  it("delegates validation: wrong pinned hash is invalid, matching artifact is partial research", async () => {
    const bad = { expected: { ...expected, seedHash: "d".repeat(64) }, manifest };
    expect((await loadHistoricalReplay(await put(JSON.stringify(bad)), now)).status).toBe("invalid_run");
    const ok = await loadHistoricalReplay(await put(JSON.stringify({ expected, manifest })), now);
    expect(ok.status).toBe("partial");
    expect(ok.view?.productionPriorEligible).toBe(false);
    expect(ok.view?.label).toMatch(/not a live track record/);
  });
  it("a manifest dated after today is invalid (no future-dated research)", async () => {
    const early = () => new Date("2026-11-04T00:00:00Z");
    expect((await loadHistoricalReplay(await put(JSON.stringify({ expected, manifest })), early)).status).toBe("invalid_run");
  });
});

describe("GET /api/research/historical-replay", () => {
  const authMock = vi.fn();
  const flagMock = vi.fn();
  const loadMock = vi.fn();
  beforeEach(() => {
    vi.resetModules();
    authMock.mockReset(); flagMock.mockReset(); loadMock.mockReset();
    vi.doMock("@clerk/nextjs/server", () => ({ auth: authMock }));
    vi.doMock("@/lib/flags", () => ({ flagLive: flagMock }));
    vi.doMock("@/lib/historical-replay-store", () => ({ loadHistoricalReplay: loadMock }));
  });
  afterEach(() => { vi.doUnmock("@clerk/nextjs/server"); vi.doUnmock("@/lib/flags"); vi.doUnmock("@/lib/historical-replay-store"); });

  it("is 204 and reads nothing while the dark-launch flag is off", async () => {
    flagMock.mockReturnValue(false);
    const { GET } = await import("@/app/api/research/historical-replay/route");
    const res = await GET();
    expect(res.status).toBe(204);
    expect(authMock).not.toHaveBeenCalled();
    expect(loadMock).not.toHaveBeenCalled();
  });
  it("is 401 for an unauthenticated caller when the flag is live", async () => {
    flagMock.mockReturnValue(true);
    authMock.mockResolvedValue({ userId: null });
    const { GET } = await import("@/app/api/research/historical-replay/route");
    expect((await GET()).status).toBe(401);
    expect(loadMock).not.toHaveBeenCalled();
  });
  it("returns the loader result uncached for a signed-in caller when live", async () => {
    flagMock.mockReturnValue(true);
    authMock.mockResolvedValue({ userId: "u1" });
    loadMock.mockResolvedValue({ status: "not_computed", view: null });
    const { GET } = await import("@/app/api/research/historical-replay/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ status: "not_computed", view: null });
  });
});
