/**
 * Run the six fast scans over stored bars and build the payload the page reads. Pure: no I/O.
 * The route does the database and auth work; this module does the scanning and counting.
 */
import {
  downsideFollowThroughFailure,
  downsideRejectionRecovery,
  failedBreakdownReclaim,
  gapDownRepairLadder,
  postCapitulationStabilization,
  secondLowContraction,
  type Bar,
} from '@/lib/shared/se1/bottom-scans';
import {
  FAST_SCANS_VERSION,
  FAST_SCAN_SETTINGS,
  SCAN_IDS,
  mapScanResult,
  runHealth,
  settingsFingerprint,
  type ScanId,
  type ScanResult,
} from '@/lib/shared/fast-scans';

export interface SeriesInput {
  ticker: string;
  bars: Bar[]; // ascending by date
}

/** Closing prices for the mini chart (F22): the last CHART_SESSIONS sessions up to the cutoff. */
export const CHART_SESSIONS = 60;

export interface TickerScans {
  ticker: string;
  asOf: string | null;
  results: ScanResult[];
  closes?: { dates: string[]; values: number[] };
  /** True when the ticker had no usable bars or any scan threw. Counted as errored (F18). */
  errored: boolean;
  errors: string[];
}

export type ScanRunner = (bars: Bar[], cutoff: string) => unknown;

/** The real scan functions with the #266 settings. Tests can pass their own. */
export const SCAN_RUNNERS: Record<ScanId, ScanRunner> = {
  'S26-013': (bars, cutoff) => failedBreakdownReclaim(bars, { cutoff, ...FAST_SCAN_SETTINGS['S26-013'] }),
  'S26-014': (bars, cutoff) => secondLowContraction(bars, { cutoff, ...FAST_SCAN_SETTINGS['S26-014'] }),
  'S26-016': (bars, cutoff) => postCapitulationStabilization(bars, { cutoff, ...FAST_SCAN_SETTINGS['S26-016'] }),
  'S26-018': (bars, cutoff) => downsideFollowThroughFailure(bars, { cutoff, ...FAST_SCAN_SETTINGS['S26-018'] }),
  'S26-020': (bars, cutoff) => gapDownRepairLadder(bars, { cutoff, ...FAST_SCAN_SETTINGS['S26-020'] }),
  'S26-021': (bars, cutoff) => downsideRejectionRecovery(bars, { cutoff, ...FAST_SCAN_SETTINGS['S26-021'] }),
};

/** Scan one ticker. Bars after `lastSession` are dropped first, so nothing sees the future. */
export function scanTicker(
  input: SeriesInput,
  lastSession: string,
  runners: Record<ScanId, ScanRunner> = SCAN_RUNNERS,
): TickerScans {
  const bars = input.bars.filter((b) => b.date <= lastSession);
  if (bars.length === 0) {
    return { ticker: input.ticker, asOf: null, results: [], errored: true, errors: ['no bars'] };
  }
  const barDates = bars.map((b) => b.date);
  const asOf = barDates[barDates.length - 1];
  const errors: string[] = [];
  const results = SCAN_IDS.map((id) => {
    try {
      return mapScanResult(id, runners[id](bars, lastSession) as Parameters<typeof mapScanResult>[1], {
        barDates,
        lastSession,
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : 'Error';
      errors.push(`${id}: ${name}`);
      return {
        id, outcome: 'could_not_run', state: null, eventDate: null, knownDate: null, level: null,
        sessionsLeft: null, lean: null, reason: `error: ${name}`,
      } satisfies ScanResult;
    }
  });
  const tail = bars.slice(-CHART_SESSIONS).filter((b) => b.close != null);
  const closes = { dates: tail.map((b) => b.date), values: tail.map((b) => b.close as number) };
  return { ticker: input.ticker, asOf, results, closes, errored: errors.length > 0, errors };
}

export interface FastScansPayload {
  asOf: string;
  version: string;
  fingerprint: string;
  coverage: { tickers: number; ran: number; errored: number; ok: boolean; errorShare: number };
  tickers: Record<string, { asOf: string | null; results: ScanResult[]; closes?: { dates: string[]; values: number[] } }>;
}

/** Scan every ticker. A ticker that throws is counted, and the rest still run. */
export function runFastScans(
  series: readonly SeriesInput[],
  lastSession: string,
  runners: Record<ScanId, ScanRunner> = SCAN_RUNNERS,
): { payload: FastScansPayload; scans: TickerScans[] } {
  const scans = series.map((s) => {
    try {
      return scanTicker(s, lastSession, runners);
    } catch (err) {
      const name = err instanceof Error ? err.name : 'Error';
      return { ticker: s.ticker, asOf: null, results: [], errored: true, errors: [`ticker: ${name}`] };
    }
  });
  const errored = scans.filter((s) => s.errored).length;
  const health = runHealth({ tickers: scans.length, errored });
  const payload: FastScansPayload = {
    asOf: lastSession,
    version: FAST_SCANS_VERSION,
    fingerprint: settingsFingerprint(),
    coverage: { tickers: scans.length, ran: scans.length - errored, errored, ok: health.ok, errorShare: health.errorShare },
    tickers: Object.fromEntries(scans.map((s) => [s.ticker, { asOf: s.asOf, results: s.results, ...(s.closes ? { closes: s.closes } : {}) }])),
  };
  return { payload, scans };
}

/** Per-scan found counts for the run summary (F13 and the Modal log). */
export function summarise(scans: readonly TickerScans[]): Record<ScanId, number> {
  const out = Object.fromEntries(SCAN_IDS.map((id) => [id, 0])) as Record<ScanId, number>;
  for (const s of scans) for (const r of s.results) if (r.outcome === 'found') out[r.id] += 1;
  return out;
}
