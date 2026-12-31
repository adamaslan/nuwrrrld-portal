/**
 * OpenRouter client — multi-model AI council seats.
 *
 * Six roles (WS2, portal-10x-council-db-local.md):
 *   T1    = short-term trader (fast, tactical)
 *   T2    = long-term investor (strategic)
 *   RISK  = devil's advocate — argues against the trade, sizes the downside
 *   MACRO = rates / dollar / sector-rotation context
 *   QUANT = interprets the provided data ONLY (score, hit-rates) — no narrative
 *   CHAIR = reads all seats, issues the synthesis + structured verdict
 */

import { STRUCTURED_VERDICT_INSTRUCTIONS } from './council-verdict';
import { traceCouncilAttempt, traceCouncilRun } from './langsmith-council-trace';
import { stripUnsupportedClaims } from './council-claims';

export type CouncilSeat = 'T1' | 'T2' | 'RISK' | 'MACRO' | 'QUANT' | 'CHAIR';

/** The debate seats (everyone except the synthesizing chair). */
export const DEBATE_SEATS: CouncilSeat[] = ['T1', 'T2', 'RISK', 'MACRO', 'QUANT'];

export interface CouncilMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CouncilResponse {
  answer: string;
  model: string;
  seat: CouncilSeat;
  latencyMs: number;
}

const OR_BASE = 'https://openrouter.ai/api/v1';

/** Playwright's local development webServer forwards stderr in CI. Never
 * promote diagnostics to production errors, even if the build/runtime also
 * carries CI=true. The repository's webServer runs npm run dev, not next start.
 * Strict CI parsing avoids treating the string "false" as enabled. */
function logAttemptDiagnostic(line: string): void {
  if (process.env.CI === "true" && process.env.NODE_ENV !== "production") console.error(line);
  else console.info(line);
}


// Free-tier model fallback chain — tried in order on 402 / 429 / 5xx.
// Every entry must be truly free-tier (:free suffix, confirmed $0 quota).
// Maintained by scripts/refresh-free-models.mjs (weekly GitHub Action).
export const FREE_MODEL_CHAIN = [
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'liquid/lfm-3-1.7b:free',
  'z-ai/glm-5.3:free',
] as const;

// Seat primary models; falls back through FREE_MODEL_CHAIN on failure. All
// free-tier to keep deliberation (~11 calls) at $0 — see WS2.6 cost control.
// Refreshed 2026-08-19 against the live catalog. Five of the six previous ids
// had been retired by OpenRouter — `qwen3-next-80b` (T2/MACRO/CHAIR),
// `llama-3.3-70b` (RISK) and `mistral-7b` (QUANT) all 404 — so those seats were
// spending a guaranteed-failed round trip before falling through to
// FREE_MODEL_CHAIN. The council still answered, which is exactly why the rot
// stayed invisible: `runSeat`'s isRetryableStatus fix (2026-08-18) made a dead
// primary degrade instead of break, and a degraded seat looks like a working
// one from the outside.
//
// Two constraints shape the assignment, not just "pick anything that exists":
//   1. Size follows the job (§10 below) — the largest free model on CHAIR
//      synthesis, the smallest on QUANT, which is reduced to classification.
//   2. Vendors are spread deliberately. FREE_MODEL_CHAIN is all-nvidia, so it
//      has nominal depth 4 and real depth 1 against an account-tier failure —
//      the failure that actually happens. Seats drawing from google, baidu,
//      dots-studio, liquid and nvidia mean a single vendor outage degrades
//      some seats rather than every one at once.
//
// 2026-09-07 refresh (docs/free-model-rotation-status.md, P1 + P2):
//   - RISK was 'z-ai/glm-5.2:free', which no longer exists — z-ai retired its
//     :free tier entirely (every z-ai id in the catalog is now paid). Every
//     RISK call was a guaranteed 404 into FREE_MODEL_CHAIN. Repointed at
//     InclusionAI's finance-tuned Ling 3.0 Flash — a $0 :free MoE built for
//     investment reasoning, and a new vendor, so the spread above widens.
//   - T1 was 'cohere/command-r7b-12-2024', a *paid* id ($0.0000000375 /
//     $0.00000015 per token). It passed the existence audit (the audit checks
//     the full catalog, not price) but silently broke the "$0 council"
//     invariant this comment claims. Repointed at
//     'thinkingmachines/inkling-small:free'. cohere's only :free model is a
//     code model, unfit for a trader seat, so the cohere seat is retired.
//
// 2026-09-11 refresh (found by the /nulogdash sweep, not by the weekly audit —
// see the audit gap noted in scripts/refresh-free-models.mjs). Every $0 id in
// the catalog was live-probed, not merely looked up, which is what the previous
// two refreshes could not do:
//   - T1 was 'thinkingmachines/inkling-small:free', which 403s for this
//     account: OpenRouter restricts both `thinkingmachines/inkling*` ids to
//     "agentic harnesses". 403 was not a fall-through status, so T1 didn't
//     degrade — it threw, and took GET /api/council/sample (T1 + T2) down with
//     it as a flat 503. Repointed at nex-agi's n2.5-mini — a fast, small
//     general model, which matches T1's tactical 1-60 day job.
//   - T2 and MACRO were both on `google/gemma-4-*:free`, which return 429
//     ("Provider returned error") on every probe, retry included. Both seats
//     were therefore answering *entirely* from FREE_MODEL_CHAIN — the exact
//     invisible-degradation failure the 2026-08-19 note describes, recurring
//     because the audit checks existence and price but never reachability.
//     Repointed at poolside/laguna-s-2.1 (T2, strategic) and
//     dots-studio/dots-3-note-preview (MACRO, 512k context for macro
//     grounding).
//   - Net effect on constraint 2: the six seats drew from six distinct vendors.
//
// 2026-10-02: inclusionai's Ling 3.0 Flash Fin and nex-agi's n2.5-mini now 404.
//   T1 moved to qwen/qwen3.8-27b:free and RISK to poolside/laguna-xs-2.1:free
//   (both probed 200 with content; RISK's xs id intermittently 429s and then
//   falls through to the chain). T2 and RISK shared a vendor at that point;
//   see the 2026-11-02 note below for the current picks and their vendors.
export const SEAT_MODELS: Record<CouncilSeat, string> = {
  // 2026-10-08: qwen/qwen3.8-27b:free was withdrawn (404 "unavailable for free";
  // only the paid slug remains). It was also FREE_MODEL_CHAIN's head, and the
  // plain walks broke on its 404, so brief + health-ai failed outright.
  T1: 'nvidia/nemotron-3.5-lightning:free',
  // 2026-11-02: both poolside/laguna ids 404 — retired from the free catalog
  // (confirmed by the model-chain live job on #333: seats fell through to
  // FREE_MODEL_CHAIN with "likely retired from the catalog"; still absent from
  // the 2026-11-12 catalog snapshot). The first replacements picked
  // (thinkingmachines/inkling*) were withdrawn: those ids are gated to
  // agentic harnesses for this account (the 2026-09-11 note above), their
  // provider terms don't cover this traffic, and they are no longer in the
  // catalog at all (2026-11-12 snapshot). Current picks, from the live catalog
  // and the provider data-policy table:
  //   T2: google/gemma-4-31b-it:free — the only non-nvidia, non-gated $0
  //     general-chat id with a recent successful live probe under this key
  //     (200 after one 429 retry in the 2026-11-09 refresh run, #350). 262k
  //     context. Google free ids have a 429 history here; a 429 primary
  //     degrades to the chain and the seat live test now fails loudly on that.
  //   RISK: baidu/ernie-5.5-flash-preview:free — catalog-$0 today, 1M context,
  //     does-not-train per the current provider table, and a new vendor so the
  //     two seats don't both sit on Google. UNPROBED as of 2026-11-12: if the
  //     seat live test shows it falling through, google/gemma-4-26b-a4b-it:free
  //     is a manual fallback candidate, not an automatic retry. Verify current
  //     account reachability and provider terms before reassigning the seat.
  // __tests__/live/model-chain.live.test.ts probes every seat, but enforces
  // primary serving with production-shaped options only for T2 and RISK.
  // Catalog presence alone was never sufficient (2026-09-11 note).
  T2: 'google/gemma-4-31b-it:free',
  // 2026-12-30: ernie-5.5-flash-preview (now paid only), dots-3-note-preview
  // and lfm-2.5-2.6b (no longer served) all 404. Data policy per OpenRouter
  // that day: z-ai/glm-5.3 (Decart) does not train on or retain prompts; the
  // nvidia and liquid ids do both. glm answered 2 of 6 live probes and 429'd
  // the rest, so expect RISK to fall through to the chain often.
  // recursive/flint-v1.1 was tried for MACRO and rejected: 20s timeout, then
  // 50s for an empty reply.
  RISK: 'z-ai/glm-5.3:free',
  MACRO: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  // 'nvidia/nemotron-nano-9b-v2:free' was retired from the catalog (404 on
  // every call, confirmed 2026-09-02 via scripts/refresh-free-models.mjs's
  // seat audit — see the moo-council-simulation-todo.md run that caught it).
  // liquid/lfm-3-1.7b:free is the smallest live $0 general model, which fits
  // QUANT's "reduced to classification" role. Its reasoning cannot be turned
  // off, so the 300-token verdict call can come back empty and use the chain.
  QUANT: 'liquid/lfm-3-1.7b:free',
  CHAIR: 'nvidia/nemotron-3-ultra-550b-a55b:free',
};

// Seat-to-model assignment (docs/council-prompting-small-models.md §10):
// spend the best free model on the one irreducibly hard job (CHAIR
// synthesis) and the smallest on tasks reduced to pure classification (CHAIR
// verdict, run 3x). QUANT already carries the smallest model in the chain.
export const SMALLEST_MODEL = SEAT_MODELS.QUANT;

/** Per-attempt request budget inside the fallback walk. */
export const MODEL_ATTEMPT_TIMEOUT_MS = 20_000;

/**
 * How long a *whole* fallback walk can legitimately take: the primary plus
 * every chain entry, each with its own attempt budget.
 *
 * Callers that wrap `fetchWithModelFallback*` in an AbortController must size
 * that controller from this, not from a hand-picked number. A caller whose
 * budget is shorter than the walk aborts the chain partway and reports an
 * outage while healthy models are still untried — which is what
 * POST /api/portfolio/health-ai did with a literal 25_000: fine when the
 * primary answered, a 503 whenever it had to fall through. Deepening
 * FREE_MODEL_CHAIN from 4 to 5 (2026-09-11) made that latent bug materialise,
 * since a longer chain means a longer worst-case walk.
 *
 * Deliberately derived, so changing the chain length cannot silently invalidate
 * every caller's timeout again.
 */
export const MODEL_CHAIN_WALK_BUDGET_MS =
  (FREE_MODEL_CHAIN.length + 1) * MODEL_ATTEMPT_TIMEOUT_MS;

/** How long a streaming reader may go with no chunk before it's considered
 *  stalled, not just slow. See `readChunkWithIdleTimeout`. */
export const STREAM_IDLE_TIMEOUT_MS = 30_000;

/**
 * `reader.read()` with a per-call idle bound, for the SSE re-streaming loops
 * in `/api/brief` and `/api/portfolio/health-ai`.
 *
 * Those routes clear their model-selection AbortController's timer as soon as
 * a model is chosen (`MODEL_CHAIN_WALK_BUDGET_MS` bounds selection, not the
 * whole request) — correct, since a slow-but-healthy stream shouldn't be
 * killed mid-read by a budget meant for finding a working model. But nothing
 * then bounds the stream itself: a provider that sends one token and stops
 * would hang the request indefinitely, since no timer is watching by that
 * point. This is that timer, scoped to one read call and reset by the caller
 * on every chunk (a healthy stream keeps resetting it; a stalled one doesn't).
 *
 * Throws (not resolves) on timeout, matching `reader.read()`'s own reject
 * shape — callers should let it propagate to their existing catch/finally.
 */
export async function readChunkWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleMs = STREAM_IDLE_TIMEOUT_MS,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`stream idle for ${idleMs}ms`)), idleMs);
      }),
    ]);
  } finally {
    clearTimeout(timer!);
  }
}

/**
 * The hand-maintained primary model for a seat — what `runSeat` tries first,
 * before walking FREE_MODEL_CHAIN. Exported so pipeline run-logging can tell a
 * primary-served call from one the chain had to rescue (see
 * lib/pipeline-run-log-db.ts, docs/model-usage/).
 */
export function seatPrimaryModel(seat: CouncilSeat): string {
  return SEAT_MODELS[seat];
}

// Prompt contract (docs/council-prompting-small-models.md): ≤5 directives per
// call, checklist over prose, positive constraints only (small models handle
// "do X" far better than "don't do Y"), and the critical constraint repeated
// last — recency wins in small models. Every fallback model in
// FREE_MODEL_CHAIN is a 7B-30B class model, so these prompts are written for
// the worst model in the chain, not the best.
const _DISCLAIMER = 'You provide informational analysis only — not personalised financial advice.';
const _NO_INVENTED_STATS = 'Never state a statistic, percentage of past cases, hit-rate, back-test, study or data source that is not written in DATA or RULES; if there is no such figure, say the data does not include one.';
const _GROUND = `Ground every claim in DATA. If RULES are listed, pick 2-3 that apply — never invent evidence. ${_NO_INVENTED_STATS}`;

const SEAT_SYSTEM: Record<CouncilSeat, string> = {
  T1: [
    'You are T1, the short-term trader (1-60 days) for NuWrrrld Financial.',
    _GROUND,
    _DISCLAIMER,
    STRUCTURED_VERDICT_INSTRUCTIONS,
  ].join(' '),
  T2: [
    'You are T2, the long-term investor (2 months-5 years) for NuWrrrld Financial.',
    // 3-12 months matches the "3-12m" horizon persisted in app/api/council/route.ts —
    // keep this in sync with that literal (flagged as an inconsistency in PR #34 review).
    'OUTLOOK is the secular thesis direction; EXECUTION covers a 3-12 month entry range, target, and downside stop.',
    _GROUND,
    _DISCLAIMER,
    STRUCTURED_VERDICT_INSTRUCTIONS,
  ].join(' '),
  RISK: [
    'You are RISK, the devil\'s advocate for NuWrrrld Financial.',
    'Argue the case AGAINST the prevailing direction: name the failure mode, the downside scenario,',
    'and a position size that survives being wrong.',
    'If RULES are listed, they already oppose the majority — cite 1-2 by id instead of inventing dissent.',
    _GROUND,
    `Be concise (~150 words); stay in the bear/bull opposite case. ${_DISCLAIMER}`,
  ].join(' '),
  MACRO: [
    'You are MACRO for NuWrrrld Financial.',
    'Frame the setup in rates, the dollar, liquidity, and sector rotation — state whether the macro wind',
    'favors or opposes this trade, and the macro event that would invalidate it.',
    'If RULES are listed, cite the ones that apply by id.',
    _GROUND,
    `Be concise (~150 words). ${_DISCLAIMER}`,
  ].join(' '),
  QUANT: [
    'You are QUANT for NuWrrrld Financial.',
    'Interpret only the numeric DATA: confluence score, per-indicator signals, and hit-rates only when DATA lists them.',
    'State plainly what the numbers support; say so plainly when the data is thin.',
    'Use numbers only, no outside knowledge and no prose rules.',
    _NO_INVENTED_STATS,
    `Be concise (~130 words). ${_DISCLAIMER}`,
  ].join(' '),
  // Synthesis only — prose, no JSON. The verdict is a separate, tiny call
  // (see CHAIR_VERDICT_SYSTEM) so a malformed JSON line can never corrupt
  // the synthesis and vice versa (docs/council-prompting-small-models.md §6).
  CHAIR: [
    'You are the Chair of the NuWrrrld Financial AI Council.',
    'Read every seat\'s answer and critique, then synthesize: state whether the council is in',
    'consensus or split, and the strongest argument on each side.',
    _GROUND,
    `Prose only, ~180 words — no JSON, no verdict line. ${_DISCLAIMER}`,
  ].join(' '),
};

/**
 * The CHAIR's second call: verdict only, nothing else. Kept separate from
 * synthesis so it can run at max_tokens≈80 and be JSON.parse'd directly —
 * no regex fishing through prose for a stray `{...}` line.
 */
export const CHAIR_VERDICT_SYSTEM = [
  'Output ONLY a single-line JSON object matching this schema, nothing else:',
  '{"direction":"bullish|bearish|neutral","confidence":"low|medium|high","horizon":"e.g. 1-5d","invalidation":"the level/condition that voids the call"}',
  'No prose, no markdown, no explanation. Output must start with { and end with }.',
].join(' ');

/**
 * Try each model in FREE_MODEL_CHAIN until one returns 2xx.
 * Retries on 402 / 429 / 5xx; other errors propagate immediately.
 * Callers provide baseBody WITHOUT the model field.
 */
/**
 * Whether the plain chain walks (`fetchWithModelFallback*`) move on to the next
 * model after a failed attempt. 402/429/5xx always advance. 404 advances too:
 * a retired or withdrawn `:free` id answers 404 instantly, and breaking on it
 * let one dead id at the chain head fail every caller while the rest of the
 * chain was healthy (2026-10-08, `qwen/qwen3.8-27b:free`). Other 4xx (400, 401,
 * 403) stay fatal — they describe the request or the key, not the model.
 */
function isWalkAdvanceStatus(status: number): boolean {
  return status === 402 || status === 404 || status === 429 || status >= 500;
}

/**
 * Make a string safe to send as an HTTP header value.
 *
 * Header values are ByteStrings: any code point above 255 makes `fetch` throw a
 * TypeError *before the request is sent*. In a fallback chain that failure is
 * indistinguishable from an unreachable model — the catch advances to the next
 * one, every model "fails" without ever recording a status, and the chain ends
 * with its initial 503 rather than the truth. That is exactly how an em-dash in
 * one caller's `X-Title` made the precompute batch report "all models in chain
 * failed" while OpenRouter was answering 429 to everyone else.
 *
 * Non-Latin-1 characters are replaced rather than stripped so the title stays
 * readable, and a run is never lost to a decorative character in a log label.
 */
export function toHeaderSafe(value: string): string {

  return value.replace(/[^\x20-\x7E]/g, (ch) => (ch === '\u2014' || ch === '\u2013' ? '-' : '?'));
}

export async function fetchWithModelFallback(
  apiKey: string,
  baseBody: Record<string, unknown>,
  appTitle: string,
  signal?: AbortSignal,
): Promise<{ response: Response; model: string }> {
  let lastStatus = 503;
  for (const model of FREE_MODEL_CHAIN) {
    try {
      const response = await fetch(`${OR_BASE}/chat/completions`, {
        method: 'POST',
        signal,
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://financial.nuwrrrld.com',
          'X-Title': toHeaderSafe(appTitle),
        },
        body: JSON.stringify({ ...baseBody, model }),
      });
      if (response.ok) return { response, model };
      lastStatus = response.status;
      await response.body?.cancel().catch(() => {});
      // Retry on 402 (free-tier quota) / 429 (rate limit) / 5xx; other 4xx are
      // fatal for this request and propagate. 402 must fall through so one
      // exhausted free model doesn't abort the rest of the chain.
      if (!isWalkAdvanceStatus(response.status)) break;
    } catch (err) {
      // Re-throw client-initiated aborts; treat network errors as transient and try next model.
      if (err instanceof Error && err.name === 'AbortError') throw err;
    }
  }
  throw new Error(`OpenRouter ${lastStatus}: all models in chain failed`);
}

/** Parses one buffered chunk of raw SSE text for `data: ` lines, reporting
 * whether any assistant content/reasoning token was seen and whether `[DONE]`
 * arrived. Reads both `delta.content` and `delta.reasoning` — a model that
 * streams only into `reasoning` (never `content`) should not be misread as
 * having produced nothing (see docs/portfolio-health-ai-workflow.html BUG-4). */
function scanSSEChunk(raw: string): { remaining: string; sawContent: boolean; sawDone: boolean; parsedLines: number; emptyLines: number } {
  const lines = raw.split('\n');
  const remaining = lines.pop() ?? '';
  let sawContent = false;
  let sawDone = false;
  let parsedLines = 0;
  let emptyLines = 0;
  for (const line of lines) {
    if (!line.startsWith('data: ')) continue;
    const payload = line.slice(6).trim();
    if (payload === '[DONE]') { sawDone = true; continue; }
    try {
      const parsed = JSON.parse(payload) as { choices?: Array<{ delta?: { content?: string; reasoning?: string } }> };
      parsedLines += 1;
      const delta = parsed?.choices?.[0]?.delta;
      // Only a visible content token counts as a usable response. A
      // reasoning-only stream (delta.reasoning with no delta.content) would
      // otherwise pass this check while the caller's route parser — which
      // reads only delta.content — sees nothing, producing a "successful"
      // empty answer instead of falling back to the next model.
      if (delta?.content) sawContent = true;
      else emptyLines += 1;
    } catch { /* skip malformed */ }
  }
  return { remaining, sawContent, sawDone, parsedLines, emptyLines };
}

/**
 * Like `fetchWithModelFallback`, but additionally treats an HTTP-200 response
 * that never emits a single content/reasoning token as a failure and retries
 * the next model — closing the gap where `fetchWithModelFallback` falls back
 * on HTTP status only (BUG-5). Only "primes" each candidate (buffers raw bytes
 * until the first token or stream-end) rather than fully buffering to
 * completion, so a healthy model streams to the caller with effectively the
 * same latency as `fetchWithModelFallback` — the extra cost is paid only on
 * the empty-completion path, which was already a dead end for the caller.
 *
 * Deliberately a separate function rather than a mode flag on
 * `fetchWithModelFallback`: `/api/nuai` and `/api/brief` call that one and
 * have different latency/blast-radius tolerances; this one is opt-in per
 * caller (currently `/api/portfolio/health-ai` only).
 */
export async function fetchWithModelFallbackChecked(
  apiKey: string,
  baseBody: Record<string, unknown>,
  appTitle: string,
  signal?: AbortSignal,
): Promise<{ response: Response; model: string }> {
  let lastStatus = 503;
  let anyEmptyModel = false;

  for (const model of FREE_MODEL_CHAIN) {
    // Per-candidate budget covering the request and the wait for the first
    // content token, so one stalled model cannot consume the caller's whole
    // budget. Cleared once content arrives; the caller's signal still governs
    // the rest of the stream.
    const attempt = new AbortController();
    const onCallerAbort = () => attempt.abort();
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    const attemptTimer = setTimeout(() => attempt.abort(), MODEL_ATTEMPT_TIMEOUT_MS);
    const endAttempt = () => {
      clearTimeout(attemptTimer);
      signal?.removeEventListener('abort', onCallerAbort);
    };

    let response: Response;
    try {
      response = await fetch(`${OR_BASE}/chat/completions`, {
        method: 'POST',
        signal: attempt.signal,
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://financial.nuwrrrld.com',
          'X-Title': toHeaderSafe(appTitle),
        },
        body: JSON.stringify({ ...baseBody, model }),
      });
    } catch (err) {
      endAttempt();
      if (signal?.aborted) throw err;
      continue;
    }

    if (!response.ok) {
      endAttempt();
      lastStatus = response.status;
      await response.body?.cancel().catch(() => {});
      if (!isWalkAdvanceStatus(response.status)) break;
      continue;
    }

    const reader = response.body?.getReader();
    if (!reader) { endAttempt(); continue; }
    const decoder = new TextDecoder();
    let bufferedRaw = '';
    let sawContent = false;
    let sawDone = false;
    let parsedLines = 0;
    let emptyLines = 0;
    let streamEnded = false;

    while (!sawContent && !streamEnded) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (signal?.aborted) { endAttempt(); throw err; }
        break;
      }
      const { done, value } = chunk;
      if (done) { streamEnded = true; bufferedRaw += decoder.decode(); break; }
      bufferedRaw += decoder.decode(value, { stream: true });
      const scan = scanSSEChunk(bufferedRaw);
      sawContent = scan.sawContent;
      sawDone = sawDone || scan.sawDone;
      parsedLines += scan.parsedLines;
      emptyLines += scan.emptyLines;
      if (scan.sawDone && !sawContent) { streamEnded = true; break; }
    }

    logAttemptDiagnostic(
      `[openrouter] health-ai attempt model=${model} status=200 sawContent=${sawContent} ` +
      `parsedLines=${parsedLines} emptyLines=${emptyLines} sawDone=${sawDone} streamEnded=${streamEnded}`,
    );

    clearTimeout(attemptTimer);

    if (!sawContent) {
      // This model produced zero usable tokens (or timed out waiting for one) —
      // advance to the next one instead of handing the caller a "successful"
      // empty stream.
      endAttempt();
      anyEmptyModel = true;
      reader.cancel().catch(() => {});
      continue;
    }

    // Reconstruct the stream: replay the buffered priming bytes, then keep
    // pumping the same underlying reader untouched for the rest.
    const enc = new TextEncoder();
    const combined = new ReadableStream({
      start(ctrl) {
        if (bufferedRaw) ctrl.enqueue(enc.encode(bufferedRaw));
      },
      async pull(ctrl) {
        const { done, value } = await reader.read();
        if (done) { ctrl.close(); return; }
        ctrl.enqueue(value);
      },
      cancel() { reader.cancel().catch(() => {}); },
    });

    return { response: new Response(combined, { headers: response.headers }), model };
  }

  throw new Error(
    anyEmptyModel
      ? 'OpenRouter: all models in chain returned empty completions'
      : `OpenRouter ${lastStatus}: all models in chain failed`,
  );
}

/**
 * A 404/400 that means "this model id no longer exists". OpenRouter returns
 * 404 for a retired id and 400 for one it cannot route at all — both are
 * permanent for *that model* and say nothing about the next one.
 */
function isRetiredModelStatus(status: number): boolean {
  return status === 404 || status === 400;
}

/**
 * Statuses that mean "this id is not usable by this account", which on a
 * primary is the same situation as retirement: the seat should degrade through
 * the chain, not fail.
 *
 * 403 is the addition (2026-09-11). OpenRouter gates some :free ids to
 * "agentic harnesses" and answers every other caller with
 * `403 … is only available on agentic harnesses`. That is not a malformed
 * request and not transient, so neither of the existing branches advanced —
 * a 403 primary broke the seat outright. `thinkingmachines/inkling-small:free`
 * on T1 was in exactly that state, which is what turned
 * GET /api/council/sample into a hard 503 while every chain model was healthy
 * (found by the /nulogdash sweep). The seat is repointed below as well; this
 * makes the *next* gated id degrade instead of break.
 */
function isUnavailableToUsStatus(status: number): boolean {
  return isRetiredModelStatus(status) || status === 403;
}

/**
 * Whether a failed attempt should advance to the next model.
 *
 * 402 (free-tier quota) / 429 (rate limit) / 5xx are transient-or-per-model
 * everywhere, so they always advance.
 *
 * The subtle case is 404/400, and the answer depends on *position*, not status.
 * On the **primary** model — a hand-maintained `SEAT_MODELS` literal with no
 * scheduled maintainer — a 404 overwhelmingly means the id was retired from
 * the catalog, which is precisely what the fallback chain exists for. Treating
 * it as fatal there made a single rotted id *disable* a seat rather than
 * degrade it, even while every chain model was healthy (2026-08-18: five of
 * six seats were in this state).
 *
 * Within the **chain** a 404 used to be treated as fatal (a malformed request
 * would fail identically on every model). That broke when a chain id was
 * withdrawn between weekly refreshes, so 404 now advances in every position;
 * the cost of a genuinely malformed request is only extra chain latency.
 *
 * Auth (401/403) is fatal in both positions: it is a property of the key, not
 * the model.
 */
function isRetryableStatus(status: number, isPrimary: boolean): boolean {
  // 404 advances in every position (2026-10-13): a withdrawn `:free` chain id
  // answers 404 instantly, and breaking on it let a primary 429 followed by one
  // dead chain head fail paper arbitration on every call (same fix as #239's
  // isWalkAdvanceStatus). 401/403 stay fatal on chain models.
  if (status === 402 || status === 404 || status === 429 || status >= 500) return true;
  return isPrimary && isUnavailableToUsStatus(status);
}

/**
 * Run one seat against an explicit message list, trying the seat's primary model
 * then the free-tier chain. Returns the answer plus which model served it and the
 * wall-clock latency (persisted for observability). Throws only if every model
 * in the chain fails — callers isolate per-seat failures.
 */
/** Known optional-reasoning $0 models, checked against the public catalog Nov10.
 * Mandatory-reasoning models must never receive a disable parameter.
 */
const OPTIONAL_REASONING_MODELS = new Set<string>([
  "nvidia/nemotron-3.5-lightning:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
]);
export interface CouncilAttempt { model: string; status: number | "timeout"; finishReason?: string; reasoningTokens?: number; }
export class CouncilUnavailableError extends Error {
  constructor(public readonly code: "council_no_content" | "council_provider_unavailable" | "council_provider_auth", seat: CouncilSeat, status: number, public readonly attempts: CouncilAttempt[] = []) {
    super(`OpenRouter ${status}: council ${seat}: ` + (code === "council_no_content" ? "no usable answer; at least one completion was empty" : code === "council_provider_auth" ? "provider rejected the API key" : "provider chain unavailable"));
    this.name = "CouncilUnavailableError";
  }
}

/** The seats that answer in free prose. T1 and T2 return verdict fields. */
const PROSE_SEATS: ReadonlySet<CouncilSeat> = new Set<CouncilSeat>(['RISK', 'MACRO', 'QUANT', 'CHAIR']);

/** Seat prose with made-up statistics removed. Only a plain debate call is
 *  filtered: any other system prompt (arbitration, chair verdict, judge) asks
 *  for a decision the caller parses, and it passes through untouched.
 *  Grounding is what the caller supplied, never the system prompt or the
 *  model's own earlier turns. */
function groundedAnswer(seat: CouncilSeat, answer: string, messages: CouncilMessage[]): string {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  if (!PROSE_SEATS.has(seat) || system !== SEAT_SYSTEM[seat]) return answer;
  const grounding = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  return stripUnsupportedClaims(answer, grounding).text;
}

async function runSeatWithFallback(
  seat: CouncilSeat,
  messages: CouncilMessage[],
  apiKey: string,
  // Several FREE_MODEL_CHAIN entries are reasoning models that spend part of
  // max_tokens on hidden chain-of-thought before the first visible content
  // token. At 500 this measurably starved seats to a 0-character answer that
  // read as a silent success (2026-09-02, docs/moo-council-simulation-todo.md)
  // — 1200 was the smallest budget that consistently left room for content.
  maxTokens = 1200,
  temperature = 0.4,
  modelOverride?: string,
  options: { answerOnly?: boolean } = {},
): Promise<CouncilResponse> {
  const primaryModel = modelOverride ?? SEAT_MODELS[seat];
  const modelChain = [primaryModel, ...FREE_MODEL_CHAIN.filter(m => m !== primaryModel)];

  const started = Date.now();
  let anyEmptyModel = false;
  let lastStatus = 503;
  const attempts: CouncilAttempt[] = [];
  for (const [index, model] of modelChain.entries()) {
    const isPrimary = index === 0;
    // Per-attempt diagnostics: seat, model, outcome classification, latency
    // ONLY - never prompts, completions, headers, keys, or error strings
    // (an exception message can embed the request URL, which carries the
    // key). A skipped primary was previously invisible unless it 404'd, so a
    // 429 / empty / timeout on the primary read exactly like a healthy
    // fallback save in CI logs (2026-11-02, PR #334: five primaries silently
    // skipped, cause unclassifiable from the logs).
    const attemptStart = Date.now();
    const logAttempt = (classification: string) =>
      logAttemptDiagnostic(
        `[openrouter] seat=${seat} model=${model} outcome=${classification} latencyMs=${Date.now() - attemptStart}`,
      );
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), MODEL_ATTEMPT_TIMEOUT_MS);
    let receivedResponse = false;
    try {
      const attemptResult = await traceCouncilAttempt(
        {
          seat,
          model,
          attempt: index + 1,
          primary: isPrimary,
          answerOnly: options.answerOnly === true,
        },
        async () => {
          const res = await fetch(`${OR_BASE}/chat/completions`, {
            method: 'POST',
            signal: ctrl.signal,
            headers: {
              'Authorization': `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'HTTP-Referer': 'https://financial.nuwrrrld.com',
              'X-Title': 'NuWrrrld Financial AI Council',
            },
            body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature,
              ...(options.answerOnly && OPTIONAL_REASONING_MODELS.has(model) ? { reasoning: { enabled: false } } : {}),
            }),
          });
          receivedResponse = true;
          if (!res.ok) {
            await res.body?.cancel().catch(() => {});
            return { status: res.status };
          }
          return { status: res.status, data: await res.json() };
        },
      );
      lastStatus = attemptResult.status;
      const data = attemptResult.data as any;
      if (lastStatus >= 200 && lastStatus < 300) {
        const choice = data.choices?.[0];
        const reasoningTokens = data.usage?.completion_tokens_details?.reasoning_tokens;
        attempts.push({ model, status: lastStatus,
          ...(typeof choice?.finish_reason === "string" ? { finishReason: choice.finish_reason.slice(0, 32) } : {}),
          ...(typeof reasoningTokens === "number" && Number.isFinite(reasoningTokens) ? { reasoningTokens } : {}),
        });
        const rawContent = choice?.message?.content;
        const answer = typeof rawContent === 'string' ? rawContent : '';
        if (answer.trim()) {
          return { answer: groundedAnswer(seat, answer, messages), model, seat, latencyMs: Date.now() - started };
        }
        // HTTP 200 with an empty completion is not success — it's a model
        // that burned its whole budget on hidden reasoning and left nothing
        // for content. Returning it here would look like a real answer to
        // every caller (2026-09-02 finding). Advance to the next model
        // instead, the same way fetchWithModelFallbackChecked already does
        // for the streaming path.
        anyEmptyModel = true;
        logAttempt("empty-completion");
        continue;
      }
      attempts.push({ model, status: lastStatus });
      logAttempt(`http-${lastStatus}`);
      if (!isRetryableStatus(lastStatus, isPrimary)) break;
      if (isPrimary && isRetiredModelStatus(lastStatus)) {
        // Loud, because nothing else surfaces it: the seat still answers via
        // the chain, so a rotted SEAT_MODELS entry is otherwise invisible
        // until someone audits the catalog by hand.
        console.warn(
          `[openrouter] seat=${seat} primary model ${model} returned ${lastStatus} — ` +
          `likely retired from the catalog. Falling through to FREE_MODEL_CHAIN. ` +
          `Update SEAT_MODELS (see scripts/refresh-free-models.mjs).`,
        );
      }
    } catch (err) {
      // Timeout (AbortError from our own ctrl) → try next model; other errors propagate.
      if (err instanceof Error && err.name !== 'AbortError') {
        logAttempt(receivedResponse ? "response-error" : "network-error");
        throw err;
      }
      attempts.push({ model, status: "timeout" });
      logAttempt("abort-timeout");
    } finally {
      clearTimeout(timer);
    }
  }
  // anyEmptyModel is not proof every provider was empty: a chain can mix
  // empty200, retired404, rate429 and timeouts. Never claim more than observed.
  // A 401 is fatal for the whole chain (a property of the key, not the model),
  // so it ends the walk after one attempt. Name it: an expired or revoked
  // OPENROUTER_API_KEY otherwise reads as a provider outage and nobody rotates
  // the key (reproduced 2026-12-11: "API key expired" -> generic 503).
  if (lastStatus === 401) {
    console.error(`[openrouter] seat=${seat} OPENROUTER_API_KEY was rejected (401); every model will fail until the key is replaced.`);
    throw new CouncilUnavailableError("council_provider_auth", seat, lastStatus, attempts);
  }
  throw new CouncilUnavailableError(anyEmptyModel ? "council_no_content" : "council_provider_unavailable", seat, lastStatus, attempts);
}

export async function runSeat(
  seat: CouncilSeat,
  messages: CouncilMessage[],
  apiKey: string,
  maxTokens = 1200,
  temperature = 0.4,
  modelOverride?: string,
  options: { answerOnly?: boolean } = {},
): Promise<CouncilResponse> {
  return traceCouncilRun(seat, () =>
    runSeatWithFallback(seat, messages, apiKey, maxTokens, temperature, modelOverride, options),
  );
}

/** System prompt for a seat — exported so the deliberation route can compose rounds. */
export function seatSystemPrompt(seat: CouncilSeat): string {
  return SEAT_SYSTEM[seat];
}

/** Backwards-compatible single-shot call used by the existing /api/council route. */
export async function callCouncilSeat(
  seat: CouncilSeat,
  userPrompt: string,
  apiKey: string,
  maxTokens = 1200,
  options: { answerOnly?: boolean } = {},
): Promise<CouncilResponse> {
  return runSeat(
    seat,
    [
      { role: 'system', content: SEAT_SYSTEM[seat] },
      { role: 'user', content: userPrompt },
    ],
    apiKey,
    maxTokens,
    0.4,
    undefined,
    options,
  );
}

/** Stable machine-readable cause for a failed free-model chain walk, so API
 *  routes can tell clients *why* an AI feature is down instead of returning a
 *  bare "AI unavailable" (the 2026-12-08 production outage surfaced as a raw
 *  "HTTP 503" in Nu AI and "try again shortly" everywhere else, with no hint
 *  the cause was provider-side). */
export type AiChainFailureReason =
  | "timed_out"
  | "models_returned_empty"
  | "provider_rate_limited"
  | "provider_quota_exceeded"
  | "provider_rejected_key"
  | "models_unavailable"
  | "provider_error"
  | "not_configured"
  | "unknown";

/** Maps a chain error (from fetchWithModelFallback* or a caller-side
 *  AbortError) to a stable reason plus the last upstream status, when one was
 *  observed. Pure classification: never throws, safe in any catch block. */
export function classifyChainFailure(err: unknown): { reason: AiChainFailureReason; lastStatus: number | null } {
  const msg = err instanceof Error ? err.message : "";
  const statusMatch = msg.match(/OpenRouter (\d+)/);
  const lastStatus = statusMatch ? Number(statusMatch[1]) : null;
  const reason: AiChainFailureReason =
    (err instanceof Error && err.name === "AbortError") ? "timed_out"
    : msg.includes("OPENROUTER_API_KEY not set") ? "not_configured"
    : msg.includes("empty completions") ? "models_returned_empty"
    : lastStatus === 429 ? "provider_rate_limited"
    : lastStatus === 402 ? "provider_quota_exceeded"
    : lastStatus === 401 || lastStatus === 403 ? "provider_rejected_key"
    : lastStatus === 400 || lastStatus === 404 ? "models_unavailable"
    : lastStatus !== null && lastStatus >= 500 ? "provider_error"
    : "unknown";
  return { reason, lastStatus };
}

/** Standard 503 body for "the model chain failed" catch blocks: the error
 *  code stays "AI unavailable" for existing clients, and `reason`/`lastStatus`
 *  let newer clients say why. */
export function aiUnavailableBody(err: unknown): { error: string; reason: AiChainFailureReason; lastStatus?: number } {
  const { reason, lastStatus } = classifyChainFailure(err);
  return { error: "AI unavailable", reason, ...(lastStatus !== null ? { lastStatus } : {}) };
}
