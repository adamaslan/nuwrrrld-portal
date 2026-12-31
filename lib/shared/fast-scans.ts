/**
 * Fast scans for /dashboard/signals: settings, plain-word labels, and the mapping from the six
 * bottom-scan outputs to one stored result per ticker and scan. Pure: no I/O, no database.
 *
 * Spec: docs/signals-page-10x-plan.md section 7 and 12.4 (settings from homebase #266).
 * These describe past price behaviour. They are not buy or sell signals, and the settings are not validated.
 */
import type {
  CapitulationResult,
  FollowThroughResult,
  GapRepairResult,
  ReclaimResult,
  RejectionResult,
  SecondLowResult,
} from '@/lib/shared/se1/bottom-scans';

export const SCAN_IDS = ['S26-013', 'S26-014', 'S26-016', 'S26-018', 'S26-020', 'S26-021'] as const;
export type ScanId = (typeof SCAN_IDS)[number];

/** Bump this when any setting below changes. A test hashes the settings and fails if they drift without a bump (F17). */
export const FAST_SCANS_VERSION = '2026-12-30.1';

/** Settings from homebase #266. `cutoff` is supplied at run time and is not a setting. */
export const FAST_SCAN_SETTINGS = {
  'S26-013': { supportWindow: 60, reclaimWindow: 5, atrWindow: 14 },
  'S26-014': { pivotK: 5, minSeparation: 10, atrWindow: 14 },
  'S26-016': { volumeWindow: 60, minDrop: 0.03, volumeMultiple: 2, quietWindow: 5 },
  'S26-018': { supportWindow: 60, followWindow: 5 },
  'S26-020': { minGap: 0.02 },
  'S26-021': { supportWindow: 60, minWickFraction: 0.5, recoverFraction: 0.6, nearSupport: 0.02 },
} as const;

/** Bars needed before any scan can run (F04: checked first). */
export const MIN_BARS = 61;

/** Events older than this many sessions drop off the card, unless pending with its window still open (F06). */
export const EVENT_MAX_SESSIONS = 10;

/** Share of tickers that may error before the run returns 502 (F18). */
export const MAX_ERROR_SHARE = 0.2;

export type Lean = 'bullish' | 'bearish' | null;
export type Outcome = 'found' | 'none' | 'could_not_run';

export interface ScanResult {
  id: ScanId;
  outcome: Outcome;
  state: string | null;
  eventDate: string | null;
  knownDate: string | null;
  level: number | null;
  sessionsLeft: number | null;
  lean: Lean;
  reason: string | null;
}

/** Full record: a missing state label fails the type check (F05). */
export const SCAN_LABELS: { [S in ScanId]: Record<string, string> } = {
  'S26-013': {
    reclaimed: 'Broke support, then closed back above it',
    continuing_breakdown: 'Broke support and did not recover',
    pending: 'Broke support; waiting to see if it recovers',
    unavailable: 'Broke support; recovery could not be checked',
  },
  'S26-014': {
    holding: 'Second low held above the first, with lighter selling',
    undercut: 'Second low went below the first',
    unclear: 'Second low; selling pressure could not be compared',
  },
  'S26-016': {
    stabilized: 'Quiet after a heavy-volume drop',
    cancelled: 'Heavy-volume drop kept falling',
    pending: 'Heavy-volume drop; waiting for a quiet period',
    unavailable: 'Heavy-volume drop; quiet period could not be checked',
  },
  'S26-018': {
    failed_extension: 'Price fell further, then failed to follow through',
    continued: 'Fall continued past the breakdown close',
    pending: 'Breakdown; waiting for the follow-through window',
  },
  'S26-020': {
    fully_repaired: 'Gap down fully filled',
    invalidated: 'Gap down failed and price closed through the gap',
    open: 'Gap down partly filled',
  },
  'S26-021': {
    confirmed: 'Rejected support with a confirming close',
    not_confirmed: 'Tested support; no confirming close',
  },
};

/** Related scans grouped so one reading is not counted as separate proof (F15). */
export const SCAN_GROUPS = {
  support_breaks: ['S26-013', 'S26-018', 'S26-021'],
  selling_pressure: ['S26-014', 'S26-016'],
  gaps: ['S26-020'],
} as const satisfies Record<string, readonly ScanId[]>;

export const SCAN_TITLES: { [S in ScanId]: string } = {
  'S26-013': 'Failed breakdown and reclaim',
  'S26-014': 'Second low',
  'S26-016': 'Stabilization after a heavy-volume drop',
  'S26-018': 'Downside follow-through failure',
  'S26-020': 'Gap-down repair',
  'S26-021': 'Downside rejection',
};

// ---------- Settings text and fingerprint (F16, F17) ----------

/** Plain sentences built from the settings, so the "How this works" text cannot drift from the code (F16). */
export function settingsSentences(id: ScanId): string[] {
  const s = FAST_SCAN_SETTINGS[id] as Record<string, number>;
  switch (id) {
    case 'S26-013':
      return [`Support is the lowest close of the prior ${s.supportWindow} sessions.`,
        `Recovery counts if price closes back above support within ${s.reclaimWindow} sessions.`];
    case 'S26-014':
      return [`Lows are confirmed after ${s.pivotK} sessions on each side, at least ${s.minSeparation} sessions apart.`];
    case 'S26-016':
      return [`A heavy-volume drop is a fall of at least ${(s.minDrop * 100).toFixed(0)}% on volume at least ${s.volumeMultiple}x the ${s.volumeWindow}-session average.`,
        `A quiet period lasts ${s.quietWindow} sessions.`];
    case 'S26-018':
      return [`Support is the lowest close of the prior ${s.supportWindow} sessions.`,
        `The follow-through window is ${s.followWindow} sessions.`];
    case 'S26-020':
      return [`A gap down is at least ${(s.minGap * 100).toFixed(0)}% below the prior close.`];
    case 'S26-021':
      return [`Support is the lowest close of the prior ${s.supportWindow} sessions.`,
        `A rejection needs a lower wick of at least ${s.minWickFraction * 100}% of the bar's range and a close within ${s.nearSupport * 100}% of support.`];
  }
}

/** FNV-1a over the canonical JSON of the settings. Pure, so it runs in the browser and in tests. */
/** Recursive key sort, so the fingerprint covers nested settings and does not depend on key order. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value as object).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function settingsFingerprint(settings: unknown = FAST_SCAN_SETTINGS): string {
  const text = canonicalJson(settings);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// ---------- Outcome mapping (F04) ----------

const NO_EVENT_REASONS = ['no downside gap', 'confirmed lows', 'no pair of confirmed lows'];

/** `unsupported` means two different things. "Nothing found" is a normal answer; anything else is a failure to run. */
export function unsupportedOutcome(id: ScanId, reason: string): { outcome: Outcome; reason: string } {
  if (NO_EVENT_REASONS.some((r) => reason.includes(r))) return { outcome: 'none', reason };
  return { outcome: 'could_not_run', reason };
}

/** Sessions after `eventDate` up to `lastSession`, counted from the bar dates the run used. */
export function sessionsSince(barDates: readonly string[], eventDate: string, lastSession: string): number | null {
  const e = barDates.indexOf(eventDate);
  const l = barDates.indexOf(lastSession);
  if (e < 0 || l < 0 || l < e) return null;
  return l - e;
}

function dateAt(barDates: readonly string[], eventDate: string, offset: number): string | null {
  const i = barDates.indexOf(eventDate);
  if (i < 0 || i + offset >= barDates.length) return null;
  return barDates[i + offset];
}

interface Candidate {
  eventDate: string;
  state: string;
  knownDate: string | null;
  level: number | null;
  sessionsLeft: number | null;
  lean: Lean;
}

/** Keep events from the last EVENT_MAX_SESSIONS sessions, plus pending ones whose window is still open. Newest wins. */
function pickNewest(cands: Candidate[], barDates: readonly string[], lastSession: string): Candidate | null {
  const live = cands.filter((c) => {
    const since = sessionsSince(barDates, c.eventDate, lastSession);
    if (since === null) return false;
    if (c.state === 'pending') return c.sessionsLeft !== null && c.sessionsLeft > 0;
    return since <= EVENT_MAX_SESSIONS;
  });
  if (live.length === 0) return null;
  return live.reduce((a, b) => (a.eventDate >= b.eventDate ? a : b));
}

function toResult(id: ScanId, c: Candidate | null, reason: string | null = null): ScanResult {
  if (!c) return { id, outcome: 'none', state: null, eventDate: null, knownDate: null, level: null, sessionsLeft: null, lean: null, reason };
  return { id, outcome: 'found', state: c.state, eventDate: c.eventDate, knownDate: c.knownDate, level: c.level, sessionsLeft: c.sessionsLeft, lean: c.lean, reason };
}

export interface MapContext {
  barDates: readonly string[];   // sorted session dates the scan ran on, ending at lastSession
  lastSession: string;
}

type Raw = ReclaimResult | SecondLowResult | CapitulationResult | FollowThroughResult | GapRepairResult | RejectionResult;

/** Map one scan's raw output for one ticker to a stored result. Never throws; every failure becomes a reason. */
export function mapScanResult(id: ScanId, raw: Raw, ctx: MapContext): ScanResult {
  if (ctx.barDates.length < MIN_BARS) {
    return { id, outcome: 'could_not_run', state: null, eventDate: null, knownDate: null, level: null, sessionsLeft: null, lean: null, reason: `fewer than ${MIN_BARS} bars` };
  }
  if (raw.status === 'unsupported') {
    const u = unsupportedOutcome(id, raw.reason);
    return { id, outcome: u.outcome, state: null, eventDate: null, knownDate: null, level: null, sessionsLeft: null, lean: null, reason: u.reason };
  }
  const { barDates, lastSession } = ctx;
  const cands: Candidate[] = [];
  const s = FAST_SCAN_SETTINGS;

  switch (id) {
    case 'S26-013': {
      if (raw.status !== 'computed' || !('events' in raw)) break;
      const w = s['S26-013'].reclaimWindow;
      for (const e of (raw as Extract<ReclaimResult, { status: 'computed' }>).events) {
        const observed = sessionsSince(barDates, e.breach_date, lastSession) ?? 0;
        const lean: Lean = e.state === 'reclaimed' ? 'bullish' : e.state === 'continuing_breakdown' ? 'bearish' : null;
        cands.push({
          eventDate: e.breach_date, state: e.state, level: e.support,
          knownDate: e.state === 'reclaimed' ? e.flag_date : e.state === 'continuing_breakdown' ? dateAt(barDates, e.breach_date, w) : null,
          sessionsLeft: e.state === 'pending' ? Math.max(0, w - observed) : null, lean,
        });
      }
      break;
    }
    case 'S26-014': {
      if (raw.status !== 'computed') break;
      for (const p of (raw as Extract<SecondLowResult, { status: 'computed' }>).pairs) {
        // Bullish only when the second low is not undercut AND selling is explicitly not heavier.
        const state = p.new_lower_low ? 'undercut' : p.heavier_selling === false ? 'holding' : 'unclear';
        cands.push({
          eventDate: p.current.low_date, state, level: p.current.low_close,
          knownDate: p.available_date, sessionsLeft: null, lean: state === 'holding' ? 'bullish' : null,
        });
      }
      break;
    }
    case 'S26-016': {
      if (raw.status !== 'computed') break;
      const w = s['S26-016'].quietWindow;
      for (const e of (raw as Extract<CapitulationResult, { status: 'computed' }>).events) {
        const observed = sessionsSince(barDates, e.event_date, lastSession) ?? 0;
        const lean: Lean = e.state === 'stabilized' ? 'bullish' : e.state === 'cancelled' ? 'bearish' : null;
        cands.push({
          eventDate: e.event_date, state: e.state, level: e.event_close,
          knownDate: e.state === 'stabilized' ? dateAt(barDates, e.event_date, w) : null,
          sessionsLeft: e.state === 'pending' ? Math.max(0, w - observed) : null, lean,
        });
      }
      break;
    }
    case 'S26-018': {
      if (raw.status !== 'computed') break;
      const w = s['S26-018'].followWindow;
      for (const e of (raw as Extract<FollowThroughResult, { status: 'computed' }>).events) {
        const observed = sessionsSince(barDates, e.breakdown_date, lastSession) ?? 0;
        const lean: Lean = e.state === 'failed_extension' ? 'bullish' : e.state === 'continued' ? 'bearish' : null;
        cands.push({
          eventDate: e.breakdown_date, state: e.state, level: e.support,
          knownDate: e.state === 'pending' ? null : dateAt(barDates, e.breakdown_date, w),
          sessionsLeft: e.state === 'pending' ? Math.max(0, w - observed) : null, lean,
        });
      }
      break;
    }
    case 'S26-020': {
      if (raw.status !== 'computed') break;
      for (const g of (raw as Extract<GapRepairResult, { status: 'computed' }>).gaps) {
        const full = g.milestones.find((m) => m.fraction === 1)?.date ?? null;
        const state = full ? 'fully_repaired' : g.invalidated ? 'invalidated' : 'open';
        cands.push({
          eventDate: g.gap_date, state, level: g.prior_close,
          knownDate: state === 'fully_repaired' ? full : state === 'invalidated' ? g.invalidation_date : null,
          sessionsLeft: null, lean: state === 'fully_repaired' ? 'bullish' : state === 'invalidated' ? 'bearish' : null,
        });
      }
      break;
    }
    case 'S26-021': {
      if (raw.status !== 'computed') break;
      for (const r of (raw as Extract<RejectionResult, { status: 'computed' }>).rejections) {
        const confirmed = r.close_confirmed === true;
        cands.push({
          eventDate: r.date, state: confirmed ? 'confirmed' : 'not_confirmed', level: null,
          knownDate: dateAt(barDates, r.date, 1), sessionsLeft: null, lean: confirmed ? 'bullish' : null,
        });
      }
      break;
    }
  }

  const newest = pickNewest(cands, barDates, lastSession);
  return toResult(id, newest, null);
}

// ---------- Grouping, fit and display helpers (F09, F10–F15, F18–F20) ----------

/** F14: does a scan's lean agree with the card's direction? Pending, neutral or no-lean gives nothing. */
export function fitWithCard(lean: Lean, direction: 'bullish' | 'bearish' | 'neutral'): 'fits' | 'conflicts' | null {
  if (lean === null || direction === 'neutral') return null;
  return lean === direction ? 'fits' : 'conflicts';
}

export function groupOf(id: ScanId): keyof typeof SCAN_GROUPS {
  for (const [group, ids] of Object.entries(SCAN_GROUPS) as [keyof typeof SCAN_GROUPS, readonly ScanId[]][]) {
    if (ids.includes(id)) return group;
  }
  throw new Error(`scan ${id} is in no group`);
}

/** F09: number of groups with at least one found result, so related scans count once. */
export function scanReadingCount(results: readonly ScanResult[]): number {
  const groups = new Set(results.filter((r) => r.outcome === 'found').map((r) => groupOf(r.id)));
  return groups.size;
}

/** F13: found count per scan, for the summary strip. */
export function countFoundByScan(rows: readonly { results: readonly ScanResult[] }[]): Record<ScanId, number> {
  const out = Object.fromEntries(SCAN_IDS.map((id) => [id, 0])) as Record<ScanId, number>;
  for (const row of rows) for (const r of row.results) if (r.outcome === 'found') out[r.id] += 1;
  return out;
}

/** F10 and F11: a ticker passes when it has any found result (scan 'any'), or a found result for one scan. Unknown scan means no filter. */
export function matchesScanFilter(results: readonly ScanResult[], scan: ScanId | 'any' | string): boolean {
  if (scan === 'any' || !(SCAN_IDS as readonly string[]).includes(scan)) return true;
  return results.some((r) => r.id === scan && r.outcome === 'found');
}

/** F12: a result is new when its ticker, scan, event date or state was not in yesterday's run. */
export function resultKey(ticker: string, r: ScanResult): string {
  return `${ticker}|${r.id}|${r.eventDate ?? ''}|${r.state ?? ''}`;
}

export function newKeys(previous: Iterable<string> | null, current: readonly { ticker: string; results: readonly ScanResult[] }[]): Set<string> {
  const before = previous ? new Set(previous) : null;
  const out = new Set<string>();
  if (!before) return out; // no previous run: show no "New" chips
  for (const row of current) for (const r of row.results) {
    if (r.outcome !== 'found') continue;
    const k = resultKey(row.ticker, r);
    if (!before.has(k)) out.add(k);
  }
  return out;
}

/** F18: run health. The route returns 502 when this is not ok, so the Modal run fails loudly. */
export function runHealth(counts: { tickers: number; errored: number }): { ok: boolean; errorShare: number } {
  const errorShare = counts.tickers === 0 ? 0 : counts.errored / counts.tickers;
  return { ok: errorShare <= MAX_ERROR_SHARE, errorShare };
}

/** F19: accept only a plausible ticker from a URL, uppercased. Anything else is ignored. */
export function parseTickerParam(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim().toUpperCase();
  return /^[A-Z][A-Z0-9.-]{0,9}$/.test(t) ? t : null;
}

/** F03: a bar date older than the last completed session is stale. A weekend is not. */
export function isStaleAsOf(asOf: string | null, lastSession: string): boolean {
  return asOf === null || asOf < lastSession;
}

/** F20: one plain sentence for the AI card text and the card row. Falls back to label plus date. */
export function scanSentence(r: ScanResult): string | null {
  if (r.outcome !== 'found' || !r.state) return null;
  const label = SCAN_LABELS[r.id][r.state] ?? SCAN_TITLES[r.id];
  return r.eventDate ? `${label} (${r.eventDate}).` : `${label}.`;
}
