import { describe, expect, it } from "vitest";
import type { DailyBar } from "@/lib/shared/se1/bar-only-batch-01";
import { RUN_LIMITS, runRecipe, selectRecipe, S26_REGISTRY, type RunInput } from "@/lib/shared/se1/s26-runner";

// SYNTHETIC fixture: hand-built bars, not market data. Two halves, same support, second half shallower.
const highs = [112, 113, 112, 113, 112, 113, 104, 105, 104, 105, 104, 105];
const lows = [99, 100, 99, 100, 99, 100, 99, 100, 99, 100, 99, 100];
const day = (i: number) => `2026-01-${String(i).padStart(2, "0")}`;
const base: DailyBar[] = highs.map((high, i) => ({ date: day(i + 1), open: 105, high, low: lows[i], close: 105, volume: 100 }));
const input = (bars: DailyBar[], cutoff = "2026-01-12"): RunInput =>
  ({ cutoff, bars: { SYNTH: bars }, source: "synthetic-fixture", feed: "none (hand-built)" });
const ask = (q: string) => {
  const s = selectRecipe(q);
  if (!s.selected) throw new Error(s.reason);
  return s.selected;
};

describe("S26-015 slice", () => {
  it("end to end: question → recipe → run → cited, provenance-labelled evidence", () => {
    const r = runRecipe(ask("Which of these is forming a tightening base?"), input(base));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.blocked).toEqual([]);
    expect(r.answer.unresolved).toEqual([]);
    expect(r.answer.rows).toHaveLength(1);
    expect(r.answer.rows[0]).toMatchObject({
      scan_id: S26_REGISTRY[0].id, ticker: "SYNTH", flag: true, evidence_level: "E0",
      provenance: { source: "synthetic-fixture", as_of: "2026-01-12", scan_version: "s26-015-provisional" },
    });
  });

  it("opposite intent selects nothing", () => {
    expect(selectRecipe("Which stocks are in a falling channel with no base?")).toMatchObject({ selected: null });
    expect(selectRecipe("What is the weather?")).toMatchObject({ selected: null });
  });

  it("missing or stale input is a specific blocked result, never a row", () => {
    const none = runRecipe(ask("base?"), input([], "2026-01-12"));
    expect(none).toMatchObject({ ok: true, rows: [], blocked: [{ reason: "missing bars at or before cutoff" }] });
    if (none.ok) expect(none.answer.unresolved).toEqual([S26_REGISTRY[0].id]);
    const stale = runRecipe(ask("base?"), input(base, "2026-02-20"));
    expect(stale).toMatchObject({ ok: true, rows: [] });
    if (stale.ok) expect(stale.blocked[0].reason).toMatch(/^stale: last bar 2026-01-12/);
  });

  it("future bars after the cutoff cannot change the result", () => {
    const future: DailyBar[] = [13, 14, 15].map((i) => ({ date: day(i), open: 50, high: 51, low: 1, close: 50, volume: 100 }));
    const a = runRecipe(ask("base?"), input(base));
    const b = runRecipe(ask("base?"), input([...base, ...future]));
    expect(b).toEqual(a);
  });

  it("unknown or over-budget recipes are rejected before any scan runs", () => {
    expect(runRecipe({ id: "r1", scans: ["se1.lvl.not_registered"] }, input(base))).toMatchObject({ ok: false, stage: "validate" });
    const many = { id: "r2", scans: Array.from({ length: 26 }, (_, i) => `se1.lvl.s${i}`) };
    expect(runRecipe(many, input(base))).toMatchObject({ ok: false, stage: "validate" });
    const two = { ...input(base), bars: { A: base, B: base } };
    expect(RUN_LIMITS.maxTickers).toBe(1);
    expect(runRecipe(ask("base?"), two)).toMatchObject({ ok: false, stage: "input" });
  });
});
