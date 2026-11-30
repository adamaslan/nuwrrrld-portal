import { describe, expect, it } from 'vitest';
import { buildNuAiGroundingPrompt } from '@/lib/nuai-grounding';

const base = {
  disclaimer: 'Research only.',
  portfolioContext: [],
  watchlist: [{ ticker: 'AAPL' }],
  digest: {
    schemaVersion: 1 as const,
    periodLabel: 'Synthetic fixture session',
    signals: [{
      id: 'AAPL', ticker: 'AAPL', direction: 'bullish' as const, timeframe: 'medium' as const,
      confidence: 'medium' as const, title: 'Synthetic', explanation: 'Synthetic evidence', indicators: ['RSI'],
      generatedAt: '2026-11-17T20:00:00Z', isStale: false,
    }],
    generatedAt: '2026-11-17T20:00:00Z',
    asOfDate: '2026-11-17',
    sources: ['fixture-gcp3-signals'],
  },
  ticker: 'AAPL',
  tickerBrief: 'Action: HOLD\nConfluence score: 0',
};

describe('NuAI hydration evidence context', () => {
  it('carries session and source provenance into the model prompt', () => {
    const prompt = buildNuAiGroundingPrompt(base);
    expect(prompt).toContain('market date 2026-11-17');
    expect(prompt).toContain('sources fixture-gcp3-signals');
    expect(prompt).toContain('REAL DATA: AAPL');
  });

  it('tells the model to qualify stale or degraded evidence', () => {
    const prompt = buildNuAiGroundingPrompt({ ...base, digest: { ...base.digest, degraded: true } });
    expect(prompt).toContain('STALE OR DEGRADED');
    expect(prompt).toContain('live data is unavailable');
  });

  it('states when evidence is missing instead of inventing a signal', () => {
    const prompt = buildNuAiGroundingPrompt({ ...base, digest: null, ticker: undefined, tickerBrief: null });
    expect(prompt).toContain('No live signals digest is currently available.');
    expect(prompt).not.toContain('REAL DATA:');
  });
});
