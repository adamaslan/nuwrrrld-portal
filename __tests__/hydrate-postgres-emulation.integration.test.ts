import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { NextRequest } from 'next/server';
import { psqlCommand } from './helpers/psql-tagged-sql';

vi.mock('@/lib/db', async () => {
  const { psqlTaggedQuery } = await import('./helpers/psql-tagged-sql');
  return { default: psqlTaggedQuery };
});
vi.mock('@/lib/pipeline-run-log-db', () => ({ logPipelineRun: vi.fn(async () => true) }));
vi.mock('@clerk/nextjs/server', () => ({ auth: vi.fn(async () => ({ userId: null })) }));

const { POST } = await import('@/app/api/pipeline/hydrate-universe/route');
const { GET: getTopCards } = await import('@/app/api/signals/top/route');
const { GET: getDigest } = await import('@/app/api/signals/digest/route');
const TICKER = 'NWFEMUA';

describe('Portal hydration against the pinned PostgreSQL schema', () => {
  beforeAll(() => {
    if (!process.env.NWF_EMULATION_PGDATABASE?.startsWith('nwf_hydration_')) {
      throw new Error('Set NWF_EMULATION_PGDATABASE to a disposable nwf_hydration_* database');
    }
    psqlCommand(`DELETE FROM ticker_cards WHERE ticker = '${TICKER}'; DELETE FROM ticker_universe WHERE ticker = '${TICKER}'; DELETE FROM signal_digest_cache WHERE period_label = 'synthetic hydration digest';`);
    process.env.PORTAL_PUSH_SECRET = 'fixture-only';
  });

  afterAll(() => {
    psqlCommand(`DELETE FROM ticker_cards WHERE ticker = '${TICKER}'; DELETE FROM ticker_universe WHERE ticker = '${TICKER}'; DELETE FROM signal_digest_cache WHERE period_label = 'synthetic hydration digest';`);
  });

  it('registers before writing both horizons, isolates an upstream error, and skips an identical replay', async () => {
    const request = () => new NextRequest('https://test.invalid/api/pipeline/hydrate-universe', {
      method: 'POST',
      headers: { authorization: 'Bearer fixture-only', 'content-type': 'application/json' },
      body: JSON.stringify({
        runId: 'nwf-postgres-fixture-001', deferRunLog: true, source: 'synthetic-fixture',
        universe: 'stock', barDate: '2026-11-17', observedAt: '2026-11-17T20:00:00Z', isFinal: true,
        rows: [
          { ticker: TICKER, rsi: 58.2, macdCross: null, adx: 24.7, volatilityPercentile: 0.42, confluenceScore: 0.31, direction: 'bullish' },
          { ticker: 'NWFEMUB', status: 'error', error: 'synthetic provider timeout' },
        ],
      }),
    });

    const first = await (await POST(request())).json();
    expect(first).toMatchObject({ ok: true, tickers: 1, written: 2, skipped: 0, failed: 0, modelCalls: 0 });
    expect(first.upstreamErrors).toEqual([{ ticker: 'NWFEMUB', reason: 'synthetic provider timeout' }]);

    const persisted = JSON.parse(psqlCommand(`SELECT COALESCE(json_agg(row_to_json(c) ORDER BY c.horizon), '[]'::json)::text FROM (SELECT ticker, horizon, universe, bar_date::text, is_final, source, source_run_id FROM ticker_cards c WHERE ticker = '${TICKER}') c`).trim());
    expect(persisted).toHaveLength(2);
    expect(persisted.map((row: Record<string, unknown>) => row.horizon)).toEqual(['t1', 't2']);
    expect(persisted.every((row: Record<string, unknown>) => row.bar_date === '2026-11-17' && row.source_run_id === 'nwf-postgres-fixture-001')).toBe(true);
    const errorTickerCount = JSON.parse(psqlCommand(`SELECT COALESCE(json_agg(t), '[]'::json)::text FROM (SELECT count(*)::int AS count FROM ticker_cards WHERE ticker = 'NWFEMUB') t`).trim())[0].count;
    expect(errorTickerCount).toBe(0);

    const replay = await (await POST(request())).json();
    expect(replay).toMatchObject({ written: 0, skipped: 2, failed: 0, modelCalls: 0 });
    const rowCount = JSON.parse(psqlCommand(`SELECT COALESCE(json_agg(t), '[]'::json)::text FROM (SELECT count(*)::int AS count FROM ticker_cards WHERE ticker = '${TICKER}') t`).trim())[0].count;
    expect(rowCount).toBe(2);

    const top = await getTopCards(new NextRequest('https://test.invalid/api/signals/top?horizon=t1&universe=stock', {
      headers: { authorization: 'Bearer fixture-only' },
    }));
    const ranked = await top.json();
    expect(top.status).toBe(200);
    expect(ranked.cards.some((card: Record<string, unknown>) => card.ticker === TICKER && card.source === 'synthetic-fixture' && card.barDate === '2026-11-17')).toBe(true);

    const digestPayload = {
      schemaVersion: 1,
      periodLabel: 'Signals for 2026-11-17 (synthetic fixture)',
      signals: [{ ticker: TICKER, direction: 'bullish', confidence: 'medium' }],
      generatedAt: '2026-11-17T20:00:00Z',
      sources: ['fixture-gcp3-signals'],
    };
    psqlCommand(`INSERT INTO signal_digest_cache (period_label, payload, generated_at) VALUES ('synthetic hydration digest', '${JSON.stringify(digestPayload).replaceAll("'", "''")}'::jsonb, now() - interval '1 day')`);
    process.env.MCP_BACKEND_URL = '';
    const digestResponse = await getDigest(new NextRequest('https://test.invalid/api/signals/digest', {
      headers: { authorization: 'Bearer fixture-only' },
    }));
    const digest = await digestResponse.json();
    expect(digestResponse.status).toBe(200);
    expect(digest.degraded).toBe(true);
    expect(digest.signals[0].ticker).toBe(TICKER);

    if (process.env.NWF_EMULATION_EVIDENCE_PATH) {
      const evidencePath = process.env.NWF_EMULATION_EVIDENCE_PATH;
      mkdirSync(dirname(evidencePath), { recursive: true });
      writeFileSync(evidencePath, JSON.stringify({
        fixtureId: 'session-2026-11-17',
        persistedCards: persisted,
        replayCounters: { first: { written: first.written, skipped: first.skipped }, replay: { written: replay.written, skipped: replay.skipped } },
        rankedCardApi: { status: top.status, tickerVisible: ranked.cards.some((card: Record<string, unknown>) => card.ticker === TICKER) },
        digestApi: { status: digestResponse.status, degraded: digest.degraded, ticker: digest.signals[0].ticker },
      }, null, 2) + '\n');
    }
  });
});
