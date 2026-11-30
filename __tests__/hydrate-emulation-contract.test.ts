import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  cards: [] as { ticker: string; horizon: string }[],
  coverage: vi.fn(),
  log: vi.fn(),
  universe: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ default: () => { throw new Error('Live database access is forbidden in this test'); } }));
vi.mock('@/lib/ticker-cards-db', () => ({
  coverageForDate: vi.fn(async () => ({ covered: 2, active: 2 })),
  coverageForUniverseAndDate: m.coverage,
  latestCardBarDate: vi.fn(), listActiveTickers: vi.fn(),
  upsertCards: m.upsert, upsertUniverse: m.universe,
}));
vi.mock('@/lib/pipeline-run-log-db', () => ({ logPipelineRun: m.log }));

const { POST } = await import('@/app/api/pipeline/hydrate-universe/route');
const body = {
  runId: 'fixture-run-001', source: 'synthetic-fixture', universe: 'stock',
  barDate: '2026-11-13', observedAt: '2026-11-13T21:05:00Z',
  rows: [
    { ticker: 'AAPL', rsi: 54, macdCross: null, adx: 22, volatilityPercentile: 40, confluenceScore: 0.7, direction: 'bullish' },
    { ticker: 'MSFT', status: 'error', error: 'synthetic timeout' },
  ],
};
const request = () => new NextRequest('https://test.invalid/api/pipeline/hydrate-universe', {
  method: 'POST', headers: { authorization: 'Bearer fixture-secret', 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('offline hydration route contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PORTAL_PUSH_SECRET = 'fixture-secret';
    m.cards.length = 0;
    m.coverage.mockResolvedValue({ expected: 1, filled: 1, missing: [], missingCount: 0, staleCount: 0, queryFailed: false });
    m.log.mockResolvedValue(true);
    m.universe.mockImplementation(async (entries: { ticker: string }[]) => entries.length);
    // An in-memory idempotency model: second delivery preserves the two card keys.
    m.upsert.mockImplementation(async (cards: { ticker: string; horizon: string }[]) => cards.map(card => {
      const exists = m.cards.some(saved => saved.ticker === card.ticker && saved.horizon === card.horizon);
      if (!exists) m.cards.push({ ticker: card.ticker, horizon: card.horizon });
      return { ticker: card.ticker, horizon: card.horizon, outcome: exists ? 'skipped' : 'written' };
    }));
  });

  it('writes both AAPL horizons, retains per-symbol error accounting, and replays idempotently', async () => {
    const first = await (await POST(request())).json();
    expect(first).toMatchObject({ ok: true, tickers: 1, written: 2, skipped: 0, failed: 0, modelCalls: 0 });
    expect(first.upstreamErrors).toEqual([{ ticker: 'MSFT', reason: 'synthetic timeout' }]);
    expect(m.cards).toEqual([{ ticker: 'AAPL', horizon: 't1' }, { ticker: 'AAPL', horizon: 't2' }]);
    expect(m.universe).toHaveBeenCalledWith([{ ticker: 'AAPL', universe: 'stock' }]);

    const replay = await (await POST(request())).json();
    expect(replay).toMatchObject({ written: 0, skipped: 2, failed: 0, modelCalls: 0 });
    expect(m.cards).toHaveLength(2);
    expect(m.log).toHaveBeenCalledTimes(2);
  });
});
