/**
 * se1/s26-runner — one-scan slice: question → recipe → validateRecipe → bounded as-of run → cited evidence rows.
 * Pure; no I/O, no provider calls. Only S26-015 is registered. The registry id is a local alias: it is NOT in
 * se1-catalog and the scan is unvalidated (evidence E0). Nothing in app/ calls this yet.
 */
import { baseWidthVersusDepth, type DailyBar } from "@/lib/shared/se1/bar-only-batch-01";
import { validateRecipe, type Recipe } from "@/lib/shared/se1/external";
import { topScansBehindAnswer } from "@/lib/shared/se1-roadmap2";
import type { ScanRow } from "@/lib/shared/se1-dossier";
import { daysBetween, isTicker, parseIso } from "@/lib/shared/se1/util";

export interface RegistryEntry {
  id: string;
  s26_id: string;
  scan_version: string;
  input: "daily_bars";
  /** Provisional settings, not calibrated. */
  options: { window: number; supportBand: number; maxSupportDrift: number };
  /** The question reads as asking for this scan only if `wants` matches and `against` does not. */
  wants: RegExp;
  against: RegExp;
}

export const S26_REGISTRY: readonly RegistryEntry[] = [
  {
    id: "se1.lvl.s26_base_width_vs_depth",
    s26_id: "S26-015",
    scan_version: "s26-015-provisional",
    input: "daily_bars",
    options: { window: 12, supportBand: 0.01, maxSupportDrift: 0.02 },
    wants: /\b(base|basing|consolidat\w*|tightening)\b/i,
    against: /\b(breakdown|breaking down|falling|downtrend|no base|not (in )?a base)\b/i,
  },
];

// One ticker per run: topScansBehindAnswer keeps one row per scan_id, so more would be silently dropped as duplicates.
export const RUN_LIMITS = { maxTickers: 1, maxBarsPerTicker: 400, maxStaleDays: 5 } as const;

export interface RunInput {
  cutoff: string;
  bars: Readonly<Record<string, readonly DailyBar[]>>;
  /** Provenance label of the data. Synthetic data must say so in `source`. */
  source: string;
  feed: string;
}

export type Blocked = { ticker: string; scan_id: string; reason: string };

export type SelectResult = { selected: Recipe; entry: RegistryEntry } | { selected: null; reason: string };

/** Pick the registered recipe a question asks for. An opposite-intent or unmatched question selects nothing. */
export function selectRecipe(question: string, registry: readonly RegistryEntry[] = S26_REGISTRY): SelectResult {
  for (const entry of registry) {
    if (entry.against.test(question)) return { selected: null, reason: `question asks the opposite of ${entry.s26_id}` };
  }
  const entry = registry.find((e) => e.wants.test(question));
  if (!entry) return { selected: null, reason: "no registered scan matches the question" };
  return { selected: { id: `ask.${entry.s26_id.toLowerCase()}`, scans: [entry.id] }, entry };
}

export type RunResult =
  | { ok: false; stage: "validate" | "input"; errors: string[] }
  | { ok: true; rows: ScanRow[]; blocked: Blocked[]; answer: ReturnType<typeof topScansBehindAnswer> };

/** Validate the recipe, run each scan per ticker at the as-of cutoff, and cite the rows that came out sourced. */
export function runRecipe(
  recipe: Recipe, input: RunInput, registry: readonly RegistryEntry[] = S26_REGISTRY, saved: readonly Recipe[] = [],
): RunResult {
  const known = new Set(registry.map((e) => e.id));
  const v = validateRecipe(recipe, known, saved);
  if (!v.ok) return { ok: false, stage: "validate", errors: v.errors };
  if (parseIso(input.cutoff) === null) return { ok: false, stage: "input", errors: ["cutoff must be a valid ISO date"] };
  const tickers = Object.keys(input.bars);
  if (tickers.length === 0) return { ok: false, stage: "input", errors: ["no tickers supplied"] };
  if (tickers.length > RUN_LIMITS.maxTickers) return { ok: false, stage: "input", errors: [`${tickers.length} tickers, the limit is ${RUN_LIMITS.maxTickers}`] };

  const rows: ScanRow[] = [];
  const blocked: Blocked[] = [];
  const wanted = new Set<string>();
  const visit = (r: Recipe, seen: Set<string>): void => {
    if (seen.has(r.id)) return;
    seen.add(r.id);
    r.scans.forEach((s) => wanted.add(s));
    for (const inc of r.includes ?? []) { const c = saved.find((x) => x.id === inc); if (c) visit(c, seen); }
  };
  visit(recipe, new Set());

  for (const entry of registry.filter((e) => wanted.has(e.id))) {
    for (const ticker of tickers) {
      const block = (reason: string) => blocked.push({ ticker, scan_id: entry.id, reason });
      const bars = input.bars[ticker];
      if (!isTicker(ticker)) { block("invalid ticker"); continue; }
      if (bars.length > RUN_LIMITS.maxBarsPerTicker) { block(`over ${RUN_LIMITS.maxBarsPerTicker} bars`); continue; }
      const visible = bars.filter((b) => b.date <= input.cutoff);
      if (visible.length === 0) { block("missing bars at or before cutoff"); continue; }
      const last = visible.reduce((m, b) => (b.date > m ? b.date : m), visible[0].date);
      const age = daysBetween(last, input.cutoff);
      if (age === null || age > RUN_LIMITS.maxStaleDays) { block(`stale: last bar ${last}, cutoff ${input.cutoff}`); continue; }
      let r;
      try { r = baseWidthVersusDepth(visible, { cutoff: input.cutoff, ...entry.options }); }
      catch (e) { block(e instanceof Error ? e.message : "scan error"); continue; }
      if (r.status !== "computed") { block(r.reason ?? "unsupported"); continue; }
      rows.push({
        scan_id: entry.id, ticker, flag: r.qualifies === true, evidence_level: "E0",
        provenance: { source: input.source, feed: input.feed, as_of: input.cutoff, scan_version: entry.scan_version },
        values: { support_drift: r.support_drift!, first_depth: r.first_depth!, second_depth: r.second_depth!, support_touches: r.support_touches! },
      });
    }
  }
  return { ok: true, rows, blocked, answer: topScansBehindAnswer([...wanted], rows) };
}
