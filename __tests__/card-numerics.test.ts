/**
 * ticker_cards.numerics — the raw RSI, ADX and bar close a producer measured
 * on the same bar as the card's tokens. Before this, both card writers stored
 * `{}`, so the Hold/Fold index could only show dashes for RSI, ADX and price
 * even though the hydration rows carried the numbers.
 */
import { describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({ calls: [] as { text: string; values: unknown[] }[] }));
vi.mock("@/lib/db", () => ({
  default: async (strings: TemplateStringsArray, ...values: unknown[]) => {
    captured.calls.push({ text: strings.join("?"), values });
    return [{ ticker: "SEB" }];
  },
}));

import { cardNumerics } from "@/lib/shared/card-policy";
import { upsertCards, type StoredCard } from "@/lib/ticker-cards-db";

describe("cardNumerics", () => {
  it("keeps finite measurements and the last close", () => {
    expect(cardNumerics({ rsi: 52.3, adx: 27.9, volatilityPercentile: 18, confluenceScore: 0.4, close: 3422.42 }))
      .toEqual({ rsi: 52.3, adx: 27.9, volatilityPercentile: 18, confluenceScore: 0.4, close: 3422.42 });
  });
  it("turns missing, non-finite and non-numeric values into null, never a guess", () => {
    expect(cardNumerics({ rsi: Number.NaN, adx: Infinity, close: "3422" }))
      .toEqual({ rsi: null, adx: null, volatilityPercentile: null, confluenceScore: null, close: null });
  });
});

describe("upsertCards", () => {
  const card: StoredCard = {
    ticker: "SEB", universe: "stock", horizon: "t1", stateKey: "k", taxonomyVersion: "v1",
    tokens: { direction: "bullish" } as StoredCard["tokens"], score: 1, scoreVersion: "v1", action: "BUY",
    dataQuality: 1, missingFields: [], source: "hydrate-local", sourceRunId: null, barDate: "2026-12-18",
    computedAt: "2026-12-18T22:40:00.000Z", isFinal: true, observedAt: null,
    numerics: { rsi: 52.3, adx: 27.9, close: 3422.42 },
  };

  it("writes the card's numerics and replaces them with the card", async () => {
    captured.calls.length = 0;
    await upsertCards([card]);
    const { text, values } = captured.calls[0];
    expect(values).toContain(JSON.stringify({ rsi: 52.3, adx: 27.9, close: 3422.42 }));
    expect(text).toMatch(/numerics\s+= EXCLUDED\.numerics/);
  });

  it("still writes an empty object for a card without numerics", async () => {
    captured.calls.length = 0;
    await upsertCards([{ ...card, numerics: undefined }]);
    expect(captured.calls[0].values).toContain("{}");
  });
});
