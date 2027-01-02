/**
 * Advice-language guard and number grounding for AI-written signal text (A13, A07 and the card fields).
 * Pure. A failed field is dropped and its template fallback is shown; the text is never rewritten.
 */

/** Phrases that tell the reader what to do or promise an outcome. */
const ADVICE: RegExp[] = [
  /\b(buy|sell|short)\s+(it|now|this|shares?|the stock|the dip)\b/i,
  /\byou should (buy|sell|hold|short|add|trim|exit)\b/i,
  /\b(strong buy|strong sell|buy the dip|must buy|must sell)\b/i,
  /\b(guarantee[sd]?|guaranteed (returns?|profits?|gains?)|risk[- ]free|can'?t lose|sure thing|no[- ]brainer)\b/i,
  /\b(will|is going to|set to|poised to) (go up|rise|surge|soar|crash|drop|fall|moon|rally|tank)\b/i,
  /\b(price target|target price)\b/i,
];

/** Sentences the product requires. They are removed before the check, so the guard does not flag them. */
const ALLOWED: RegExp[] = [
  /\bnot (a |an )?(buy|sell)( or (buy|sell))? signals?\b/gi,
  /\bnot (investment )?advice\b/gi,
];

/** Returns the matched phrase, or null when the text is clean. */
export function adviceViolation(text: string): string | null {
  let stripped = text;
  for (const allowed of ALLOWED) stripped = stripped.replace(allowed, ' ');
  for (const re of ADVICE) {
    const m = stripped.match(re);
    if (m) return m[0];
  }
  return null;
}

/** Numbers as written in text, with the decimal count they were written with. "$1.25" -> {value: 1.25, dp: 2}. */
export function numbersIn(text: string): { value: number; dp: number; raw: string }[] {
  const out: { value: number; dp: number; raw: string }[] = [];
  for (const m of text.matchAll(/(?<![\w.])-?\$?\d+(?:\.(\d+))?%?/g)) {
    const raw = m[0];
    const cleaned = raw.replace(/[$%]/g, '');
    const value = Number(cleaned);
    if (!Number.isFinite(value)) continue;
    out.push({ value, dp: m[1] ? m[1].length : 0, raw });
  }
  return out;
}

/**
 * A written number is grounded when some supplied fact rounds to it at the written precision.
 * Sign is ignored, because a fact of -3 may be written as "3%". Years and dates are skipped.
 */
export function ungroundedNumbers(text: string, facts: readonly number[]): string[] {
  const bad: string[] = [];
  for (const n of numbersIn(text)) {
    if (n.value >= 1900 && n.value <= 2100 && n.dp === 0) continue; // a year, not a figure
    const tol = 0.5 * Math.pow(10, -n.dp) + 1e-9;
    const ok = facts.some((f) => Math.abs(Math.abs(f) - Math.abs(n.value)) <= tol);
    if (!ok) bad.push(n.raw);
  }
  return bad;
}

export interface FieldCheck {
  ok: boolean;
  reason?: 'too_long' | 'empty' | 'advice' | 'ungrounded';
  detail?: string;
}

/** The one check every AI field goes through (A13). A failure means the template fallback is shown. */
export function checkField(text: string, opts: { maxLen: number; facts?: readonly number[] }): FieldCheck {
  const t = text.trim();
  if (!t) return { ok: false, reason: 'empty' };
  if (t.length > opts.maxLen) return { ok: false, reason: 'too_long', detail: `${t.length} > ${opts.maxLen}` };
  const advice = adviceViolation(t);
  if (advice) return { ok: false, reason: 'advice', detail: advice };
  if (opts.facts) {
    const bad = ungroundedNumbers(t, opts.facts);
    if (bad.length) return { ok: false, reason: 'ungrounded', detail: bad.join(', ') };
  }
  return { ok: true };
}
