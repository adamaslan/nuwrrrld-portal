import { afterEach, describe, expect, it, vi } from "vitest";
import { UNSUPPORTED_NOTE, stripUnsupportedClaims } from "@/lib/council-claims";
import { CHAIR_VERDICT_SYSTEM, FREE_MODEL_CHAIN, SEAT_MODELS, runSeat, seatSystemPrompt } from "@/lib/openrouter";
import { ARBITRATION_SYSTEM, tryParseArbitrationResponse } from "@/lib/paper-arbitration";
import { parseStructuredVerdict } from "@/lib/council-verdict";
import { parseJudgeResponse } from "@/lib/eval-judge";
import { localSignalChat } from "@/lib/signal-chat-local";

// Sentences copied from the 2026-12-30 production council run.
const QUESTION = "What does an RSI above 70 usually indicate? Test question.";
const RISK =
  "An RSI > 70 is commonly treated as an overbought cue. " +
  "Data from the S&P 500 (2000\u20112023) show that 62 % of days with RSI > 70 were followed by further gains (Bloomberg back\u2011test). " +
  "Limit any short-side trade to 1% of capital and place a stop 2-3% above the entry price.";
const QUANT =
  "RSI above 70 typically indicates overbought conditions. " +
  "Historically, in ranging markets, RSI >70 has a ~60-65% hit-rate for short-term mean reversion (1-5 days). " +
  "In strong uptrends the signal's reliability drops to ~45-50%.";

describe("stripUnsupportedClaims", () => {
  it("drops the invented back-test and keeps the trade sizing", () => {
    const { text, removed } = stripUnsupportedClaims(RISK, QUESTION);
    expect(removed).toBe(1);
    expect(text).not.toMatch(/Bloomberg|62/);
    expect(text).toContain("Limit any short-side trade to 1% of capital");
    expect(text).toContain(UNSUPPORTED_NOTE);
  });

  it("drops invented hit rates and reliability figures", () => {
    const { text, removed } = stripUnsupportedClaims(QUANT, QUESTION);
    expect(removed).toBe(2);
    expect(text).not.toMatch(/60|45/);
    expect(text).toContain("typically indicates overbought conditions");
  });

  it("keeps a statistic that is in the data", () => {
    const answer = "The hit-rate is 58% over 40 signals.";
    const data = "DATA: hit-rate 58% over 40 signals";
    expect(stripUnsupportedClaims(answer, data)).toEqual({ text: answer, removed: 0 });
  });

  it("drops a changed number even when the term is in the data", () => {
    expect(stripUnsupportedClaims("The hit-rate is 71%.", "DATA: hit-rate 58%").removed).toBe(1);
  });

  it.each([
    "OUTLOOK: bearish\nBECAUSE: a back-test shows 80% of cases fell.\nINVALIDATION: close above 72\nEXECUTION: n/a",
    "**INVALIDATION:** A close above 72 invalidates the 80% win rate.",
    'Let me decide.\n{"action":"veto","why":"win rate is only 40%"}',
    'Sure.\n```json\n{"action":"veto","why":"hit-rate is 40%"}\n```',
  ])("never edits a reply that carries a decision: %s", (answer) => {
    expect(stripUnsupportedClaims(answer, "DATA: price 70, level 72")).toEqual({ text: answer, removed: 0 });
  });

  it("puts the note on the critique line it changed", () => {
    const answer = "DECIDER: Price is 70. The hit-rate is 80%.\nIF_RIGHT: momentum holds.\nCHANGE_MY_MIND: a close below 70";
    expect(stripUnsupportedClaims(answer, "DATA: price 70").text).toBe(
      `DECIDER: Price is 70. ${UNSUPPORTED_NOTE}\nIF_RIGHT: momentum holds.\nCHANGE_MY_MIND: a close below 70`,
    );
  });

  it.each(["Historically, risk 1-2% per trade.", "Historically, risk 1% to 2% per trade."])(
    "keeps a sizing range: %s", (answer) => {
      expect(stripUnsupportedClaims(answer, "DATA: price 70")).toEqual({ text: answer, removed: 0 });
    });

  it("checks every source named, not only the first", () => {
    expect(stripUnsupportedClaims("Reuters and Bloomberg indicate weak momentum.", "DATA: Reuters indicates weak momentum.").removed).toBe(1);
  });

  it.each(["No Bloomberg back-test is available in DATA.", "Bloomberg data is not provided."])(
    "keeps a statement that a source is missing: %s", (answer) => {
      expect(stripUnsupportedClaims(answer, "DATA: price 70")).toEqual({ text: answer, removed: 0 });
    });

  it.each([
    "DATA shows no volume reading, so [C1] is unverified.",
    "According to [C1], momentum is not a sell by itself.",
    "The data includes no hit-rate, and nothing was back-tested.",
  ])("keeps honest wording about the data: %s", (answer) => {
    expect(stripUnsupportedClaims(answer, QUESTION)).toEqual({ text: answer, removed: 0 });
  });

  it.each([
    "EXECUTION: Odds favor a fade, so limit the trade to 1% risk with a stop above 72.",
    "Historically $175 has held; a close below 170 voids this.",
    "The odds of a bounce are unclear, so risk 1% of capital.",
    "Historically $175 has held, so place the stop 2% below it.",
  ])("keeps levels and sizing that share a sentence with a claim word: %s", (answer) => {
    expect(stripUnsupportedClaims(answer, QUESTION)).toEqual({ text: answer, removed: 0 });
  });

  it.each([
    "The odds of a pullback are about 80%.",
    "Historically this setup reverses 65% of the time.",
    "Historically, it fails roughly 60%.",
    "It worked 7 out of 10 times.",
    "A study of 500 stocks found 83% rose.",
    "The win rate is 0.62, so risk 1% of capital.",
    "DECIDER: there is an 80% probability of a fade, so risk 1%.",
  ])("still drops an ungrounded figure tied to a claim: %s", (answer) => {
    expect(stripUnsupportedClaims(answer, QUESTION).removed).toBe(1);
  });

  it("leaves a clean answer byte for byte", () => {
    const answer = "Momentum is strong.\n\n- Watch volume.  Stop 2% below entry.";
    expect(stripUnsupportedClaims(answer, QUESTION)).toEqual({ text: answer, removed: 0 });
  });
});

describe("council seats", () => {
  afterEach(() => vi.unstubAllGlobals());

  const reply = (content: string) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })));

  it("never return a made-up statistic, even one the system prompt names", async () => {
    reply(QUANT);
    const result = await runSeat("QUANT", [
      { role: "system", content: seatSystemPrompt("QUANT") },
      { role: "user", content: QUESTION },
    ], "key", undefined, undefined, undefined, { stripClaims: true });
    expect(result.answer).not.toMatch(/60-65|45-50/);
  });

  it("pass a JSON verdict through untouched", async () => {
    const json = '{"direction":"bearish","invalidation":"historically above 72"}';
    reply(json);
    const result = await runSeat("CHAIR", [{ role: "system", content: CHAIR_VERDICT_SYSTEM }, { role: "user", content: QUESTION }], "key");
    expect(result.answer).toBe(json);
  });

  it("keep a paper-trading veto that follows a preamble", async () => {
    reply('Let me decide.\n{"action":"veto","why":"win rate is only 40%"}');
    const result = await runSeat("RISK", [
      { role: "system", content: `${seatSystemPrompt("RISK")} ${ARBITRATION_SYSTEM}` },
      { role: "user", content: QUESTION },
    ], "key");
    expect(tryParseArbitrationResponse(result.answer)?.action).toBe("veto");
  });

  it("leave a verdict field for the validator to repair, not a placeholder", async () => {
    reply("OUTLOOK: bearish\nBECAUSE: [C1] says \"x\"\nINVALIDATION: A close above 72 invalidates the 80% win rate.\nEXECUTION: n/a");
    const result = await runSeat("T1", [{ role: "system", content: seatSystemPrompt("T1") }, { role: "user", content: QUESTION }], "key");
    expect(parseStructuredVerdict(result.answer)?.invalidation).toContain("80% win rate");
  });
});

describe("which calls are filtered", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("leaves a judge grade whole, though it uses the plain QUANT prompt", async () => {
    const grade = [
      "GROUNDING: 0 — studies show this pattern fails.",
      "FALSIFIABILITY: 2 — names a level.",
      "SPECIFICITY: 2 — states a stop.",
      "CONSISTENCY: 2 — matches.",
      "CALIBRATION: 1 — high confidence implies odds of 70%.",
    ].join("\n");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: grade } }] }), { status: 200 })));
    const result = await runSeat("QUANT", [{ role: "system", content: seatSystemPrompt("QUANT") }, { role: "user", content: QUESTION }], "key");
    expect(result.answer).toBe(grade);
    expect(parseJudgeResponse(result.answer)?.total).toBe(7);
  });

  it("filters the signal chat fallback a person reads", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "key");
    vi.stubEnv("MCP_BACKEND_URL", "https://signals.test");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
      String(url).startsWith("https://signals.test")
        ? { ticker: "BOAT", signals: { "1D": { direction: "buy", confidence: 0.55 } } }
        : { choices: [{ message: { content: "The 1D read is buy at 55%. This setup has an 80% win rate." } }] },
    ), { status: 200 })));
    const { answer } = await localSignalChat("BOAT", "Is this a buy?");
    expect(answer).toContain("The 1D read is buy at 55%.");
    expect(answer).not.toContain("80%");
  });
});

describe("configured free models", () => {
  it("no longer names the three ids OpenRouter stopped serving for free", () => {
    const configured = [...FREE_MODEL_CHAIN, ...Object.values(SEAT_MODELS)];
    for (const gone of ["baidu/ernie-5.5-flash-preview:free", "dots-studio/dots-3-note-preview:free", "liquid/lfm-2.5-2.6b:free"]) {
      expect(configured).not.toContain(gone);
    }
    for (const model of configured) expect(model).toMatch(/:free$/);
  });
});
