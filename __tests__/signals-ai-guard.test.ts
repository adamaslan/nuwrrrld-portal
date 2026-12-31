import { describe, expect, it } from 'vitest';
import { adviceViolation, checkField, numbersIn, ungroundedNumbers } from '@/lib/shared/ai-text-guard';
import {
  fallbackRiskPlain, fallbackWhy, fallbackWrongIf, pickThreeToReview, validateQuestions, validateSetup,
} from '@/lib/shared/signals-ai';

describe('A13 advice-language guard', () => {
  it.each([
    'You should buy this before earnings.',
    'Strong buy into the close.',
    'This is a guaranteed gain.',
    'The stock will rise next week.',
    'Set a price target of 200.',
    'It is risk-free.',
  ])('catches %s', (text) => {
    expect(adviceViolation(text)).not.toBeNull();
  });

  it.each([
    'Not a buy or sell signal; past price behaviour only.',
    'The reading is not investment advice.',
    'Volume buyers were active on the day.',
    'The stock held support at $40.',
  ])('allows %s', (text) => {
    expect(adviceViolation(text)).toBeNull();
  });
});

describe('number grounding', () => {
  it('reads numbers with their written precision', () => {
    expect(numbersIn('Moves $1.25 or 3%').map((n) => [n.value, n.dp])).toEqual([[1.25, 2], [3, 0]]);
  });

  it('a written number must round to a supplied fact', () => {
    expect(ungroundedNumbers('Moves about 2.1% a day', [2.13])).toEqual([]);
    expect(ungroundedNumbers('Moves about 2.9% a day', [2.13])).toEqual(['2.9%']);
  });

  it('ignores the sign and skips years', () => {
    expect(ungroundedNumbers('Down 3% in 2026', [-3])).toEqual([]);
  });
});

describe('checkField', () => {
  it('rejects empty, too long, advice and ungrounded text', () => {
    expect(checkField('  ', { maxLen: 10 }).reason).toBe('empty');
    expect(checkField('abcdefghijk', { maxLen: 10 }).reason).toBe('too_long');
    expect(checkField('You should sell.', { maxLen: 100 }).reason).toBe('advice');
    expect(checkField('Stop at 9.9.', { maxLen: 100, facts: [1.0] }).reason).toBe('ungrounded');
  });

  it('accepts clean grounded text', () => {
    expect(checkField('Stop at 9.90.', { maxLen: 100, facts: [9.9] }).ok).toBe(true);
  });
});

describe('A05 and A06 shape rules', () => {
  it('drops a setup label outside the list', () => {
    expect(validateSetup('breakout')).toBe('breakout');
    expect(validateSetup('moon shot')).toBe('unclear');
    expect(validateSetup(undefined)).toBe('unclear');
  });

  it('needs exactly three questions under the length cap', () => {
    expect(validateQuestions(['What drove this?', 'How far is support?', 'What changed today?'])).toHaveLength(3);
    expect(validateQuestions(['Only one?'])).toBeNull();
    expect(validateQuestions(['a'.repeat(81), 'b', 'c'])).toBeNull();
  });
});

describe('fallbacks', () => {
  it('uses the plain templates', () => {
    expect(fallbackWhy('bullish', ['MACD', 'trend'])).toBe('Bullish. Strongest inputs: MACD, trend.');
    expect(fallbackWrongIf(182.4)).toBe('The reading weakens below $182.40.');
    expect(fallbackWrongIf(null)).toBeNull();
    expect(fallbackRiskPlain(2.14)).toBe('Moves about 2.1% on a typical day.');
  });
});

describe('A10 three to review', () => {
  const row = (ticker: string, score: number, flipped = false, isStale = false) =>
    ({ ticker, direction: 'bullish' as const, score, isStale, flipped });

  it('puts flips first, then score, skips stale, and one per group', () => {
    const rows = [row('AAA', 0.9), row('SMH', 0.8), row('SOXX', 0.7), row('ZZZ', 0.1, true), row('OLD', 0.99, false, true), row('MSFT', 0.5)];
    const groups: Record<string, string> = { SMH: 'semis', SOXX: 'semis' };
    const picks = pickThreeToReview(rows, (t) => groups[t] ?? null).map((r) => r.ticker);
    expect(picks).toEqual(['ZZZ', 'AAA', 'SMH']);
  });

  it('is the same on every call with the same input', () => {
    const rows = [row('B', 0.5), row('A', 0.5), row('C', -0.9)];
    const once = pickThreeToReview(rows, () => null).map((r) => r.ticker);
    const again = pickThreeToReview([...rows].reverse(), () => null).map((r) => r.ticker);
    expect(again).toEqual(once);
  });
});
