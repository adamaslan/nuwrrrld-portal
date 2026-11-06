import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadHistoricalReplay } from "@/lib/historical-replay-store";
import fixtureManifest from "./fixtures/historical-replay-manifest.fixture.json";

const seedHash = "a".repeat(64), engineHash = "b".repeat(64);
const manifest = {
  mode: "reconstructed_point_in_time", decision_start: "2025-11-06", observation_cutoff: "2026-11-05", computed_at: "2026-11-06T05:00:00Z",
  seed_sha256: seedHash, engine_source_sha256: engineHash, warmup_bars: 200, price_return_only: true,
  source: { source: "FIXTURE, not historical returns", adjustment: "fixture", calendar_policy: "fixture", retrieved_at: "2026-11-06T05:00:00Z" },
  mixed_input_basis: false, basis_policy: "single declared price basis",
  signal_suitability_policy: "fixture policy", distinct_input_bases: [{ id: "basis-0", source: "FIXTURE", adjustment: "fixture" }],
  horizons_observed_bars: [1, 5], requested_tickers: 2,
  ledger: [{ ticker: "AAPL", status: "ok", warmup_available: 250, decision_bars: 251, expected_decision_bars: 251, missing_decision_dates: [], unexpected_decision_dates: [], input_sha256: "c".repeat(64), first_decision: "2025-11-06", last_decision: "2026-11-05" }, { ticker: "BTC-USD", status: "missing_history" }],
  pooled_category_strength_horizon: [{ basis: "basis-0", category: "MACD", strength: "BULLISH", horizon_bars: 5, hits: 20, misses: 9, flat: 1, pending: 5, resolved_directional: 30, hit_rate: 20 / 30 }],
};
const tickers = ["AAPL", "BTC-USD"];
const anchors = { seedHash, engineHash };
const now = () => new Date("2026-11-06T12:00:00Z");

describe("historical replay artifact loader", () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), "replay-")); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
  const put = async (body: string, name = "a.json") => { const f = path.join(dir, name); await writeFile(f, body); return f; };

  it("fails closed when server provenance anchors are not configured", async () => {
    const f = await put(JSON.stringify({ expected: { tickers }, manifest }));
    const res = await loadHistoricalReplay(f, now, {});
    if (res.status !== "invalid_run") throw new Error("expected invalid_run");
    expect(res.reason).toMatch(/anchors not configured/);
  });
  it("treats a missing artifact as not computed, not an error", async () => {
    expect(await loadHistoricalReplay(path.join(dir, "absent.json"), now, anchors)).toEqual({ status: "not_computed", view: null });
  });
  it("rejects non-JSON and malformed envelopes without throwing", async () => {
    expect((await loadHistoricalReplay(await put("{nope"), now, anchors)).status).toBe("invalid_run");
    expect((await loadHistoricalReplay(await put(JSON.stringify({ manifest })), now, anchors)).status).toBe("invalid_run");
    expect((await loadHistoricalReplay(await put(JSON.stringify({ expected: { tickers: [1] }, manifest })), now, anchors)).status).toBe("invalid_run");
  });
  it("anchors come from the server, never the artifact: self-pinned hashes are ignored", async () => {
    // An artifact attesting garbage anchors for itself must still validate against the SERVER anchors.
    const selfPinned = { expected: { tickers, seedHash: "0".repeat(64), engineHash: "0".repeat(64) }, manifest };
    const res = await loadHistoricalReplay(await put(JSON.stringify(selfPinned)), now, anchors);
    expect(res.status).toBe("partial");
    expect(res.view?.productionPriorEligible).toBe(false);
    expect(res.view?.label).toMatch(/not a live track record/);
  });
  it("a manifest whose real hash mismatches the server anchors is invalid", async () => {
    const res = await loadHistoricalReplay(await put(JSON.stringify({ expected: { tickers }, manifest })), now, { seedHash: "d".repeat(64), engineHash });
    expect(res.status).toBe("invalid_run");
  });
  it("rejects symlinks and oversize artifacts", async () => {
    const real = await put(JSON.stringify({ expected: { tickers }, manifest }), "real.json");
    const link = path.join(dir, "link.json");
    await symlink(real, link);
    const linked = await loadHistoricalReplay(link, now, anchors);
    if (linked.status !== "invalid_run") throw new Error("expected invalid_run");
    expect(linked.reason).toMatch(/symlink|unreadable/);
    const big = await put(" ".repeat(8 * 1024 * 1024 + 1), "big.json");
    const oversize = await loadHistoricalReplay(big, now, anchors);
    if (oversize.status !== "invalid_run") throw new Error("expected invalid_run");
    expect(oversize.reason).toMatch(/too large/);
  });
  it("a manifest dated after today is invalid (no future-dated research)", async () => {
    const early = () => new Date("2026-11-04T00:00:00Z");
    expect((await loadHistoricalReplay(await put(JSON.stringify({ expected: { tickers }, manifest })), early, anchors)).status).toBe("invalid_run");
  });
  it("parses the real 954-row runner manifest end to end (contract proof)", async () => {
    const realTickers = fixtureManifest.ledger.map((r: { ticker: string }) => r.ticker);
    const realAnchors = {
      seedHash: "fe8b1e54f42d54cb48f0bcff573e5b45c48dcacebc4233bd31e41009667b74f8",
      engineHash: fixtureManifest.engine_source_sha256,
    };
    const envelope = JSON.stringify({ expected: { tickers: realTickers }, manifest: fixtureManifest });
    const res = await loadHistoricalReplay(await put(envelope), now, realAnchors);
    expect(res.status).toBe("partial");
    expect(res.view?.requested).toBe(954);
    expect(res.view?.complete).toBe(7);
    expect(res.view?.missing).toBe(947);
    expect(res.view?.unsupported).toBe(0);
    expect(res.view?.mixedInputBasis).toBe(true);
    expect(res.view?.buckets.length).toBe(588);
    expect(res.view?.productionPriorEligible).toBe(false);
  });
});

describe("GET /api/research/historical-replay", () => {
  const authMock = vi.fn();
  const currentUserMock = vi.fn();
  const flagMock = vi.fn();
  const loadMock = vi.fn();
  const adminUser = {
    primaryEmailAddressId: "e1",
    emailAddresses: [{ id: "e1", emailAddress: "owner@example.com", verification: { status: "verified" } }],
  };
  beforeEach(() => {
    vi.resetModules();
    authMock.mockReset(); currentUserMock.mockReset(); flagMock.mockReset(); loadMock.mockReset();
    vi.doMock("@clerk/nextjs/server", () => ({ auth: authMock, currentUser: currentUserMock }));
    vi.doMock("@/lib/flags", () => ({ flagLive: flagMock }));
    vi.doMock("@/lib/historical-replay-store", () => ({ loadHistoricalReplay: loadMock }));
    process.env.NULOGDASH_ADMIN_EMAILS = "owner@example.com";
  });
  afterEach(() => {
    vi.doUnmock("@clerk/nextjs/server"); vi.doUnmock("@/lib/flags"); vi.doUnmock("@/lib/historical-replay-store");
    delete process.env.NULOGDASH_ADMIN_EMAILS;
  });

  it("is 204 and reads nothing while the dark-launch flag is off", async () => {
    flagMock.mockReturnValue(false);
    const { GET } = await import("@/app/api/research/historical-replay/route");
    const res = await GET();
    expect(res.status).toBe(204);
    expect(authMock).not.toHaveBeenCalled();
    expect(loadMock).not.toHaveBeenCalled();
  });
  it("is 401 for a signed-out caller when the flag is live", async () => {
    flagMock.mockReturnValue(true);
    authMock.mockResolvedValue({ userId: null });
    const { GET } = await import("@/app/api/research/historical-replay/route");
    expect((await GET()).status).toBe(401);
    expect(loadMock).not.toHaveBeenCalled();
  });
  it("is 403 for a signed-in NON-admin: any user is not enough for private research", async () => {
    flagMock.mockReturnValue(true);
    authMock.mockResolvedValue({ userId: "u1" });
    currentUserMock.mockResolvedValue({
      primaryEmailAddressId: "e1",
      emailAddresses: [{ id: "e1", emailAddress: "stranger@example.com", verification: { status: "verified" } }],
    });
    const { GET } = await import("@/app/api/research/historical-replay/route");
    expect((await GET()).status).toBe(403);
    expect(loadMock).not.toHaveBeenCalled();
  });
  it("is 403 when the admin allowlist is unset (fails closed)", async () => {
    delete process.env.NULOGDASH_ADMIN_EMAILS;
    flagMock.mockReturnValue(true);
    authMock.mockResolvedValue({ userId: "u1" });
    currentUserMock.mockResolvedValue(adminUser);
    const { GET } = await import("@/app/api/research/historical-replay/route");
    expect((await GET()).status).toBe(403);
    expect(loadMock).not.toHaveBeenCalled();
  });
  it("returns the loader result uncached for an admin when live", async () => {
    flagMock.mockReturnValue(true);
    authMock.mockResolvedValue({ userId: "u1" });
    currentUserMock.mockResolvedValue(adminUser);
    loadMock.mockResolvedValue({ status: "not_computed", view: null });
    const { GET } = await import("@/app/api/research/historical-replay/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ status: "not_computed", view: null });
  });
});
