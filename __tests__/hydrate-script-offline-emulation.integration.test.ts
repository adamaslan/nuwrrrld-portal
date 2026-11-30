import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { NextRequest } from 'next/server';
import { psqlCommand } from './helpers/psql-tagged-sql';

vi.mock('@/lib/db', async () => {
  const { psqlTaggedQuery } = await import('./helpers/psql-tagged-sql');
  return { default: psqlTaggedQuery };
});
vi.mock('@/lib/pipeline-run-log-db', () => ({ logPipelineRun: vi.fn(async () => true) }));

const { GET, POST } = await import('@/app/api/pipeline/hydrate-universe/route');
const ticker = 'AAPL';
const projectRoot = process.cwd();
let server: ReturnType<typeof createServer>;
let portalUrl = '';

describe.skipIf(!process.env.NWF_EMULATION_PGDATABASE)('offline hydration script to Portal route to PostgreSQL', () => {
  beforeAll(async () => {
    if (!process.env.NWF_HYDRATION_REPLAY_FIXTURE) throw new Error('NWF_HYDRATION_REPLAY_FIXTURE must point to the synthetic recordings');
    if (!process.env.NWF_EMULATION_PGDATABASE?.startsWith('nwf_hydration_')) throw new Error('Unsafe emulation database name');
    psqlCommand(`DELETE FROM ticker_cards WHERE ticker = '${ticker}'; DELETE FROM ticker_universe WHERE ticker = '${ticker}';`);
    process.env.PORTAL_PUSH_SECRET = 'fixture-only';
    server = createServer(async (incoming, outgoing) => {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
      const method = incoming.method ?? 'GET';
      const body = Buffer.concat(chunks).toString('utf8');
      const request = new NextRequest(`http://${incoming.headers.host}${incoming.url}`, {
        method,
        headers: incoming.headers as Record<string, string>,
        ...(body ? { body } : {}),
      });
      const response = method === 'GET' ? await GET(request) : await POST(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      outgoing.end(await response.text());
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Could not bind the local route harness');
    portalUrl = `http://127.0.0.1:${address.port}`;
  }, 20_000);

  afterAll(async () => {
    if (server?.listening) {
      server.close();
      await once(server, 'close');
    }
    psqlCommand(`DELETE FROM ticker_cards WHERE ticker = '${ticker}'; DELETE FROM ticker_universe WHERE ticker = '${ticker}';`);
  });

  it('replays synthetic Alpaca bars through the real script and route with no vendor credentials', async () => {
    const child = spawn(process.execPath, ['scripts/hydrate-local.mjs', '--symbols=AAPL', '--universe=stock', '--host=local'], {
      cwd: projectRoot,
      env: {
        ...process.env,
        PORTAL_URL: portalUrl,
        PORTAL_PUSH_SECRET: 'fixture-only',
        NWF_ALPACA_REPLAY_REQUEST_ID: 'alpaca-bars-hydration-session-2026-11-17',
        ALPACA_API_KEY: '',
        ALPACA_API_SECRET: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const [code] = await once(child, 'exit');
    expect(code, `${stdout}\n${stderr}`).toBe(0);
    expect(stdout).toContain('alpaca_requests=1');
    expect(stdout).toContain('status=ok');

    const stored = JSON.parse(psqlCommand(`SELECT COALESCE(json_agg(row_to_json(c) ORDER BY c.horizon), '[]'::json)::text FROM (SELECT ticker, horizon, bar_date::text, source, is_final FROM ticker_cards c WHERE ticker = '${ticker}') c`).trim());
    expect(stored).toHaveLength(2);
    expect(stored.map((row: Record<string, unknown>) => row.horizon)).toEqual(['t1', 't2']);
    expect(stored.every((row: Record<string, unknown>) => row.source === 'hydrate-local' && row.is_final === true)).toBe(true);
    if (process.env.NWF_EMULATION_SCRIPT_EVIDENCE_PATH) {
      const evidencePath = process.env.NWF_EMULATION_SCRIPT_EVIDENCE_PATH;
      mkdirSync(dirname(evidencePath), { recursive: true });
      writeFileSync(evidencePath, JSON.stringify({
        fixtureId: 'alpaca-bars-hydration-session-2026-11-17',
        script: { exitCode: code, requests: 1, status: 'ok' },
        route: { ticker: ticker, persistedCards: stored },
      }, null, 2) + '\n');
    }
  }, 60_000);
});
