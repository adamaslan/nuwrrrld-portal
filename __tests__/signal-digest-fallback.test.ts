import { describe, expect, it, vi } from 'vitest';
import { adaptReturns } from '@/lib/shared/signalReturns';
import { digestOrder } from '@/lib/shared/signalFilters';
import type { SignalPayload } from '@/lib/digest';

const meta = { '1d': { start: '2026-11-09', end: '2026-11-10', price_basis: 'split-adjusted-close', verified: true } };
function s(ticker: string, value: unknown, confidence: SignalPayload['confidence'] = 'low', metadata: unknown = meta): SignalPayload {
  return {
    id: ticker, ticker, title: '', direction: 'neutral', timeframe: 'medium', confidence,
    explanation: '', indicators: [], generatedAt: '2026-11-10T22:00:00Z', isStale: false,
    returns: adaptReturns({ '1d': value }, metadata as never, false),
  };
}

describe('digestOrder: the digest never goes empty when a return ranking is unavailable', () => {
  vi.setSystemTime(new Date('2026-11-11T17:00:00Z'));

  it('mixed return intervals: keeps every signal, in confidence order, with a reason', () => {
    const a = s('A', 2, 'low');
    const b = s('B', 3, 'high', { '1d': { ...meta['1d'], start: '2026-11-08' } });
    const c = s('C', 1, 'medium');
    const out = digestOrder([a, b, c], '1d-gainers');
    expect(out.signals.map(x => x.ticker)).toEqual(['B', 'C', 'A']);
    expect(out.fallback).toMatch(/mixed return intervals/i);
  });

  it('no signal qualifies for the ranking: keeps every signal, confidence order, reason says so', () => {
    const out = digestOrder([s('X', null, 'low'), s('Y', null, 'high')], '1d-losers');
    expect(out.signals.map(x => x.ticker)).toEqual(['Y', 'X']);
    expect(out.fallback).toMatch(/no signals qualify/i);
  });

  it('a working ranking is unchanged and carries no fallback', () => {
    const out = digestOrder([s('A', 2), s('B', 12), s('C', -1)], '1d-gainers');
    expect(out.signals.map(x => x.ticker)).toEqual(['B', 'A']);
    expect(out.fallback).toBeNull();
  });

  it('confidence and ticker sorts never fall back', () => {
    expect(digestOrder([s('B', 1, 'low'), s('A', 1, 'high')], 'confidence').fallback).toBeNull();
    expect(digestOrder([s('B', 1), s('A', 1)], 'ticker').signals.map(x => x.ticker)).toEqual(['A', 'B']);
  });
});
