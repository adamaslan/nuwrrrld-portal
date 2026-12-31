/**
 * Removes statistics a council seat made up (2026-12-30: a live run cited a
 * "Bloomberg back-test" and hit rates that appear in no DATA or RULES, and the
 * Chair repeated them as fact). The prompt rule asks models not to do this;
 * this is the deterministic check for when they do anyway.
 *
 * Dropped: a citation (named source, "studies show") absent from what the
 * model was given, and a hit-rate, back-test or past-frequency figure whose
 * numbers are absent from it. Kept: saying no such figure exists, and trade
 * sizing and levels ("risk 1%, stop 2% above entry"). It is a pattern check,
 * not a fact check: an invented claim worded another way gets through.
 */

/** An outside authority: must itself appear in the grounding. */
const CITATION =
  /\bBloomberg\b|\bFactSet\b|\bRefinitiv\b|\bMorningstar\b|\bReuters\b|\bstudies (?:show|find|found|suggest|indicate)\w*|\bresearch (?:shows?|finds?|found|suggests?|indicates?)/i;

/** A track-record metric: fine to mention, not to put a number on from nowhere. */
const METRIC = /back-?test\w*|hit[- ]rates?|win[- ]rates?|success rates?|\bstudy\b/i;

/** A percentage or ratio framed as how often something happened. */
const FREQUENCY_CLAIM =
  /\bhistorically\b[^.]*\d|\d\s*(?:%|percent)\s+of\s+(?:the\s+)?(?:time|days?|cases|trades|signals|instances|occurrences)|\b(?:reliability|accuracy|probability|odds)\b[^.]*\d+\s*(?:%|percent)|\d+\s*(?:%|percent)\s+(?:reliability|accuracy|probability)/i;

export const UNSUPPORTED_NOTE = "Unsupported statistic removed.";

const LABEL = /^(\s*(?:[-*]\s*)?(?:\*\*)?(?:OUTLOOK|BECAUSE|INVALIDATION|EXECUTION|DECIDER|IF_RIGHT|CHANGE_MY_MIND)(?:\*\*)?\s*:)(.*)$/i;

function normalize(text: string): string {
  return text.replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[\u00a0\u202f]/g, " ");
}

function numbers(text: string): string[] {
  return normalize(text).replace(/\[C\d+\]/g, "").replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?/g) ?? [];
}

function unsupported(sentence: string, grounding: string, grounded: Set<number>): boolean {
  const s = normalize(sentence);
  const citation = s.match(CITATION)?.[0];
  if (citation && !grounding.includes(citation.toLowerCase())) return true;
  if (!METRIC.test(s) && !FREQUENCY_CLAIM.test(s)) return false;
  return numbers(s).some((n) => !grounded.has(Number(n)));
}

export function stripUnsupportedClaims(answer: string, grounding: string): { text: string; removed: number } {
  const ground = normalize(grounding).toLowerCase();
  const grounded = new Set(numbers(grounding).map(Number));
  let removed = 0;
  const lines = answer.split("\n").map((line) => {
    const label = line.match(LABEL);
    const body = label ? label[2] : line;
    const sentences = body.split(/(?<=[.!?])\s+/);
    const kept = sentences.filter((sentence) => !unsupported(sentence, ground, grounded));
    if (kept.length === sentences.length) return line;
    removed += sentences.length - kept.length;
    const rest = kept.join(" ").trim();
    // A labelled line must survive so structured verdicts still parse.
    if (label) return `${label[1]} ${rest || UNSUPPORTED_NOTE}`;
    return rest;
  });
  if (!removed) return { text: answer, removed };
  const text = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { text: text.includes(UNSUPPORTED_NOTE) ? text : `${text}${text ? "\n\n" : ""}${UNSUPPORTED_NOTE}`, removed };
}
