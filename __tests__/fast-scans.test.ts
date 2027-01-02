import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EVENT_MAX_SESSIONS,
  FAST_SCAN_SETTINGS,
  FAST_SCANS_VERSION,
  MIN_BARS,
  SCAN_GROUPS,
  SCAN_IDS,
  SCAN_LABELS,
  countFoundByScan,
  fitWithCard,
  groupOf,
  isStaleAsOf,
  mapScanResult,
  matchesScanFilter,
  newKeys,
  parseTickerParam,
  runHealth,
  scanReadingCount,
  scanSentence,
  settingsFingerprint,
  settingsSentences,
  unsupportedOutcome,
  type ScanId,
  type ScanResult,
} from '@/lib/shared/fast-scans';

/** Fingerprint of FAST_SCAN_SETTINGS. If this fails, settings changed: bump FAST_SCANS_VERSION, then update this value (F17). */
const RECORDED_FINGERPRINT = 'f240e2b6';
const RECORDED_VERSION = '2026-12-30.1';

/** Sorted fake session labels, so string comparison matches date order. */
const days = (n: number) => Array.from({ length: n }, (_, i) => `D${String(i).padStart(3, '0')}`);

describe('F04 outcome mapping', () => {
  it('every unsupported reason in the scan source is classified', () => {
    const src = readFileSync(join(process.cwd(), 'lib/shared/se1/bottom-scans.ts'), 'utf8');
    const reasons = [...src.matchAll(/reason: [`"]([^`"]+)[`"]/g)].map((m) => m[1]);
    expect(reasons.length).toBeGreaterThan(0);
    for (const reason of reasons) {
      const outcome = unsupportedOutcome('S26-013', reason.replace(/\$\{[^}]+\}/g, '5')).outcome;
      const isNoEvent = /no downside gap|confirmed lows|no pair of confirmed lows/.test(reason);
      expect(outcome, reason).toBe(isNoEvent ? 'none' : 'could_not_run');
    }
  });

  it('checks history length before anything else', () => {
    const r = mapScanResult('S26-020', { status: 'unsupported', reason: 'no downside gap in history' },
      { barDates: days(MIN_BARS - 1), lastSession: 'D060' });
    expect(r.outcome).toBe('could_not_run');
  });

  it('"no downside gap" is a normal none, not a failure', () => {
    const r = mapScanResult('S26-020', { status: 'unsupported', reason: 'no downside gap in history' },
      { barDates: days(120), lastSession: 'D119' });
    expect(r.outcome).toBe('none');
  });
});

describe('F06 event window and F08 countdown', () => {
  const barDates = days(120);
  const last = 'D119';
  const ev = (date: string, state: 'continued' | 'pending' | 'failed_extension' = 'continued') => ({
    breakdown_date: date, support: 10, breakdown_close: 9, midpoint: 9.5, state, observed_after: 0,
  });

  it('keeps an event exactly 10 sessions old and drops one 11 sessions old', () => {
    const at10 = mapScanResult('S26-018', { status: 'computed', events: [ev('D109')], excluded_after_cutoff: 0 },
      { barDates, lastSession: last });
    const at11 = mapScanResult('S26-018', { status: 'computed', events: [ev('D108')], excluded_after_cutoff: 0 },
      { barDates, lastSession: last });
    expect(EVENT_MAX_SESSIONS).toBe(10);
    expect(at10.outcome).toBe('found');
    expect(at11.outcome).toBe('none');
  });

  it('drops an old pending event whose window has closed', () => {
    const r = mapScanResult('S26-018', { status: 'computed', events: [ev('D100', 'pending')], excluded_after_cutoff: 0 },
      { barDates, lastSession: last });
    expect(r.outcome).toBe('none');
  });

  it('shows a pending event while its window is open, with sessions left', () => {
    const cur = { breakdown_date: 'D117', support: 10, breakdown_close: 9, midpoint: 9.5, state: 'pending' as const, observed_after: 2 };
    const r = mapScanResult('S26-018', { status: 'computed', events: [cur], excluded_after_cutoff: 0 },
      { barDates, lastSession: last });
    expect(r.outcome).toBe('found');
    expect(r.sessionsLeft).toBe(3); // 5-session window, 2 sessions observed
  });

  it('countdown is exact on the first and last open session', () => {
    const first = { ...ev('D119', 'pending'), observed_after: 0 };
    const rFirst = mapScanResult('S26-018', { status: 'computed', events: [first], excluded_after_cutoff: 0 },
      { barDates, lastSession: last });
    expect(rFirst.sessionsLeft).toBe(5);
    const lastOpen = { ...ev('D115', 'pending'), observed_after: 4 };
    const rLast = mapScanResult('S26-018', { status: 'computed', events: [lastOpen], excluded_after_cutoff: 0 },
      { barDates, lastSession: last });
    expect(rLast.sessionsLeft).toBe(1);
  });
});

describe('F07 key level and F14 fit', () => {
  it('level equals the scan support value', () => {
    const r = mapScanResult('S26-013', {
      status: 'computed', excluded_after_cutoff: 0,
      events: [{ breach_date: 'D118', support: 42.5, depth_atr: 1, state: 'reclaimed', flag_date: 'D119' }],
    }, { barDates: days(120), lastSession: 'D119' });
    expect(r.level).toBe(42.5);
    expect(r.knownDate).toBe('D119');
  });

  it('covers every lean and direction pair', () => {
    expect(fitWithCard('bullish', 'bullish')).toBe('fits');
    expect(fitWithCard('bullish', 'bearish')).toBe('conflicts');
    expect(fitWithCard('bearish', 'bullish')).toBe('conflicts');
    expect(fitWithCard('bearish', 'bearish')).toBe('fits');
    expect(fitWithCard('bullish', 'neutral')).toBeNull();
    expect(fitWithCard(null, 'bullish')).toBeNull();
    expect(fitWithCard(null, 'neutral')).toBeNull();
  });

  it('a second-low pair is bullish only when selling is explicitly not heavier', () => {
    const pair = (heavier: boolean | null) => ({
      status: 'computed' as const, excluded_after_cutoff: 0,
      pairs: [{
        prior: { low_date: 'D100', low_close: 10, down_day_volume_mean: null, atr_normalized_decline: null },
        current: { low_date: 'D110', low_close: 10.2, down_day_volume_mean: null, atr_normalized_decline: null },
        retest_distance_atr: 0.1, new_lower_low: false, heavier_selling: heavier,
        exhaustion_label_allowed: true, available_date: 'D116',
      }],
    });
    const ctx = { barDates: days(120), lastSession: 'D119' };
    expect(mapScanResult('S26-014', pair(false), ctx).lean).toBe('bullish');
    expect(mapScanResult('S26-014', pair(null), ctx).lean).toBeNull();
    expect(mapScanResult('S26-014', pair(null), ctx).state).toBe('unclear');
  });
});

describe('F05 labels, F15 groups, F16 settings text, F17 version', () => {
  it('every scan state has a non-empty label', () => {
    for (const id of SCAN_IDS) {
      for (const [state, label] of Object.entries(SCAN_LABELS[id])) {
        expect(label.trim().length, `${id}:${state}`).toBeGreaterThan(0);
      }
    }
  });

  it('every scan is in exactly one group', () => {
    const all = Object.values(SCAN_GROUPS).flat();
    expect([...all].sort()).toEqual([...SCAN_IDS].sort());
    for (const id of SCAN_IDS) expect(groupOf(id)).toBeDefined();
  });

  it('settings text quotes the settings values', () => {
    expect(settingsSentences('S26-013').join(' ')).toContain(`prior ${FAST_SCAN_SETTINGS['S26-013'].supportWindow} sessions`);
    expect(settingsSentences('S26-016').join(' ')).toContain('2x');
    expect(settingsSentences('S26-020').join(' ')).toContain('2%');
  });

  it('settings fingerprint is unchanged, or the version was bumped', () => {
    expect(settingsFingerprint(), 'settings changed: bump FAST_SCANS_VERSION and update RECORDED_FINGERPRINT').toBe(RECORDED_FINGERPRINT);
    expect(FAST_SCANS_VERSION).toBe(RECORDED_VERSION);
  });

  it('fingerprint changes when a setting changes', () => {
    const changed = { ...FAST_SCAN_SETTINGS, 'S26-020': { minGap: 0.03 } };
    expect(settingsFingerprint(changed)).not.toBe(settingsFingerprint());
  });
});

describe('F09 to F13 counts, filters and newness', () => {
  const found = (id: ScanId): ScanResult => ({
    id, outcome: 'found', state: 'x', eventDate: 'D100', knownDate: null, level: null, sessionsLeft: null, lean: 'bullish', reason: null,
  });
  const none = (id: ScanId): ScanResult => ({
    id, outcome: 'none', state: null, eventDate: null, knownDate: null, level: null, sessionsLeft: null, lean: null, reason: null,
  });

  it('reading count treats related scans as one reading', () => {
    // S26-013 and S26-018 are both support breaks: one reading, not two.
    expect(scanReadingCount([found('S26-013'), found('S26-018'), none('S26-020')])).toBe(1);
    expect(scanReadingCount([found('S26-013'), found('S26-020')])).toBe(2);
  });

  it('per-scan counts sum to the number of found rows', () => {
    const rows = [{ results: [found('S26-013'), none('S26-014')] }, { results: [found('S26-013')] }];
    const counts = countFoundByScan(rows);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    expect(counts['S26-013']).toBe(2);
    expect(total).toBe(2);
  });

  it('scan filter: any found, one scan, and an unknown scan means no filter', () => {
    const results = [found('S26-021'), none('S26-013')];
    expect(matchesScanFilter(results, 'any')).toBe(true);
    expect(matchesScanFilter(results, 'S26-021')).toBe(true);
    expect(matchesScanFilter(results, 'S26-013')).toBe(false);
    expect(matchesScanFilter(results, 'S26-999')).toBe(true);
  });

  it('no previous run means no "New" chips; a state change counts as new', () => {
    const current = [{ ticker: 'NVDA', results: [{ ...found('S26-013'), state: 'reclaimed' }] }];
    expect(newKeys(null, current).size).toBe(0);
    const yesterday = ['NVDA|S26-013|D100|pending'];
    expect(newKeys(yesterday, current).size).toBe(1);
    const same = ['NVDA|S26-013|D100|reclaimed'];
    expect(newKeys(same, current).size).toBe(0);
  });
});

describe('F18, F19, F03, F20', () => {
  it('run fails above 20% errored, and not at exactly 20%', () => {
    expect(runHealth({ tickers: 10, errored: 2 }).ok).toBe(true);
    expect(runHealth({ tickers: 10, errored: 3 }).ok).toBe(false);
    expect(runHealth({ tickers: 0, errored: 0 }).ok).toBe(true);
  });

  it('accepts a plausible ticker, uppercases it, and ignores anything else', () => {
    expect(parseTickerParam('nvda')).toBe('NVDA');
    expect(parseTickerParam('BRK.B')).toBe('BRK.B');
    expect(parseTickerParam('<script>')).toBeNull();
    expect(parseTickerParam('')).toBeNull();
    expect(parseTickerParam(null)).toBeNull();
  });

  it('a weekend is not stale; a bar one session behind is', () => {
    expect(isStaleAsOf('2026-12-25', '2026-12-25')).toBe(false);
    expect(isStaleAsOf('2026-12-24', '2026-12-25')).toBe(true);
    expect(isStaleAsOf(null, '2026-12-25')).toBe(true);
  });

  it('scan sentence uses the label and the event date, and is null for no result', () => {
    const r: ScanResult = { id: 'S26-013', outcome: 'found', state: 'reclaimed', eventDate: 'D100', knownDate: null, level: 1, sessionsLeft: null, lean: 'bullish', reason: null };
    expect(scanSentence(r)).toBe(`${SCAN_LABELS['S26-013'].reclaimed} (D100).`);
    expect(scanSentence({ ...r, outcome: 'none' })).toBeNull();
  });
});
