import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DigestPayload } from "@/lib/digest";

// The readers in lib/digest-cache-db.ts run SQL through the `sql` tagged template.
// Mock that layer so the real reader logic runs against rows we control, newest first.
const query = vi.fn();
vi.mock("@/lib/db", () => ({
  default: (...args: unknown[]) => query(...args),
}));

function digest(label: string, signalCount: number): DigestPayload {
  return {
    schemaVersion: 1,
    periodLabel: label,
    signals: Array.from({ length: signalCount }, (_, i) => ({
      id: `S${i}`, ticker: `S${i}`, direction: "neutral", timeframe: "medium", confidence: "low",
      title: "", explanation: "", indicators: [], generatedAt: "2026-12-19T00:00:00Z", isStale: false,
    })) as DigestPayload["signals"],
    generatedAt: "2026-12-19T00:00:00Z",
    sources: ["gcp3-signals"],
  };
}

describe("digest-cache-db readers skip an empty newest row", () => {
  beforeEach(() => {
    query.mockReset();
  });

  it("getLatestDigestAnyAge returns the newest populated row when the newest row is empty", async () => {
    const { getLatestDigestAnyAge } = await import("@/lib/digest-cache-db");
    query.mockResolvedValue([
      { payload: digest("empty newest", 0), generated_at: "2026-12-19T06:00:00Z" },
      { payload: digest("populated older", 54), generated_at: "2026-12-18T20:00:00Z" },
    ]);
    const result = await getLatestDigestAnyAge();
    expect(result?.periodLabel).toBe("populated older");
    expect(result?.signals.length).toBe(54);
  });

  it("getLatestDigest returns the newest populated fresh row when the newest fresh row is empty", async () => {
    const { getLatestDigest } = await import("@/lib/digest-cache-db");
    query.mockResolvedValue([
      { payload: digest("empty fresh", 0), generated_at: "2026-12-19T06:00:00Z" },
      { payload: digest("populated fresh", 12), generated_at: "2026-12-19T05:55:00Z" },
    ]);
    const result = await getLatestDigest();
    expect(result?.periodLabel).toBe("populated fresh");
  });

  it("keeps the newest row when no stored row has signals (nothing to fall back to)", async () => {
    const { getLatestDigestAnyAge } = await import("@/lib/digest-cache-db");
    query.mockResolvedValue([
      { payload: digest("empty newest", 0), generated_at: "2026-12-19T06:00:00Z" },
      { payload: digest("empty older", 0), generated_at: "2026-12-18T20:00:00Z" },
    ]);
    const result = await getLatestDigestAnyAge();
    expect(result?.periodLabel).toBe("empty newest");
  });

  it("returns null when there are no rows", async () => {
    const { getLatestDigestAnyAge } = await import("@/lib/digest-cache-db");
    query.mockResolvedValue([]);
    expect(await getLatestDigestAnyAge()).toBeNull();
  });
});
