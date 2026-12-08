import { describe, expect, it } from "vitest";
import {
  buildRepairMessage,
  numericCrossCheck,
  tradeLogicSanity,
  validateStructuredVerdict,
} from "@/lib/council-validate";
import { parseStructuredVerdict, type StructuredVerdict } from "@/lib/council-verdict";

const BRIEF = [
  "QUESTION: should I trade AAPL",
  "=== LIVE SIGNAL DATA (AAPL) ===",
  "Confluence score: 72",
  "RULES (choose from these only):",
  '[C1] "RSI 28.40 with rising volume signals a bounce" — swing-notes.md',
].join("\n");

function verdict(overrides: Partial<StructuredVerdict> = {}): StructuredVerdict {
  return {
    outlook: "bullish",
    because: '[C1] says "RSI 28.40 with rising volume signals a bounce"',
    invalidation: "close below 182.00",
    execution: "entry 185.00 / stop 182.00 / target 195.00",
    ...overrides,
  };
}

describe("numericCrossCheck", () => {
  it("passes when every number in the verdict is grounded in the brief", () => {
    // 185.00, 182.00, 195.00 aren't literally in BRIEF but 28.40 and 72 are —
    // use a verdict whose numbers are all present in the brief.
    const grounded = verdict({
      because: '[C1] says "RSI 28.40 with rising volume signals a bounce"',
      invalidation: "confluence score below 72",
      execution: "entry n/a / stop n/a / target n/a",
    });
    expect(numericCrossCheck(grounded, BRIEF)).toEqual([]);
  });

  it("flags a number invented by the model", () => {
    const flags = numericCrossCheck(
      verdict({ because: '[C1] says "RSI 31.2 confirms the setup"' }),
      BRIEF,
    );
    expect(flags.length).toBeGreaterThan(0);
    expect(flags[0].field).toBe("BECAUSE");
    expect(flags[0].message).toContain("31.2");
  });

  it("tolerates numbers within ±1%", () => {
    const flags = numericCrossCheck(
      verdict({
        because: '[C1] says "confluence near 72.3"',
        invalidation: "confluence score below 72",
        execution: "entry n/a / stop n/a / target n/a",
      }),
      BRIEF,
    );
    expect(flags).toEqual([]);
  });

  it("regression: treats a comma thousands-separator as one number, not two (PR #37 review)", () => {
    const grounded = verdict({
      because: '[C1] says "target 18,500.00 aligns with the range"',
      invalidation: "confluence score below 72",
      execution: "entry n/a / stop n/a / target 18,500.00",
    });
    const briefWithLargeNumber = `${BRIEF}\nTarget zone: 18500.00`;
    // If the comma split "18,500" into "18" and "500", "500" would be an
    // orphan flag even though the intended number (18500.00) is grounded.
    expect(numericCrossCheck(grounded, briefWithLargeNumber)).toEqual([]);
  });

  it("compares leading-dot fractions by numeric value, not their digit suffix", () => {
    const fractional = verdict({ because: "probability .75", invalidation: "n/a", execution: "n/a" });
    expect(numericCrossCheck(fractional, "probability 0.75")).toEqual([]);
    expect(numericCrossCheck(fractional, "probability 75")).toHaveLength(1);
    expect(numericCrossCheck(verdict({ because: "probability 0.75", invalidation: "n/a", execution: "n/a" }), "probability .75")).toEqual([]);
    const negative = verdict({ because: "return -.75", invalidation: "n/a", execution: "n/a" });
    expect(numericCrossCheck(negative, "return -0.75")).toEqual([]);
    expect(numericCrossCheck(negative, "return -75")).toHaveLength(1);
  });

  it("grounds scientific notation as one value, not mantissa and exponent fragments", () => {
    const scientific = verdict({ because: "volume 1e3", invalidation: "n/a", execution: "n/a" });
    expect(numericCrossCheck(scientific, "volume 1000")).toEqual([]);
    expect(numericCrossCheck(verdict({ because: "volume 1000", invalidation: "n/a", execution: "n/a" }), "volume 1e3")).toEqual([]);
    expect(numericCrossCheck(verdict({ because: "return -7.5e-1", invalidation: "n/a", execution: "n/a" }), "return -0.75")).toEqual([]);
  });

  it("does not ground a scientific value from its separate mantissa and exponent", () => {
    expect(numericCrossCheck(verdict({ because: "volume 1e3", invalidation: "n/a", execution: "n/a" }), "values 1 and 3")).toHaveLength(1);
  });

  it.each([
    [0.005, 0.01, 1],
    [-0.005, -0.01, 1],
    [0.009, 0.01, 1],
    [0.001, 0, 1],
    [0.01005, 0.01, 0],
    [-0.01005, -0.01, 0],
    [0, 0, 0],
  ])("uses relative one-percent tolerance for %s against %s", (candidate, grounded, count) => {
    expect(numericCrossCheck(verdict({ because: `return ${candidate}`, invalidation: "n/a", execution: "n/a" }), `return ${grounded}`)).toHaveLength(count);
  });

  it("does not flag the id inside [C1] as an invented number", () => {
    const groundedOnly = verdict({
      because: '[C1] says "RSI 28.40 with rising volume signals a bounce"',
      invalidation: "confluence score below 72",
      execution: "entry n/a / stop n/a / target n/a",
    });
    // If [C1]'s "1" were treated as data, this would flag — it must not.
    expect(numericCrossCheck(groundedOnly, BRIEF)).toEqual([]);
  });
});

describe("tradeLogicSanity", () => {
  it("flags an ordered plan whose stop is untradably far from entry", () => {
    const flags = tradeLogicSanity(verdict({ execution: "entry 128 / stop 71 / target 134" }));
    expect(flags).toHaveLength(1);
    expect(flags[0].message).toContain("45% from entry");
  });
  it("accepts a stop at the distance limit", () => {
    expect(tradeLogicSanity(verdict({ execution: "entry 100 / stop 60 / target 120" }))).toEqual([]);
  });
  it("passes a correctly ordered long", () => {
    expect(tradeLogicSanity(verdict())).toEqual([]);
  });

  it("flags a long with stop above entry", () => {
    const flags = tradeLogicSanity(
      verdict({ execution: "entry 185.00 / stop 190.00 / target 195.00" }),
    );
    expect(flags).toHaveLength(1);
    expect(flags[0].message).toContain("stop < entry < target");
  });

  it("passes a correctly ordered short (bearish)", () => {
    const flags = tradeLogicSanity(
      verdict({ outlook: "bearish", execution: "entry 185.00 / stop 190.00 / target 175.00" }),
    );
    expect(flags).toEqual([]);
  });

  it("flags a short with target above entry", () => {
    const flags = tradeLogicSanity(
      verdict({ outlook: "bearish", execution: "entry 185.00 / stop 190.00 / target 195.00" }),
    );
    expect(flags).toHaveLength(1);
    expect(flags[0].message).toContain("target < entry < stop");
  });

  it("checks full grouped prices instead of accepting truncated prefixes", () => {
    expect(tradeLogicSanity(verdict({ execution: "entry 1,000 / stop 0.5 / target 900" }))).toHaveLength(1);
    expect(tradeLogicSanity(verdict({ execution: "entry $1,000.25 / stop $900.50 / target $1,100.75" }))).toEqual([]);
    expect(tradeLogicSanity(verdict({ outlook: "bearish", execution: "entry 1,000 / stop 1,100 / target 900" }))).toEqual([]);
    expect(tradeLogicSanity(verdict({ outlook: "bearish", execution: "entry 1,000 / stop 900 / target 1,100" }))).toHaveLength(1);
  });

  it("preserves comma-delimited fields and trailing decimal points", () => {
    expect(tradeLogicSanity(verdict({ execution: "entry 100, stop 110, target 90" }))).toHaveLength(1);
    expect(tradeLogicSanity(verdict({ execution: "entry 100. / stop 110. / target 90." }))).toHaveLength(1);
  });

  it("preserves leading-dot decimal prices", () => {
    expect(tradeLogicSanity(verdict({ execution: "entry .75 / stop .5 / target .9" }))).toEqual([]);
    expect(tradeLogicSanity(verdict({ execution: "entry .75 / stop .9 / target .5" }))).toHaveLength(1);
  });

  it.each([
    ["bullish", "entry 1e3 / stop 0.5 / target 900", 1],
    ["bullish", "entry 1e3 / stop 900 / target 1.1e3", 0],
    ["bearish", "entry 1E+3 / stop 1.1e3 / target 900", 0],
    ["bearish", "entry 1e3 / stop 900 / target 1.1e3", 1],
    ["bullish", "entry 7.5e-1 / stop .5 / target .9", 0],
  ] as const)("checks full scientific prices for %s: %s", (outlook, execution, count) => {
    expect(tradeLogicSanity(verdict({ outlook, execution }))).toHaveLength(count);
  });

  it.each([
    ["bullish", "entry 100\nstop 110\ntarget 120", 1],
    ["bearish", "entry 100\r\nstop 90\r\ntarget 80", 1],
    ["bullish", "entry 100\nstop 90\ntarget 120", 0],
    ["bearish", "entry 100\nstop 110\ntarget 80", 0],
  ] as const)("checks multiline %s prices: %s", (outlook, execution, count) => {
    expect(tradeLogicSanity(verdict({ outlook, execution }))).toHaveLength(count);
  });

  it("checks multiline execution through the actual structured parser", () => {
    const parsed = parseStructuredVerdict("OUTLOOK: bullish\nBECAUSE: levels 100 110 120\nINVALIDATION: below 110\nEXECUTION: entry 100\nstop 110\ntarget 120");
    expect(parsed).not.toBeNull();
    expect(validateStructuredVerdict(parsed!, "levels 100 110 120")).toEqual([
      expect.objectContaining({ field: "EXECUTION", message: expect.stringContaining("stop < entry < target") }),
    ]);
  });

  it("skips neutral calls and unparseable execution fields", () => {
    expect(tradeLogicSanity(verdict({ outlook: "neutral" }))).toEqual([]);
    expect(tradeLogicSanity(verdict({ execution: "entry n/a / stop n/a / target n/a" }))).toEqual([]);
  });
});

describe("validateStructuredVerdict + buildRepairMessage", () => {
  it("combines both checks and produces a mechanical, non-evaluative message", () => {
    const bad = verdict({
      because: '[C1] says "RSI 31.2 confirms the setup"', // ungrounded number
      invalidation: "confluence score below 72", // grounded — no flag
      execution: "entry 72.3 / stop 72.4 / target 72.5", // grounded, but misordered for a long
    });
    const flags = validateStructuredVerdict(bad, BRIEF);
    expect(flags.length).toBe(2);

    const message = buildRepairMessage(flags);
    expect(message).not.toMatch(/please improve/i);
    expect(message).toContain("31.2");
    expect(message).toContain("stop < entry < target");
  });
});
