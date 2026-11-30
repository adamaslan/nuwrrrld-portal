import type { DigestPayload } from '@/lib/digest';

export interface NuAiGroundingInput {
  disclaimer: string;
  portfolioContext: string[];
  watchlist: { ticker: string }[];
  digest: (DigestPayload & { degraded?: boolean }) | null;
  ticker: string | undefined;
  tickerBrief: string | null;
}

/** Build the exact evidence context passed to NuAI without making a model call. */
export function buildNuAiGroundingPrompt(input: NuAiGroundingInput): string {
  const { digest, ticker, tickerBrief } = input;
  const contextLine = input.portfolioContext.length > 0
    ? `The user currently holds: ${input.portfolioContext.join(', ')}.`
    : 'The user has not connected a portfolio yet.';
  const watchlistLine = input.watchlist.length > 0
    ? `The user's watchlist: ${input.watchlist.map(item => item.ticker).join(', ')}.`
    : 'The user has not added any tickers to their watchlist yet.';

  let digestLine = 'No live signals digest is currently available.';
  if (digest && Array.isArray(digest.signals) && digest.signals.length > 0) {
    const signals = digest.signals.slice(0, 8)
      .map(signal => `${signal.ticker} ${signal.direction} (${signal.confidence} confidence)`)
      .join('; ');
    const stale = digest.degraded || digest.signals.some(signal => signal.isStale);
    const provenance = [
      digest.asOfDate ? `market date ${digest.asOfDate}` : null,
      digest.sources?.length ? `sources ${digest.sources.join(', ')}` : null,
    ].filter(Boolean).join('; ');
    digestLine = `Latest signals digest (generated ${digest.generatedAt}${provenance ? `; ${provenance}` : ''})${stale ? ' [STALE OR DEGRADED: qualify any claims and state that live data is unavailable]' : ''}: ${signals}.`;
  }

  const tickerLine = ticker && tickerBrief
    ? `=== REAL DATA: ${ticker} ===\n${tickerBrief}`
    : null;
  return [
    'You are Nu AI, a financial information assistant for NuWrrrld Financial.',
    'You help users understand their portfolio, market signals, and financial concepts.',
    input.disclaimer,
    'Never provide specific buy/sell price targets or personalised trading advice.',
    'If you are uncertain, say so clearly rather than guessing.',
    'This app tracks sector/industry ETFs and the user\'s own watchlist, not individual stocks in general — if asked about a ticker outside that scope, say so plainly rather than apologizing as if something is broken.',
    contextLine,
    watchlistLine,
    digestLine,
    ...(tickerLine ? [tickerLine] : []),
  ].join('\n');
}
