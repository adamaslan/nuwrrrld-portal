/**
 * Card-pack pipeline for /dashboard/signals (A01–A07). Pure except for the injected model call.
 *
 * One batch = up to BATCH_SIZE tickers in one model call. Each field is checked on its own; a bad
 * field falls back to its template and the others are kept. There is no repair call, to save quota.
 */
import { checkField } from '@/lib/shared/ai-text-guard';
import {
  DATA_NOTE_FALLBACK,
  fallbackRiskPlain,
  fallbackWhy,
  fallbackWrongIf,
  validateQuestions,
  validateSetup,
  type SetupLabel,
} from '@/lib/shared/signals-ai';

export const PROMPT_VERSION = 'card-pack-1';
export const BATCH_SIZE = 10;
/** Maximum model calls per nightly run. The shared free quota is about 50 requests a day. */
export const MAX_CALLS_PER_RUN = 12;

const FALLBACK_QUESTIONS = [
  'What would weaken this reading?',
  'What changed since the last run?',
  'How does this compare with the broader market?',
] as const;

/** What the model is allowed to see for one ticker. Nothing else goes in the prompt. */
export interface CardFacts {
  ticker: string;
  direction: 'bullish' | 'bearish' | 'neutral';
  facts: {
    invalidation?: number | null;
    atr_pct?: number | null;
    sma_dist?: Record<string, number | null>;
    trend?: { level: string; dir: string } | null;
    liquidity?: { level: string; dollar_vol: number } | null;
    age_sessions?: number | null;
    bar_suspect?: { suspect: boolean } | null;
    second_opinion?: string | null;
  };
  contributions: { name: string; strength: string }[];
  scanText: string[];
}

export interface CardFields {
  why: string;
  wrong_if: string | null;
  risk_plain: string | null;
  setup: SetupLabel;
  questions: string[];
  caption: string | null;
  data_note: string | null;
}

export type FieldSource = 'ai' | 'template';

export interface CardAi {
  asOf: string;
  promptVersion: string;
  inputHash: string;
  fields: CardFields;
  source: Record<keyof CardFields, FieldSource>;
}

/** Numbers the model may quote: every finite number in the facts, recursively. */
export function factNumbers(v: unknown, out: number[] = []): number[] {
  if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
  else if (Array.isArray(v)) for (const x of v) factNumbers(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) factNumbers(x, out);
  return out;
}

/** FNV-1a over canonical JSON. A change in any input, or in PROMPT_VERSION, changes the hash. */
export function inputHash(card: CardFacts): string {
  const canon = (x: unknown): string => {
    if (Array.isArray(x)) return `[${x.map(canon).join(',')}]`;
    if (x && typeof x === 'object') {
      return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canon((x as Record<string, unknown>)[k])}`).join(',')}}`;
    }
    return JSON.stringify(x) ?? 'null';
  };
  const text = `${PROMPT_VERSION}|${canon(card)}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** The prompt. It asks for JSON keyed by ticker, with fixed field names and length limits. */
export function buildCardPrompt(batch: readonly CardFacts[]): string {
  const payload = batch.map((c) => ({
    ticker: c.ticker,
    direction: c.direction,
    facts: c.facts,
    contributions: c.contributions,
    scan_results: c.scanText,
  }));
  return [
    'You explain precomputed signal facts for a financial dashboard. You do not decide anything.',
    'Use only the numbers and names in the facts below. Do not give advice or predict prices.',
    'Return one JSON object keyed by ticker. Each value has these keys:',
    '  why (two sentences), wrong_if (one sentence), risk_plain (one sentence),',
    '  setup (one of: trend, pullback, breakout, reversal, range, unclear),',
    '  questions (exactly three strings of 80 characters or fewer), caption (180 characters or fewer),',
    '  data_note (one sentence, or null).',
    'Output JSON only.',
    '',
    JSON.stringify(payload),
  ].join('\n');
}

/** Pull the JSON object out of a model reply. Returns null when there is none. */
export function parseCardBatch(text: string): Record<string, Record<string, unknown>> | null {
  const stripped = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(stripped.slice(start, end + 1)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, Record<string, unknown>>;
  } catch {
    return null;
  }
}

/** Template fallbacks for every field. Used when the model is off, failed, or its text did not pass. */
export function templateFields(card: CardFacts): CardFields {
  const f = card.facts;
  const topNames = card.contributions.slice(0, 2).map((c) => c.name);
  const flags: string[] = [];
  if ((f.age_sessions ?? 0) > 1) flags.push('age');
  if (f.bar_suspect?.suspect) flags.push('bar_suspect');
  if (f.liquidity?.level === 'thin') flags.push('thin');
  return {
    why: fallbackWhy(card.direction, topNames),
    wrong_if: card.direction === 'neutral' ? null : fallbackWrongIf(f.invalidation ?? null),
    risk_plain: fallbackRiskPlain(f.atr_pct ?? null),
    setup: 'unclear',
    questions: [...FALLBACK_QUESTIONS],
    caption: null,
    data_note: flags.length ? DATA_NOTE_FALLBACK[flags[0] as keyof typeof DATA_NOTE_FALLBACK] : null,
  };
}

/** Check each model field on its own (A13 plus grounding). A failure keeps the template for that field only. */
export function shapeCardFields(card: CardFacts, raw: Record<string, unknown> | null, asOf: string): CardAi {
  const fallback = templateFields(card);
  const numbers = factNumbers(card.facts);
  const fields = { ...fallback };
  const source = Object.fromEntries(Object.keys(fallback).map((k) => [k, 'template'])) as CardAi['source'];

  const applyText = (key: 'why' | 'wrong_if' | 'risk_plain' | 'data_note' | 'caption', maxLen: number) => {
    const v = raw?.[key];
    if (typeof v !== 'string') return;
    if (!checkField(v, { maxLen, facts: numbers }).ok) return;
    (fields as Record<string, unknown>)[key] = v.trim();
    source[key] = 'ai';
  };
  if (raw) {
    applyText('why', 280);
    if (card.direction !== 'neutral') applyText('wrong_if', 200);
    applyText('risk_plain', 200);
    applyText('data_note', 200);
    applyText('caption', 180);
    // A05: only a label from the fixed list counts; anything else keeps the template (unclear, chip hidden).
    if (typeof raw.setup === 'string' && validateSetup(raw.setup) === raw.setup) {
      fields.setup = raw.setup as SetupLabel;
      source.setup = 'ai';
    }
    const qs = validateQuestions(raw.questions);
    if (qs) {
      fields.questions = qs;
      source.questions = 'ai';
    }
  }
  // A data note is only shown when a flag is set; a model note without a flag is dropped.
  if (!templateFields(card).data_note) {
    fields.data_note = null;
    source.data_note = 'template';
  }
  return { asOf, promptVersion: PROMPT_VERSION, inputHash: inputHash(card), fields, source };
}

export interface BatchResult {
  results: Record<string, CardAi>;
  skipped: string[];
  calls: number;
  modelUsed: boolean;
}

/**
 * Run the card pack over `cards`. Tickers whose hash and prompt version match `previous` are skipped.
 * `callModel` is injected: production passes the OpenRouter call, tests pass a fake.
 * If the call throws or returns unparsable text, every field in that batch uses its template.
 */
export async function runCardPack(
  cards: readonly CardFacts[],
  asOf: string,
  previous: Record<string, { inputHash: string; promptVersion: string }>,
  callModel: (prompt: string) => Promise<string>,
  maxCalls = MAX_CALLS_PER_RUN,
): Promise<BatchResult> {
  const skipped: string[] = [];
  const todo: CardFacts[] = [];
  for (const c of cards) {
    const prev = previous[c.ticker];
    if (prev && prev.inputHash === inputHash(c) && prev.promptVersion === PROMPT_VERSION) skipped.push(c.ticker);
    else todo.push(c);
  }
  const results: Record<string, CardAi> = {};
  let calls = 0;
  let modelUsed = false;
  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    const batch = todo.slice(i, i + BATCH_SIZE);
    let parsed: Record<string, Record<string, unknown>> | null = null;
    if (calls < maxCalls) {
      calls += 1;
      try {
        parsed = parseCardBatch(await callModel(buildCardPrompt(batch)));
      } catch {
        parsed = null;
      }
    }
    if (parsed) modelUsed = true;
    for (const card of batch) {
      const raw = parsed ? (parsed[card.ticker] ?? null) : null;
      results[card.ticker] = shapeCardFields(card, raw, asOf);
    }
  }
  return { results, skipped, calls, modelUsed };
}

/** Keys the card prompt may see. Anything else in the stored facts stays out of the model input. */
const CARD_FACT_KEYS = [
  "invalidation", "atr_pct", "sma_dist", "trend", "liquidity", "age_sessions", "bar_suspect", "second_opinion",
] as const;

/**
 * Build card inputs from a stored signal_facts payload. Tickers with no direction or no facts are skipped.
 * Scan text and contributions are empty until those are stored alongside the facts.
 */
export function cardsFromFactsPayload(payload: {
  order?: string[];
  tickers?: Record<string, Record<string, unknown>>;
}): CardFacts[] {
  const out: CardFacts[] = [];
  for (const ticker of payload.order ?? []) {
    const f = payload.tickers?.[ticker];
    const direction = f?.direction;
    if (!f || (direction !== "bullish" && direction !== "bearish" && direction !== "neutral")) continue;
    const facts: Record<string, unknown> = {};
    for (const k of CARD_FACT_KEYS) if (k in f) facts[k] = f[k];
    out.push({ ticker, direction, facts: facts as CardFacts["facts"], contributions: [], scanText: [] });
  }
  return out;
}
