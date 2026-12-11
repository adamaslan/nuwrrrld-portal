import { describe, expect, it } from "vitest";
import { adaptLiveSignals, DIGEST_SCHEMA_VERSION, normaliseDigest, signalsRunHeader } from "@/lib/digest";

const FRESH = new Date().toISOString();

function payload(symbols: Record<string, Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  return { date: "2026-07-01", updated: FRESH, symbols, ...extra };
}

describe("adaptLiveSignals — response envelope", () => {
  it.each([
    ["null", null],
    ["a string", "nope"],
    ["a number", 42],
  ])("rejects %s as a response", (_label, raw) => {
    expect(() => adaptLiveSignals(raw)).toThrow("Invalid /signals response");
  });

  it.each([
    ["missing", {}],
    ["an array", { symbols: [] }],
    ["null", { symbols: null }],
  ])("rejects a symbols field that is %s", (_label, raw) => {
    expect(() => adaptLiveSignals(raw)).toThrow("symbols must be a plain object");
  });

  it("stamps the schema version, period label and source", () => {
    const d = adaptLiveSignals(payload({ AAPL: {} }));
    expect(d.schemaVersion).toBe(DIGEST_SCHEMA_VERSION);
    expect(d.periodLabel).toBe("Signals for 2026-07-01");
    expect(d.sources).toEqual(["gcp3-signals"]);
    expect(d.generatedAt).toBe(FRESH);
  });

  it("produces an empty signal list for an empty symbols map", () => {
    expect(adaptLiveSignals(payload({})).signals).toEqual([]);
  });
});

describe("adaptLiveSignals — ticker resolution", () => {
  it("falls back to the map key when the record omits `symbol`", () => {
    expect(adaptLiveSignals(payload({ MSFT: {} })).signals[0].ticker).toBe("MSFT");
  });

  it("prefers the map key over the record's own `symbol` (map key is authoritative)", () => {
    expect(adaptLiveSignals(payload({ TSLA: { symbol: "WRONG" } })).signals[0].ticker).toBe("TSLA");
  });

  it("falls back to the record's `symbol` only when the map key is blank", () => {
    expect(adaptLiveSignals(payload({ "  ": { symbol: "TSLA" } })).signals[0].ticker).toBe("TSLA");
  });

  it("trims and upper-cases the ticker", () => {
    expect(adaptLiveSignals(payload({ "  nvda  ": {} })).signals[0].ticker).toBe("NVDA");
  });

  it("uses the ticker as the id, falling back to a positional id when blank", () => {
    const signals = adaptLiveSignals(payload({ AAPL: {}, "  ": { symbol: "   " } })).signals;
    expect(signals[0].id).toBe("AAPL");
    expect(signals[1].id).toBe("signal-1");
  });
});

describe("adaptLiveSignals — direction and confidence mapping", () => {
  it.each([
    ["BUY", "bullish"],
    ["SELL", "bearish"],
    ["HOLD", "neutral"],
    ["", "neutral"],
  ] as const)("maps ai_action %s to %s", (action, direction) => {
    expect(adaptLiveSignals(payload({ X: { ai_action: action } })).signals[0].direction).toBe(direction);
  });

  it("maps ai_action case-insensitively", () => {
    expect(adaptLiveSignals(payload({ X: { ai_action: "buy" } })).signals[0].direction).toBe("bullish");
  });

  it("passes through a valid confidence and defaults an invalid one to low", () => {
    expect(adaptLiveSignals(payload({ X: { ai_confidence: "HIGH" } })).signals[0].confidence).toBe("high");
    expect(adaptLiveSignals(payload({ X: { ai_confidence: "wat" } })).signals[0].confidence).toBe("low");
  });

  it("always emits a medium timeframe (the live feed carries no timeframe)", () => {
    expect(adaptLiveSignals(payload({ X: {} })).signals[0].timeframe).toBe("medium");
  });
});

describe("adaptLiveSignals — nested signals array", () => {
  it("extracts indicator names and non-empty detail reasons", () => {
    const s = adaptLiveSignals(
      payload({
        X: {
          signals: [
            { signal: "RSI", detail: "oversold" },
            { signal: "MACD", detail: "" },
          ],
        },
      }),
    ).signals[0];
    expect(s.indicators).toEqual(["RSI", "MACD"]);
    expect(s.reasons).toEqual(["oversold"]);
  });

  it("omits reasons entirely when no detail text is present", () => {
    const s = adaptLiveSignals(payload({ X: { signals: [{ signal: "RSI" }] } })).signals[0];
    expect(s.reasons).toBeUndefined();
  });

  it("discards non-object entries in the signals array", () => {
    const s = adaptLiveSignals(
      payload({ X: { signals: [null, "junk", ["nested"], { signal: "ADX" }] } }),
    ).signals[0];
    expect(s.indicators).toEqual(["ADX"]);
  });

  it("tolerates a non-array signals field", () => {
    const s = adaptLiveSignals(payload({ X: { signals: "not-an-array" } })).signals[0];
    expect(s.indicators).toEqual([]);
  });
});

describe("adaptLiveSignals — counts and provenance", () => {
  it("emits signalCounts only when all three counts are numbers", () => {
    const complete = adaptLiveSignals(
      payload({ X: { bull_count: 3, bear_count: 1, signal_count: 4 } }),
    ).signals[0];
    expect(complete.signalCounts).toEqual({ bullish: 3, bearish: 1, total: 4 });

    const partial = adaptLiveSignals(payload({ X: { bull_count: 3, bear_count: 1 } })).signals[0];
    expect(partial.signalCounts).toBeUndefined();
  });

  it("keeps a numeric confluence score and drops a non-numeric one", () => {
    expect(adaptLiveSignals(payload({ X: { confluence_score: 0.91 } })).signals[0].score).toBe(0.91);
    expect(adaptLiveSignals(payload({ X: { confluence_score: "0.91" } })).signals[0].score).toBeUndefined();
  });

  it("keeps engine_version only when it is a string", () => {
    expect(adaptLiveSignals(payload({ X: { engine_version: "v2" } })).signals[0].engineVersion).toBe("v2");
    expect(adaptLiveSignals(payload({ X: { engine_version: 2 } })).signals[0].engineVersion).toBeUndefined();
  });
});

describe("adaptLiveSignals — staleness precedence", () => {
  it.each([
    ["fresh", false],
    ["stale", true],
    ["unknown", true],
  ] as const)("trusts the backend data_quality_score %s over the timestamp heuristic", (score, isStale) => {
    // Timestamp is fresh, so the heuristic alone would say "not stale" — the
    // backend's own verdict must win, because it reflects the true cache age.
    const s = adaptLiveSignals(payload({ X: { data_quality_score: score } })).signals[0];
    expect(s.dataQualityScore).toBe(score);
    expect(s.isStale).toBe(isStale);
  });

  it("falls back to the timestamp heuristic when the backend omits the field", () => {
    const fresh = adaptLiveSignals(payload({ X: {} })).signals[0];
    expect(fresh.dataQualityScore).toBeUndefined();
    expect(fresh.isStale).toBe(false);

    const old = new Date(Date.now() - 27 * 60 * 60 * 1000).toISOString();
    expect(adaptLiveSignals(payload({ X: {} }, { updated: old })).signals[0].isStale).toBe(true);
  });

  it("treats an unparsable timestamp as stale", () => {
    expect(
      adaptLiveSignals(payload({ X: {} }, { updated: "not-a-date" })).signals[0].isStale,
    ).toBe(true);
  });

  it("ignores an unrecognised data_quality_score and uses the heuristic instead", () => {
    const s = adaptLiveSignals(payload({ X: { data_quality_score: "bogus" } })).signals[0];
    expect(s.dataQualityScore).toBeUndefined();
    expect(s.isStale).toBe(false);
  });
});

describe("adaptLiveSignals — per-ticker generatedAt (closes the batch-timestamp blind spot)", () => {
  // /signals' symbols map DOES carry a per-symbol `updated` field on every
  // entry (confirmed against a live gcp3 response, 2026-08-18) — the adapter
  // previously ignored it and used only the batch-wide `updated` for every
  // ticker's generatedAt/isStale. If one ticker's own scoring pipeline lagged
  // (e.g. a stale price fetch upstream of gcp3) while the rest of the batch
  // refreshed on time, the batch-wide timestamp still looked fresh and
  // isStale stayed false for every ticker, that one included — the failure
  // class behind a signal card showing "1d +4.17%" that doesn't match
  // reality. Fixed: adaptLiveSignals now reads entry.updated per ticker and
  // only falls back to the batch-wide `updated` when a ticker omits it
  // (older/partial backend responses).
  it("uses each ticker's own `updated` field for generatedAt, not the batch-wide one", () => {
    const stale = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();
    const d = adaptLiveSignals(
      payload({ SOXX: { updated: stale }, AAPL: {} }),
    );
    const soxx = d.signals.find((s) => s.ticker === "SOXX")!;
    const aapl = d.signals.find((s) => s.ticker === "AAPL")!;
    expect(soxx.generatedAt).toBe(stale);
    expect(aapl.generatedAt).toBe(FRESH);
    expect(soxx.generatedAt).not.toBe(aapl.generatedAt);
  });

  it("a ticker whose own `updated` is stale is flagged stale even though the batch envelope is fresh", () => {
    const stale = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();
    const d = adaptLiveSignals(
      payload({ SOXX: { updated: stale }, AAPL: {} }),
    );
    const soxx = d.signals.find((s) => s.ticker === "SOXX")!;
    const aapl = d.signals.find((s) => s.ticker === "AAPL")!;
    expect(soxx.isStale).toBe(true);
    expect(aapl.isStale).toBe(false);
  });

  it("falls back to the batch-wide `updated` when a ticker omits its own", () => {
    const d = adaptLiveSignals(payload({ SOXX: {}, AAPL: {} }));
    expect(d.signals.find((s) => s.ticker === "SOXX")!.generatedAt).toBe(FRESH);
    expect(d.signals.find((s) => s.ticker === "AAPL")!.generatedAt).toBe(FRESH);
  });

  it("falls back to the batch-wide `updated` when a ticker's own `updated` is unparsable", () => {
    const d = adaptLiveSignals(
      payload({ SOXX: { updated: "not-a-date" } }, { updated: FRESH }),
    );
    expect(d.signals[0].generatedAt).toBe(FRESH);
  });

  it("EXPOSE-turned-CONFIRMED: a ticker with its own stale data_quality_score is still flagged stale", () => {
    // data_quality_score still takes precedence over the timestamp heuristic
    // when present — this behavior is unchanged by the per-ticker timestamp
    // fix, just re-verified alongside it.
    const d = adaptLiveSignals(
      payload({ SOXX: { data_quality_score: "stale" }, AAPL: {} }),
    );
    const soxx = d.signals.find((s) => s.ticker === "SOXX")!;
    const aapl = d.signals.find((s) => s.ticker === "AAPL")!;
    expect(soxx.isStale).toBe(true);
    expect(aapl.isStale).toBe(false);
  });
});

describe("adaptLiveSignals — run provenance (asOfDate / lastRunAt)", () => {
  it("records the trading date as asOfDate and the batch updated as lastRunAt", () => {
    const d = adaptLiveSignals({
      date: "2026-11-02",
      updated: "2026-11-01T01:21:06.411914+00:00",
      symbols: { XLP: {} },
    });
    expect(d.asOfDate).toBe("2026-11-02");
    expect(d.lastRunAt).toBe("2026-11-01T01:21:06.411914+00:00");
  });

  it("sets lastRunAt to null when the backend omits `updated` (never fabricates a run time)", () => {
    const d = adaptLiveSignals({ date: "2026-11-02", symbols: { XLP: {} } });
    expect(d.lastRunAt).toBeNull();
    expect(d.asOfDate).toBe("2026-11-02");
  });

  it("sets lastRunAt to null when `updated` is not a parseable timestamp", () => {
    const d = adaptLiveSignals({ date: "2026-11-02", updated: "not-a-date", symbols: { XLP: {} } });
    expect(d.lastRunAt).toBeNull();
  });
});

describe("signalsRunHeader", () => {
  it("shows the actual run time in market timezone with the trading day as context", () => {
    const label = signalsRunHeader({
      lastRunAt: "2026-11-01T01:21:06.411914+00:00",
      generatedAt: "2026-11-01T01:21:06.411914+00:00",
      asOfDate: "2026-11-02",
    });
    // 01:21 UTC on Nov 1 = 9:21 PM EDT on Oct 31 (before the Nov 1, 2026 DST fallback)
    expect(label).toBe("Signals last run Oct 31, 2026, 9:21 PM EDT · for trading day 2026-11-02");
  });

  it("does not trust generatedAt for digests saved before lastRunAt existed", () => {
    const label = signalsRunHeader({
      lastRunAt: undefined,
      generatedAt: "2026-11-01T01:21:06.411914+00:00",
      asOfDate: undefined,
    });
    expect(label).toBe("Signals last run: time unknown");
  });

  it("says time unknown rather than showing a calendar date when no run timestamp exists", () => {
    const label = signalsRunHeader({ lastRunAt: null, generatedAt: "garbage", asOfDate: "2026-11-02" });
    expect(label).toBe("Signals last run: time unknown · for trading day 2026-11-02");
    expect(label).not.toContain("Signals for");
  });

  it("never shows the adapter's request time as a run: lastRunAt null beats a VALID generatedAt", () => {
    // Freshly adapted payload whose source omitted `updated`: generatedAt here is
    // the request time, not a run time - it must NOT be displayed.
    const label = signalsRunHeader({
      lastRunAt: null,
      generatedAt: "2026-11-01T19:00:00Z",
      asOfDate: "2026-11-02",
    });
    expect(label).toBe("Signals last run: time unknown · for trading day 2026-11-02");
  });
});

describe("signal freshness without a source timestamp", () => {
  const sym = { AAPL: { ai_action: "BUY", signals: [] } };

  it.each([
    ["missing", {}],
    ["unparsable", { updated: "garbage" }],
  ])("marks signals stale when batch `updated` is %s", (_label, extra) => {
    const d = adaptLiveSignals({ date: "2026-07-01", symbols: sym, ...extra });
    expect(d.lastRunAt).toBeNull();
    expect(d.signals[0].isStale).toBe(true);
  });

  it("still trusts the backend's data_quality_score over a missing timestamp", () => {
    const d = adaptLiveSignals({ date: "2026-07-01", symbols: { AAPL: { data_quality_score: "fresh" } } });
    expect(d.signals[0].isStale).toBe(false);
  });

  it("keeps a recent batch timestamp fresh", () => {
    expect(adaptLiveSignals(payload(sym)).signals[0].isStale).toBe(false);
  });

  it("normaliseDigest marks a signal with no generated_at stale", () => {
    const d = normaliseDigest({ signals: [{ ticker: "AAPL" }] }, []);
    expect(d.signals[0].isStale).toBe(true);
  });
});
