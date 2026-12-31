/**
 * Removes statistics a council seat made up (2026-12-30: a live run cited a
 * "Bloomberg back-test" and hit rates that appear in no DATA or RULES, and the
 * Chair repeated them as fact). The prompt rule asks models not to do this;
 * this is the deterministic check for when they do anyway.
 *
 * Dropped: a citation (named source, "studies show") absent from what the
 * model was given, and a hit-rate, back-test or past-frequency figure whose
 * numbers are absent from it. Kept: saying no such figure exists, and trade
 * sizing and levels ("risk 1%, stop 2% above entry"). Never touched: a reply
 * carrying a decision (JSON, or a labelled verdict), which the caller parses
 * and validates itself. It is a pattern check,
 * not a fact check: an invented claim worded another way gets through.
 */

/** An outside authority: must itself appear in the grounding. */
const CITATION =
  /\bBloomberg\b|\bFactSet\b|\bRefinitiv\b|\bMorningstar\b|\bReuters\b|\bstudies (?:show|find|found|suggest|indicate)\w*|\bresearch (?:shows?|finds?|found|suggests?|indicates?)/i;

/*
 * Only the figure tied to a claim is checked. A price level or trade sizing
 * that happens to share a sentence with "odds" or "historically" is left alone.
 */
const NUM = String.raw`\d+(?:\.\d+)?`;
const UNIT = String.raw`(?:%|percent\b)`;
/** A percentage or range that is not trade sizing ("1% risk", "2% above entry"). */
const PCT =
  // Never start a match at the far end of a range ("risk 1-2%").
  String.raw`(?<![\d.])(?<!\d\s?%?\s?(?:-|to)\s?~?\s?)(?<!\b(?:risk|risking|stop|trim|size|allocate)\s(?:of\s|at\s|to\s)?)` +
  String.raw`${NUM}(?:\s*${UNIT})?(?:\s*(?:-|to)\s*~?\s*${NUM})?\s*${UNIT}` +
  String.raw`(?!\s*(?:risk\b|stop\b|trailing\b|position\b|above\b|below\b|of\s+(?:your\s+|the\s+)?(?:capital|equity|account|portfolio|position)))`;
const RATE = String.raw`(?:hit[- ]rates?|win[- ]rates?|success rates?|reliability|accuracy|probability|odds)`;
/** Up to six words between a rate and its figure, none of them about sizing. */
const LINK = String.raw`(?:\s+(?!(?:risk|stop|size|trim|cap|limit|buy|sell|enter|entry)\b)[a-z'-]+){0,6}?\s*[:=]?\s*[~>]?\s*`;

const TIED_FIGURES = [
  // "60-65% hit-rate"
  String.raw`(${PCT})\s*${RATE}`,
  // "reliability drops to ~45-50%", "win rate of 0.6"
  String.raw`\b${RATE}\b${LINK}(${PCT}|0\.\d+)`,
  // "62% of days", "7 out of 10 times"
  String.raw`(${NUM}(?:\s*-\s*${NUM})?\s*${UNIT})\s+of\s+(?:the\s+)?(?:time|days?|cases|trades|signals|instances|occurrences)\b`,
  String.raw`(${NUM}(?:\s+times)?\s+out\s+of\s+${NUM})`,
].map((source) => new RegExp(source, "gi"));

/** Words that make any percentage beside them a track-record claim. */
const TRACK_RECORD = /\bback-?test\w*|\bstudy\b/i;
const HISTORICALLY = /\bhistorically\b/i;

function claimedFigures(sentence: string): string[] {
  const found = TIED_FIGURES.flatMap((pattern) => Array.from(sentence.matchAll(pattern), (m) => m[1]));
  // "historically" reaches only to the end of its own clause.
  const scopes = TRACK_RECORD.test(sentence) ? [sentence] : sentence.split(";").filter((c) => HISTORICALLY.test(c));
  for (const scope of scopes) found.push(...(scope.match(new RegExp(PCT, "gi")) ?? []));
  return found.flatMap(numbers);
}

export const UNSUPPORTED_NOTE = "Unsupported statistic removed.";

/** The round-two critique labels. */
const LABEL = /^(\s*(?:[-*]\s*)?(?:\*\*)?(?:DECIDER|IF_RIGHT|CHANGE_MY_MIND)(?:\*\*)?\s*:)(.*)$/i;

/** A JSON object, or a verdict field at the start of a line. */
const DECISION = /\{\s*"|^[\s>*#-]*(?:OUTLOOK|BECAUSE|INVALIDATION|EXECUTION)[\s*]*:/im;

/** "No Bloomberg back-test ...", "Bloomberg data is not provided". */
const DENIED_BEFORE = /\b(?:no|without|lacks?|missing)\s+(?:[\w-]+\s+){0,2}$/i;
const DENIED_AFTER = /^(?:\s+[\w-]+){0,3}?\s+(?:is|are|was|were)\s+(?:not\s+(?:available|included|provided|listed|present|supplied|in)\b|unavailable|absent|missing)/i;

function normalize(text: string): string {
  return text.replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[\u00a0\u202f]/g, " ");
}

function numbers(text: string): string[] {
  return normalize(text).replace(/\[C\d+\]/g, "").replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?/g) ?? [];
}

function unsupported(sentence: string, grounding: string, grounded: Set<number>): boolean {
  const s = normalize(sentence);
  const invented = Array.from(s.matchAll(new RegExp(CITATION.source, "gi"))).some((m) =>
    !grounding.includes(m[0].toLowerCase()) &&
    !DENIED_BEFORE.test(s.slice(0, m.index)) && !DENIED_AFTER.test(s.slice(m.index + m[0].length)));
  if (invented) return true;
  return claimedFigures(s).some((n) => !grounded.has(Number(n)));
}

export function stripUnsupportedClaims(answer: string, grounding: string): { text: string; removed: number } {
  if (DECISION.test(answer)) return { text: answer, removed: 0 };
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
    // A labelled line survives, and carries its own note.
    if (label) return `${label[1]} ${rest ? `${rest} ` : ""}${UNSUPPORTED_NOTE}`;
    return rest;
  });
  if (!removed) return { text: answer, removed };
  const text = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { text: text.includes(UNSUPPORTED_NOTE) ? text : `${text}${text ? "\n\n" : ""}${UNSUPPORTED_NOTE}`, removed };
}
