/**
 * Nu AI assistant — shared types and guardrails.
 * The actual LLM call lives server-side (portal API) to protect the API key
 * and enforce rate limits. This module defines the contract both surfaces use.
 */

export const NU_AI_DISCLAIMER =
  'Nu AI provides informational responses only and is not personalised financial, ' +
  'investment, legal, or tax advice. Always perform your own due diligence.';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string; // ISO
}

export interface ChatRequest {
  messages: ChatMessage[];
  /** Ticker symbols the user currently holds — injected as context. */
  portfolioContext?: string[];
}

export interface ChatResponse {
  message: ChatMessage;
  /** Whether the response was cut short by a safety guardrail. */
  flagged?: boolean;
}

/** Out-of-scope topics Nu AI refuses to answer */
const REFUSED_PATTERNS = [
  /\b(tax evasion|insider trading|market manipulation|pump.?and.?dump)\b/i,
  /\b(specific (price )?target|buy exactly|sell exactly)\b/i,
];

export function isRefusedQuery(text: string): boolean {
  return REFUSED_PATTERNS.some(p => p.test(text));
}

/** Per-user daily token budget cap (approximate) */
export const NU_AI_DAILY_TOKEN_BUDGET = 50_000;

/**
 * Whether an atomic reservation (the running total *after* adding this
 * request's estimated tokens) has pushed the day's usage over budget.
 *
 * Pulled out as a pure function so the budget rule — reject only when the
 * post-reservation total exceeds the cap, and fail *open* when the
 * reservation itself couldn't be made (a metering outage shouldn't block the
 * product, matching lib/nuai-db.ts's existing fail-open convention) — is
 * testable without a database. The caller (lib/nuai-db.ts's `reserveTokens`)
 * does the actual atomic increment; this only decides what to do with the
 * result.
 */
export function reservationExceedsBudget(
  totalAfterReservation: number | null,
  budget: number = NU_AI_DAILY_TOKEN_BUDGET,
): boolean {
  return totalAfterReservation !== null && totalAfterReservation > budget;
}

/**
 * Summarise the WHOLE signals digest for Nu AI's system prompt, grouped by
 * direction with counts. The route used to pass only the first 8 signals, so a
 * digest listing 10+ bearish ETFs could be summarised as "no bearish signals"
 * when the first 8 happened to be bullish (Sunny's Dec 5 review).
 */
const TICKER_RE = /^[A-Z0-9.\-]{1,10}$/;
const KNOWN_DIRECTIONS = new Set(["bullish", "bearish", "neutral"]);
function sanitizeConfidence(c: string | number): string {
  if (typeof c === "number") return Number.isFinite(c) ? String(c) : "?";
  const t = String(c ?? "").trim();
  return /^[A-Za-z0-9.%\- ]{1,12}$/.test(t) ? t : "?";
}

export function buildDigestLine(
  digest: { generatedAt?: string; signals?: ReadonlyArray<{ ticker: string; direction: string; confidence: string | number }> } | null | undefined,
): string {
  const signals = digest && Array.isArray(digest.signals) ? digest.signals : [];
  if (signals.length === 0) return "No live signals digest is currently available.";
  const groups = new Map<string, string[]>();
  let shown = 0;
  for (const s of signals) {
    // Digest fields land in the system prompt: accept only the expected shape.
    const ticker = String(s?.ticker ?? "");
    if (!TICKER_RE.test(ticker)) continue;
    const direction = KNOWN_DIRECTIONS.has(String(s.direction)) ? String(s.direction) : "other";
    const confidence = sanitizeConfidence(s.confidence);
    const list = groups.get(direction) ?? [];
    list.push(`${ticker} (${confidence})`);
    groups.set(direction, list);
    shown++;
  }
  if (shown === 0) return "No live signals digest is currently available.";
  const order = ["bullish", "bearish", "neutral"];
  const keys = [...order.filter(k => groups.has(k)), ...[...groups.keys()].filter(k => !order.includes(k))];
  const parts = keys.map(k => `${groups.get(k)!.length} ${k}: ${groups.get(k)!.join(", ")}`);
  const when = typeof digest?.generatedAt === "string" && digest.generatedAt ? ` (generated ${digest.generatedAt.replace(/[\r\n]+/g, " ").slice(0, 40)})` : "";
  return `Latest signals digest${when}, ${shown} signals in total; this is the complete list, not a sample. ${parts.join("; ")}.`;
}
