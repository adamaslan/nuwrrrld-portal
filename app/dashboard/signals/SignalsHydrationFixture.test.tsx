import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SignalsClient } from './SignalsClient';

vi.mock('@/components/SignalShareButton', () => ({ SignalShareButton: () => null }));
vi.mock('@/components/TrackRecordBadge', () => ({ TrackRecordBadge: () => null }));
vi.mock('@/components/SignalAskAnything', () => ({ SignalAskAnything: () => null }));
vi.mock('@/lib/shared/prefs', () => ({ getPref: vi.fn(async () => null), setPref: vi.fn(async () => undefined) }));

describe('Signals Digest hydration fixture presentation', () => {
  it('renders the fixture ticker and makes stale freshness visible', () => {
    render(<SignalsClient signals={[{
      id: 'AAPL', ticker: 'AAPL', direction: 'bullish', timeframe: 'medium', confidence: 'medium',
      title: 'Synthetic hydration signal', explanation: 'Fixture-backed evidence only.', indicators: ['RSI'],
      generatedAt: '2026-11-17T20:00:00Z', isStale: true, dataQualityScore: 'unknown',
    }]} />);

    expect(screen.getByText('AAPL')).toBeTruthy();
    expect(screen.getByText('Synthetic hydration signal')).toBeTruthy();
    expect(screen.getByText(/Data freshness unknown — last updated 2026-11-17T20:00:00Z/)).toBeTruthy();
  });
});
