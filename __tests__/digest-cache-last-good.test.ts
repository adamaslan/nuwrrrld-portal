import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DigestPayload, SignalPayload } from "@/lib/digest";

// Last-good recovery against an in-memory stand-in for the two digest tables.
// The upstream /signals fetch always fails, so every request lands on the
// fallback chain. The stand-in honours the populated-only predicate that
// lib/digest-cache-db.ts sends (`payload::jsonb -> 'signals' -> 0 IS NOT NULL`),
// so the rows the reader can see match what Postgres would return. Mock data only.

interface DigestRow { payload: DigestPayload; generated_at: string }
interface UserRow { payload: DigestPayload; expires_at: string }

const POPULATED_PREDICATE = "-> 'signals' -> 0";

const db = {
  global: [] as DigestRow[],
  users: new Map<string, UserRow>(),
};

function newestFirst(rows: DigestRow[]): DigestRow[] {
  return [...rows].sort((a, b) => Date.parse(b.generated_at) - Date.parse(a.generated_at));
}

vi.mock("@/lib/db", () => ({
  default: async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    if (text.includes("FROM user_digest_cache")) {
      const row = db.users.get(values[0] as string);
      return row && Date.parse(row.expires_at) > Date.now() ? [row] : [];
    }
    if (text.includes("FROM signal_digest_cache")) {
      let rows = newestFirst(db.global);
      if (text.includes(POPULATED_PREDICATE)) {
        rows = rows.filter((r) => r.payload.signals.length > 0);
      }
      if (text.includes("generated_at >")) {
        const ttlMs = Number(values[0]) * 60_000;
        rows = rows.filter((r) => Date.now() - Date.parse(r.generated_at) < ttlMs);
      }
      return rows.slice(0, 1).map(({ payload }) => ({ payload }));
    }
    throw new Error(`unexpected query: ${text}`);
  },
}));

const START = Date.parse("2026-11-27T15:00:00Z");
const MINUTE = 60_000;

function digest(label: string, generatedAt: string, populated = true): DigestPayload {
  const tickers = ["MU", "GLD", "NVDA", "RGTI", "PL"];
  const signals: SignalPayload[] = populated
    ? tickers.map((ticker, i) => ({
        id: `${ticker}-${generatedAt}`,
        ticker,
        direction: i % 2 === 0 ? "bullish" : "bearish",
        timeframe: "short",
        confidence: "high",
        title: `${ticker} signal`,
        explanation: "RSI 61.4 (neutral). MACD histogram positive.",
        indicators: ["RSI", "MACD"],
        generatedAt,
        isStale: false,
      }))
    : [];
  return { schemaVersion: 1, periodLabel: label, signals, generatedAt, sources: ["alpaca-local"] };
}

function row(label: string, generatedAt: string, populated = true): DigestRow {
  return { payload: digest(label, generatedAt, populated), generated_at: generatedAt };
}

async function load() {
  return import("@/lib/digest-cache");
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  vi.stubEnv("MCP_BACKEND_URL", "https://backend.invalid");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("backend down")));
  db.global = [];
  db.users.clear();
  vi.resetModules(); // cold serverless instance: every in-process cache empty
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("getOrFetchDigest — newest populated durable digest wins during an upstream outage", () => {
  it("recovers the older populated digest when the newest durable digest is empty", async () => {
    db.global = [
      row("empty push", "2026-11-26T21:05:00Z", false),
      row("Signals for 2026-11-25", "2026-11-25T21:05:00Z"),
    ];
    const { getOrFetchDigest } = await load();

    const result = await getOrFetchDigest(null);
    expect(result?.periodLabel).toBe("Signals for 2026-11-25");
    expect(result?.degraded).toBe(true);
    expect(result?.signals.length).toBeGreaterThan(0);
  });

  it("finds a populated row buried beneath more than ten newer empty rows", async () => {
    db.global = [
      row("Signals for 2026-11-20", "2026-11-20T21:05:00Z"),
      ...Array.from({ length: 12 }, (_, i) =>
        row(`empty ${i}`, new Date(Date.parse("2026-11-21T00:00:00Z") + i * MINUTE).toISOString(), false),
      ),
    ];
    const { getOrFetchDigest } = await load();

    const result = await getOrFetchDigest(null);
    expect(result?.periodLabel).toBe("Signals for 2026-11-20");
    expect(result?.degraded).toBe(true);
  });

  it("a warm empty in-memory global copy does not mask the durable last-good digest", async () => {
    db.global = [row("Signals for 2026-11-25", "2026-11-25T21:05:00Z")];
    const { getOrFetchDigest, globalDigestCache } = await load();
    globalDigestCache.digest = digest("empty warm copy", new Date(START).toISOString(), false);
    globalDigestCache.pushedAt = START;

    const result = await getOrFetchDigest(null);
    expect(result?.periodLabel).toBe("Signals for 2026-11-25");
    expect(result?.degraded).toBe(true);
  });

  it("a warm empty per-user row does not mask the durable last-good digest", async () => {
    db.global = [row("Signals for 2026-11-25", "2026-11-25T21:05:00Z")];
    db.users.set("user_a", {
      payload: digest("empty user row", new Date(START).toISOString(), false),
      expires_at: new Date(START + 10 * MINUTE).toISOString(),
    });
    const { getOrFetchDigest } = await load();

    const result = await getOrFetchDigest("user_a");
    expect(result?.periodLabel).toBe("Signals for 2026-11-25");
    expect(result?.degraded).toBe(true);
  });

  it("reports unavailable, not recovered cards, when no populated digest exists anywhere", async () => {
    db.global = [
      row("empty push", "2026-11-26T21:05:00Z", false),
      row("older empty", "2026-11-25T21:05:00Z", false),
    ];
    const { getOrFetchDigest } = await load();

    expect(await getOrFetchDigest(null)).toBeNull();
    expect(await getOrFetchDigest("user_a")).toBeNull();
  });

  it("reports unavailable when the durable store has no rows at all", async () => {
    const { getOrFetchDigest } = await load();
    expect(await getOrFetchDigest(null)).toBeNull();
  });

  it("keeps a fresh populated durable digest as a live, non-degraded result", async () => {
    db.global = [
      row("Signals for 2026-11-25", "2026-11-25T21:05:00Z"),
      row("Signals for 2026-11-27 fresh", new Date(START - 5 * MINUTE).toISOString()),
    ];
    const { getOrFetchDigest } = await load();

    const result = await getOrFetchDigest(null);
    expect(result?.periodLabel).toBe("Signals for 2026-11-27 fresh");
    expect(result?.degraded).toBeUndefined();
  });
});
