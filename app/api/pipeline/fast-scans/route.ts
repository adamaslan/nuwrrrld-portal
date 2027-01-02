/**
 * POST /api/pipeline/fast-scans — run the six fast scans for a session over stored SIP bars.
 *
 * Called nightly by the Modal app (deploy/signals-page/modal_app.py). Dry run by default: the
 * response reports counts and writes nothing. Pass dryRun:false to store the payload as
 * precomputed_ai kind `fast_scans`, subject `latest`. Returns 502 when too many tickers errored.
 * Auth: Bearer PORTAL_PUSH_SECRET (the same guard the other pipeline routes use).
 */
import { NextRequest, NextResponse } from 'next/server';
import { loadSeries } from '@/lib/engine-db';
import { requirePushSecret } from '@/lib/pipeline-auth';
import { savePrecomputed } from '@/lib/precomputed-ai-db';
import { isIsoDate } from '@/lib/shared/engine-bars';
import type { Bar } from '@/lib/shared/se1/bottom-scans';
import { parseTickerParam } from '@/lib/shared/fast-scans';
import { runFastScans, summarise, type SeriesInput } from '@/lib/shared/fast-scans-run';

export const maxDuration = 300;

const MAX_TICKERS = 600;
const BARS_PER_TICKER = 300;

export async function POST(req: NextRequest) {
  const denied = requirePushSecret(req, 'fast-scans');
  if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as { session?: unknown; tickers?: unknown; dryRun?: unknown };
  if (!isIsoDate(body.session)) {
    return NextResponse.json({ error: 'session must be YYYY-MM-DD' }, { status: 400 });
  }
  if (!Array.isArray(body.tickers) || body.tickers.length === 0) {
    return NextResponse.json({ error: 'tickers must be a non-empty array' }, { status: 400 });
  }
  const tickers = [...new Set(body.tickers.map((t) => parseTickerParam(typeof t === 'string' ? t : null)))]
    .filter((t): t is string => t !== null)
    .slice(0, MAX_TICKERS);
  if (tickers.length === 0) {
    return NextResponse.json({ error: 'no valid tickers' }, { status: 400 });
  }
  const dryRun = body.dryRun !== false;

  const stored = await loadSeries(tickers, 'sip', BARS_PER_TICKER);
  const byTicker = new Map(stored.map((s) => [s.ticker, s]));
  const series: SeriesInput[] = tickers.map((ticker) => {
    const s = byTicker.get(ticker);
    const bars: Bar[] = s
      ? s.dates.map((date, i) => {
          const b = s.bars[i];
          return { date, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
        })
      : [];
    return { ticker, bars };
  });

  const { payload, scans } = runFastScans(series, body.session);
  const summary = { session: body.session, dryRun, ...payload.coverage, found: summarise(scans) };
  if (!payload.coverage.ok) {
    return NextResponse.json({ ok: false, summary }, { status: 502 });
  }
  if (dryRun) {
    return NextResponse.json({ ok: true, written: false, summary });
  }
  const saved = await savePrecomputed('fast_scans', 'latest', payload, null);
  if (!saved) {
    return NextResponse.json({ ok: false, summary }, { status: 500 });
  }
  return NextResponse.json({ ok: true, written: true, summary });
}
