/**
 * Pure helpers for the optional nightly extras on /dashboard/signals. Safe to import in client code.
 * Each extra is optional: a missing or stale one simply does not render.
 */
import { scanReadingCount, type ScanResult } from "@/lib/shared/fast-scans";

export interface FastScansPayload {
  asOf: string;
  version: string;
  fingerprint: string;
  coverage: { tickers: number; ran: number; errored: number; ok: boolean; errorShare: number };
  tickers: Record<string, { asOf: string | null; results: ScanResult[]; closes?: { dates: string[]; values: number[] } }>;
}

export interface SignalExtras {
  scans: FastScansPayload | null;
}

/** The stored scan results for one ticker, or null when none were stored. */
export function scansForTicker(
  extras: SignalExtras | null | undefined,
  ticker: string,
): { asOf: string; results: ScanResult[]; closes: { dates: string[]; values: number[] } | undefined } | null {
  const scans = extras?.scans;
  if (!scans) return null;
  const entry = scans.tickers[ticker];
  if (!entry || !entry.asOf) return null;
  return { asOf: entry.asOf, results: entry.results, closes: entry.closes };
}

/** F09: the collapsed card shows how many scan groups found something. Zero hides the badge. */
export function scanBadge(extras: SignalExtras | null | undefined, ticker: string): number {
  const entry = scansForTicker(extras, ticker);
  return entry ? scanReadingCount(entry.results) : 0;
}

/** F10: true when the ticker has at least one found scan result. */
export function hasScanResult(extras: SignalExtras | null | undefined, ticker: string): boolean {
  const entry = scansForTicker(extras, ticker);
  return !!entry && entry.results.some((r) => r.outcome === "found");
}
