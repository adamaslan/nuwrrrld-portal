import { describe, expect, it } from 'vitest';
import { normaliseDigest } from '@/lib/digest';

// G1: normaliseDigest used to drop returns, contributions and dataQualityScore from pushed digests.
describe('normaliseDigest keeps the fields the page reads', () => {
  it('round-trips returns, contributions and data quality', () => {
    const generated = new Date().toISOString();
    const raw = {
      signals: [{
        ticker: 'NVDA', direction: 'bullish', timeframe: 'short', confidence: 'high',
        generated_at: generated, score: 0.4, data_quality_score: 'fresh',
        contributions: [
          { name: 'RSI', strength: 'strong', weight: 0.3, family: 'momentum' },
          { name: 'bad', strength: 'weak', weight: -1, family: 'x' },
        ],
        returns: { '1d': 1.5 },
        return_metadata: { '1d': { start: '2026-12-28', end: '2026-12-29', price_basis: 'split-adjusted-close', verified: true } },
      }],
    };
    const [sig] = normaliseDigest(raw, ['test']).signals;
    expect(sig.dataQualityScore).toBe('fresh');
    expect(sig.contributions).toEqual([{ name: 'RSI', strength: 'strong', weight: 0.3, family: 'momentum' }]);
    expect(sig.returns?.['1d'].value).toBe(1.5);
  });

  it('an unknown data quality value is dropped, not passed through', () => {
    const [sig] = normaliseDigest({ signals: [{ ticker: 'A', direction: 'bearish', generated_at: new Date().toISOString(), data_quality_score: 'great' }] }, ['t']).signals;
    expect(sig.dataQualityScore).toBeUndefined();
  });
});
