import { describe, expect, it } from 'vitest';
import {
  BATCH_SIZE,
  PROMPT_VERSION,
  type CardFacts,
  buildCardPrompt,
  inputHash,
  parseCardBatch,
  runCardPack,
  shapeCardFields,
  templateFields,
} from '@/lib/shared/signals-ai-batch';

const card = (ticker: string, overrides: Partial<CardFacts> = {}): CardFacts => ({
  ticker,
  direction: 'bullish',
  facts: { invalidation: 182.4, atr_pct: 2.14, age_sessions: 0, liquidity: { level: 'liquid', dollar_vol: 3e7 },
    bar_suspect: { suspect: false }, sma_dist: { '20': 1.2, '50': 3.4, '200': 8.9 } },
  contributions: [{ name: 'MACD', strength: 'strong' }, { name: 'trend', strength: 'medium' }],
  scanText: [],
  ...overrides,
});

const good = {
  why: 'Trend and MACD both point up, with price 3.4 percent above its moving average.',
  wrong_if: 'The reading weakens below $182.40.',
  risk_plain: 'Moves about 2.1% on a typical day.',
  setup: 'trend',
  questions: ['What would weaken this?', 'How far is support?', 'What changed today?'],
  caption: 'Trend and momentum both up; 3.4 percent above its moving average.',
  data_note: null,
};

describe('shapeCardFields: each field on its own', () => {
  it('keeps every grounded, clean model field', () => {
    const out = shapeCardFields(card('AAA'), good, '2026-12-30');
    expect(out.source.why).toBe('ai');
    expect(out.fields.setup).toBe('trend');
    expect(out.source.setup).toBe('ai');
    expect(out.source.questions).toBe('ai');
  });

  it('a bad field falls back alone and the others are kept', () => {
    const out = shapeCardFields(card('AAA'), { ...good, why: 'You should buy this now.' }, '2026-12-30');
    expect(out.source.why).toBe('template');
    expect(out.fields.why).toBe('Bullish. Strongest inputs: MACD, trend.');
    expect(out.source.risk_plain).toBe('ai');
  });

  it('a window length the facts do not supply is ungrounded (50-day is not a fact)', () => {
    const out = shapeCardFields(card('AAA'), { ...good, why: 'Price is above its 50-day average.' }, 'x');
    expect(out.source.why).toBe('template');
  });

  it('an ungrounded number falls back', () => {
    const out = shapeCardFields(card('AAA'), { ...good, risk_plain: 'Moves about 9.9% on a typical day.' }, '2026-12-30');
    expect(out.source.risk_plain).toBe('template');
    expect(out.fields.risk_plain).toBe('Moves about 2.1% on a typical day.');
  });

  it('a setup outside the list is dropped to unclear', () => {
    const out = shapeCardFields(card('AAA'), { ...good, setup: 'moon shot' }, '2026-12-30');
    expect(out.fields.setup).toBe('unclear');
    expect(out.source.setup).toBe('template');
  });

  it('a data note with no flag is dropped; a flagged ticker gets one', () => {
    expect(shapeCardFields(card('AAA'), { ...good, data_note: 'Looks fine.' }, 'x').fields.data_note).toBeNull();
    const stale = card('BBB', { facts: { ...card('BBB').facts, age_sessions: 2 } });
    expect(shapeCardFields(stale, { ...good, data_note: null }, 'x').fields.data_note).toBe(
      'This reading is more than one session old.');
  });

  it('neutral cards get no wrong-if line', () => {
    const out = shapeCardFields(card('AAA', { direction: 'neutral' }), good, 'x');
    expect(out.fields.wrong_if).toBeNull();
  });
});

describe('parseCardBatch', () => {
  it('reads fenced JSON and rejects text with no object', () => {
    expect(parseCardBatch('```json\n{"AAA": {"why": "x"}}\n```')).toEqual({ AAA: { why: 'x' } });
    expect(parseCardBatch('sorry, no json here')).toBeNull();
    expect(parseCardBatch('{not json')).toBeNull();
  });
});

describe('prompt contents', () => {
  it('includes only the supplied facts, never a note about the model or the user', () => {
    const p = buildCardPrompt([card('AAA')]);
    expect(p).toContain('"ticker":"AAA"');
    expect(p).toContain('182.4');
    expect(p).not.toMatch(/adam|chillcoders|@/i);
  });
});

describe('runCardPack', () => {
  it('batches ten tickers per call', async () => {
    const cards = Array.from({ length: 23 }, (_, i) => card(`T${i}`));
    let calls = 0;
    await runCardPack(cards, 'x', {}, async () => { calls += 1; return '{}'; });
    expect(calls).toBe(Math.ceil(23 / BATCH_SIZE));
  });

  it('skips tickers whose hash and prompt version are unchanged', async () => {
    const c = card('AAA');
    const prev = { AAA: { inputHash: inputHash(c), promptVersion: PROMPT_VERSION } };
    let calls = 0;
    const out = await runCardPack([c, card('BBB')], 'x', prev, async () => { calls += 1; return '{}'; });
    expect(out.skipped).toEqual(['AAA']);
    expect(Object.keys(out.results)).toEqual(['BBB']);
    expect(calls).toBe(1);
  });

  it('a model outage gives template text for every card and the run still completes', async () => {
    const out = await runCardPack([card('AAA')], 'x', {}, async () => { throw new Error('quota'); });
    expect(out.modelUsed).toBe(false);
    expect(out.results.AAA.source.why).toBe('template');
    expect(out.results.AAA.fields).toEqual(templateFields(card('AAA')));
  });

  it('ignores tickers the model added that were not in the batch', async () => {
    const out = await runCardPack([card('AAA')], 'x', {}, async () => JSON.stringify({ AAA: good, ZZZ: good }));
    expect(Object.keys(out.results)).toEqual(['AAA']);
  });

  it('stops calling the model at the per-run cap', async () => {
    const cards = Array.from({ length: 30 }, (_, i) => card(`T${i}`));
    let calls = 0;
    const out = await runCardPack(cards, 'x', {}, async () => { calls += 1; return '{}'; }, 2);
    expect(calls).toBe(2);
    expect(Object.keys(out.results)).toHaveLength(30);
  });
});
