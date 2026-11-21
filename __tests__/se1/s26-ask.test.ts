import { describe, expect, it } from "vitest";
import { askS26, S26_SYNTHETIC_INPUT } from "@/lib/shared/se1/s26-ask";

describe("/scans?ask= S26 bridge", () => {
  it("runs S26-015 on the labelled synthetic fixture", () => {
    const r = askS26("Which of these is forming a tightening base?");
    expect(r.kind).toBe("ran");
    if (r.kind !== "ran" || !r.result.ok) throw new Error("expected a run");
    expect(r.s26_id).toBe("S26-015");
    expect(r.result.rows[0]).toMatchObject({ ticker: "SYNTH", evidence_level: "E0", provenance: { source: "synthetic-fixture" } });
  });

  it("selects nothing for unrelated or opposite-intent questions", () => {
    expect(askS26("is the 50 day above the 200 day").kind).toBe("none");
    expect(askS26("falling channel with no base").kind).toBe("none");
  });

  it("surfaces a blocked result, not a row, when input is stale", () => {
    const r = askS26("base?", { ...S26_SYNTHETIC_INPUT, cutoff: "2026-03-01" });
    if (r.kind !== "ran" || !r.result.ok) throw new Error("expected a run");
    expect(r.result.rows).toEqual([]);
    expect(r.result.blocked[0].reason).toMatch(/^stale/);
  });
});
