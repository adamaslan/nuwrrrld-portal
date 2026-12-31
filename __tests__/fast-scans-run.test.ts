import { describe, expect, it } from 'vitest';
import type { Bar } from '@/lib/shared/se1/bottom-scans';
import { SCAN_IDS, type ScanId } from '@/lib/shared/fast-scans';
import { SCAN_RUNNERS, runFastScans, scanTicker, summarise, type SeriesInput } from '@/lib/shared/fast-scans-run';

/** Consecutive calendar dates, so string order matches date order. */
function bars(n: number, start = Date.UTC(2026, 0, 1)): Bar[] {
  return Array.from({ length: n }, (_, i) => {
    const close = 100 + 3 * Math.sin(i / 4) + i * 0.02;
    return {
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      open: close, high: close * 1.01, low: close * 0.99, close, volume: 1_000_000,
    };
  });
}

const lastOf = (b: Bar[]) => b[b.length - 1].date;

describe('scanTicker', () => {
  it('returns one result per scan with the bar date it used', () => {
    const b = bars(120);
    const out = scanTicker({ ticker: 'AAA', bars: b }, lastOf(b));
    expect(out.results.map((r) => r.id)).toEqual([...SCAN_IDS]);
    expect(out.asOf).toBe(lastOf(b));
    expect(out.errored).toBe(false);
  });

  it('drops bars after the session, so a later bar cannot change the result', () => {
    const b = bars(120);
    const session = b[99].date;
    const withFuture = [...b.slice(0, 100), ...bars(20, Date.parse(`${b[119].date}T00:00:00Z`) + 86_400_000)];
    const a = scanTicker({ ticker: 'X', bars: b.slice(0, 100) }, session);
    const c = scanTicker({ ticker: 'X', bars: withFuture }, session);
    expect(c.asOf).toBe(session);
    expect(c.results).toEqual(a.results);
  });

  it('a ticker with no bars is errored, not a silent none', () => {
    const out = scanTicker({ ticker: 'NONE', bars: [] }, '2026-03-01');
    expect(out.errored).toBe(true);
    expect(out.asOf).toBeNull();
  });

  it('one throwing scan is isolated to that scan', () => {
    const runners = { ...SCAN_RUNNERS, 'S26-016': () => { throw new TypeError('boom'); } } as Record<ScanId, typeof SCAN_RUNNERS['S26-013']>;
    const b = bars(120);
    const out = scanTicker({ ticker: 'AAA', bars: b }, lastOf(b), runners);
    const bad = out.results.find((r) => r.id === 'S26-016');
    expect(bad?.outcome).toBe('could_not_run');
    expect(bad?.reason).toBe('error: TypeError');
    expect(out.results.filter((r) => r.id !== 'S26-016').every((r) => r.reason !== 'error: TypeError')).toBe(true);
    expect(out.errored).toBe(true);
    expect(out.errors).toEqual(['S26-016: TypeError']);
  });
});

describe('runFastScans coverage', () => {
  const series = (n: number): SeriesInput[] => Array.from({ length: n }, (_, i) => ({ ticker: `T${i}`, bars: bars(120) }));

  it('reports coverage and carries version and settings fingerprint', () => {
    const b = bars(120);
    const { payload } = runFastScans(series(5), lastOf(b));
    expect(payload.coverage).toMatchObject({ tickers: 5, ran: 5, errored: 0, ok: true });
    expect(payload.version).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
    expect(payload.fingerprint).toMatch(/^[0-9a-f]{8}$/);
  });

  it('fails coverage above 20% errored, and not at exactly 20%', () => {
    const b = bars(120);
    const bad = (n: number) => ({ ticker: `B${n}`, bars: [] as Bar[] });
    const fifth = [...series(4), bad(0)];           // 1 of 5 errored: exactly 20%
    expect(runFastScans(fifth, lastOf(b)).payload.coverage.ok).toBe(true);
    const third = [...series(2), bad(0), bad(1)];   // 2 of 4 errored: 50%
    expect(runFastScans(third, lastOf(b)).payload.coverage.ok).toBe(false);
  });

  it('summarise counts found results per scan without the errored rows', () => {
    const b = bars(120);
    const { scans } = runFastScans(series(3), lastOf(b));
    const counts = summarise(scans);
    expect(Object.keys(counts).sort()).toEqual([...SCAN_IDS].sort());
    const found = scans.flatMap((s) => s.results).filter((r) => r.outcome === 'found').length;
    expect(Object.values(counts).reduce((a, n) => a + n, 0)).toBe(found);
  });
});
