// Pure output check for a free-model explanation of a computed scan result.
// It does not call any provider. It only decides whether text returned by a
// model may be shown, given the computed evidence it was asked to explain.
//
// A number in the explanation is allowed only if the same value appears among
// the computed components, the horizon, or the recipe's own threshold. Anything
// else is an invented figure. Claims that promote the scan beyond E0 research
// (predictions, advice, "guaranteed", current live prices) are rejected by
// phrase, because a free model is least reliable exactly there.

const FORBIDDEN_CLAIMS = [
  /\bguarantee[ds]?\b/i,
  /\bwill (rise|fall|go up|go down|outperform|beat)\b/i,
  /\bprofit(able|s)? (is|are) (certain|assured)\b/i,
  /\b(buy|sell) (now|today|this)\b/i,
  /\b(recommend|advise)[s]?\b/i,
  /\bpredict(s|ed|ion)?\b/i,
  /\bcurrent (live )?price\b/i,
  /\blive market (data|verified)\b/i,
];

/** Numbers as written in the text, e.g. "63", "-1.5", "12.25%". */
function numbersIn(text) {
  return [...String(text).matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}

/** Every finite number the computed result legitimately exposes. */
function allowedNumbers(result, recipe) {
  const allowed = new Set();
  const visit = (v) => {
    if (typeof v === "number" && Number.isFinite(v)) {
      allowed.add(v);
      // Allow a value rounded to the precision a reader would write it at.
      for (const digits of [0, 1, 2]) allowed.add(Number(v.toFixed(digits)));
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") Object.values(v).forEach(visit);
  };
  visit(result?.components);
  visit(result?.provenance?.horizon_sessions);
  if (recipe?.horizon != null) allowed.add(Number(recipe.horizon));
  if (recipe?.threshold != null) visit(recipe.threshold);
  return allowed;
}

/**
 * @param {string} text model-returned explanation
 * @param {{ recipe: object, result: object }} evidence the computed evidence it was given
 * @returns {{ ok: boolean, violations: string[] }}
 */
export function checkExplanation(text, evidence) {
  const violations = [];
  if (typeof text !== "string" || text.trim().length === 0) {
    return { ok: false, violations: ["empty explanation"] };
  }
  if (evidence?.result?.status !== "available") {
    violations.push("evidence is not available; an explanation of missing evidence is not allowed");
  }
  for (const pattern of FORBIDDEN_CLAIMS) {
    if (pattern.test(text)) violations.push(`forbidden claim: ${pattern.source}`);
  }
  const allowed = allowedNumbers(evidence?.result, evidence?.recipe);
  for (const n of numbersIn(text)) {
    const ok = [...allowed].some((a) => Math.abs(a - n) < 1e-9);
    if (!ok) violations.push(`number not in computed evidence: ${n}`);
  }
  return { ok: violations.length === 0, violations };
}
