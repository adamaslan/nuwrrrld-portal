---
date: 2026-10-12
type: entity
tags: [council, llm, deliberation, openrouter]
sources: [../../app/api/council/deliberate/route.ts, ../../app/api/council/route.ts, ../../app/api/council/sample/route.ts, ../../app/dashboard/holdfold/council-sample.ts, ../../app/api/council/public/route.ts, ../../app/page.tsx, ../../lib/openrouter.ts, ../../lib/langsmith-council-trace.ts, ../../fixtures/langsmith/council-fallback-contract-v1.json, ../../scripts/council-langsmith-eval.mjs, ../../lib/council-verdict.ts, ../../lib/council-critique.ts, ../../lib/council-validate.ts, PR#37, PR#97, PR#110, PR#285, PR#400, PR#401]
---

# Entity: AI Council (`app/api/council/*` + `lib/openrouter.ts`)

The portal's six-seat AI deliberation system. Four entry points share the same seat definitions and model-fallback machinery:

- **`POST /api/council`** — single-seat quick-ask (T1 or T2 only), used by the Hold/Fold ticker detail panel. Returns one structured verdict.
- **`POST /api/council/deliberate`** — the full six-seat debate: parallel round-1 answers → diff-shaped round-2 critique → CHAIR synthesis → separate verdict-only vote.
- **`GET /api/council/sample`** — unauthenticated, stored MOO T1/T2 signal
  overview for the landing page's `#council` section. Since PR #281, it reads
  persisted data or fresh stored cards and never calls a model on a public GET.
  PR #285 proposes generating the persisted row during nightly precompute.
- **`POST /api/council/public`** — unauthenticated, ticker-only, single RISK-seat demo with a 1/day IP quota; the prompt is built entirely server-side (never from free-text input) to close the prompt-injection door a public endpoint would otherwise open.

## What it is

Six seats, each a distinct system prompt in `SEAT_SYSTEM` (`lib/openrouter.ts`):

| Seat | Role | Grounding slice ([[entity-grounding-tier-ladder]]) |
|---|---|---|
| T1 | short-term trader (1–60d) | horizon `t1`, `traderFilter: 'T1'` |
| T2 | long-term investor (2mo–5y) | horizon `t2`, `traderFilter: 'T2'` |
| RISK | devil's advocate | counter-slice: pack rows whose `direction` opposes the live signal |
| MACRO | rates / dollar / rotation | Tier 1/2 FTS only (macro isn't in the taxonomy) |
| QUANT | numbers-only interpreter | no pack rules — numbers only |
| CHAIR | synthesizer + verdict | reads the whole transcript |

`runSeat(seat, messages, apiKey, maxTokens, temperature, modelOverride?)` runs one seat against `SEAT_MODELS[seat]`, falling back through `FREE_MODEL_CHAIN` on 402/429/5xx with a 20s per-model timeout. All models are free-tier to keep a full deliberation (~11 calls) at $0.

## The deliberate flow (five stages)

1. **Ground** — each seat gets its *own* sliced brief via `buildGroundedBrief(question, ticker, seat)` ([[entity-grounding-tier-ladder]]).
2. **Round 1** — `DEBATE_SEATS` answer in parallel, per-seat isolated with `Promise.allSettled`. T1/T2 answers pass through the [[concept-verdict-repair-loop]] before being accepted.
3. **Round 2** — diff-shaped critique ([[concept-small-model-prompting]] §8): `computeDisagreements()` finds who actually disagrees with the majority *in code*; only those seats get a `DECIDER / IF_RIGHT / CHANGE_MY_MIND` arbitration prompt. Agreeing seats skip round 2 entirely.
4. **Synthesis** — CHAIR does one prose-only call (best free model), then the verdict is a **separate** call ([[decision-split-chair-synthesis-and-verdict]]) run 3× on `SMALLEST_MODEL`, majority-voting `direction` and taking the *minimum* confidence.
5. **Persist** — session, messages, verdict → Neon (`lib/council-db.ts`), non-fatal if unavailable.

## Optional LangSmith attempt traces

`lib/openrouter.ts` wraps each `runSeat` model request with
`lib/langsmith-council-trace.ts`. Tracing is disabled unless an explicit
`NWF_LANGSMITH_TRACING=true`, `LANGSMITH_API_KEY`, and `LANGSMITH_API_URL` are
all configured. The endpoint is explicit so a hosted service is not selected
implicitly. Traces keep seat/model/attempt metadata and bounded response
diagnostics; prompts, completions, tickers, caller IDs, and provider error text
are filtered. Existing Council records remain authoritative.

This wiring has not been exercised against a LangSmith endpoint. The owner must
choose the hosting/retention policy and review the sanitized payload before
enabling it on real traffic. See [[decision-langsmith-council-tracing]] and
[[concept-ai-run-privacy]].

`fixtures/langsmith/council-fallback-contract-v1.json` adds synthetic fallback
sequences for a local deterministic evaluator and an explicitly invoked
LangSmith dataset/experiment command. The fixture uses no Nov 10 prompt,
completion, or production trace; it checks status and visible-content counts
only.

## The landing sample (PR #97)

> **Current path, proposed by PR #285:** the nightly precompute job saves a
> 26-hour `council_sample` artifact from two final, high-quality MOO cards.
> The public route validates its age and content, then falls back to those
> cards if the artifact is missing. Both narratives identify themselves as
> stored signal overviews, not AI deliberation. This changes the older live
> model behavior described below; deployment and a scheduled write remain to
> be verified after merge.

`app/page.tsx` caps its sample fetch at 5 seconds with an
`AbortController`, keeps the timer active through JSON parsing, and clears it
in `finally`. Timeout or failure yields `null`, omitting the optional stored
sample while the landing page continues. The public sample route now reads the
persisted artifact or stored cards; the interactive council has its own model
budget.
See [[concept-graceful-degradation]].

**Historical path before PR #281:** `/api/council/sample` first ran T1/T2 against a bare `Analyze SPY...` prompt built from a single `GET {gcp3}/signals/SPY` fetch. It later used a **$10,000 MOO investment simulation** framing (`buildSimulationPrompt`) grounded in live GCP3 output. The route was unauthenticated, so its 6-hour fetch revalidation slowed repeat loads but did not cap first-hit or post-expiry model spend. PR #281 removed the public model calls; the stored-card path above supersedes this behavior.

The real yfinance scan + 10y investment/backtest simulation this was built from — and a much deeper full six-seat run (all `DEBATE_SEATS` + CHAIR + verdict) against the same MOO data — live in `docs/moo-council-simulation-todo.md` and `docs/moo-council-run/`. That deeper run is what surfaced [[entity-openrouter-client]] failures #8 and #9 (dead `SEAT_MODELS.QUANT`, and `runSeat` accepting an empty 200 as success) — this landing-sample change and those `lib/openrouter.ts` fixes shipped together in the same PR because the fixes were found *while* building this feature, not as separate unrelated work.

Two things observed live during this work remain open, not yet fixed (see [[entity-openrouter-client]] failure #9's "Not fixed" note): when GCP3 has no live MOO data, T1 fabricates plausible-looking figures instead of admitting it has none, and a reasoning-model seat can spend its entire token budget narrating whether it's "allowed" to answer without DATA rather than producing the four required fields.

**Re-verified 2026-09-04 (PR #110), after PRs #101/#105/#108**: the implementation is untouched and intact — none of those three PRs touch this route or `app/page.tsx`'s council section. Both external dependencies are still down: the portal's own `OPENROUTER_API_KEY` is still expired (401) and GCP3's `/signals/MOO` is still 503. New finding from that pass: **MOO isn't registered in `ticker_universe` at all** (zero rows), and `scripts/seed-etf-cards.mjs`'s GCP3-sourced 54-ETF seeding path is fixed to sector/industry ETFs — it structurally cannot ever card a commodity fund like MOO, independent of GCP3's uptime. The unblocked path is `hydrate-local.mjs`'s Alpaca-based `--symbols=` flag, which cards arbitrary tickers. See `../moo-todo.md` for the current tracker.

## Where used

- `app/dashboard/holdfold/HoldFoldClient.tsx` — calls `/api/council` per seat (T1/T2), renders the four-field verdict as a `<dl>`
- `app/dashboard/signals/SignalsClient.tsx` — calls `/api/council`, renders only the raw answer prose
- `app/page.tsx` — calls `/api/council/sample` server-side for the public `#council` landing section (see "The landing sample" above)
- `/api` routes gate `council`/`deliberate` on the `nu_ai` entitlement + a daily quota (`checkAndBumpQuota`); `sample` is an unauthenticated stored read, while `public` has its own quota/caching
- `lib/eval-judge.ts` grades followed-ticker reasoning against a frozen brief. Its prompt is constructed from the four accepted verdict fields and the exact brief text; `__tests__/nwf-next1000-receipt.test.ts` pins Unicode/exact brief preservation and excludes outcome-only extra fields. This is offline prompt-contract evidence, not a real model run or calibration result.

## The verdict format

`StructuredVerdict` (`lib/council-verdict.ts`) is four fields as of PR #37: `OUTLOOK` / `BECAUSE` / `INVALIDATION` / `EXECUTION` — down from six. See [[decision-four-field-verdict-scaffold]]. `parseStructuredVerdict()` strips chain-of-thought, requires all four fields, and rejects any `OUTLOOK` outside the `bullish|bearish|neutral` enum (previously it silently defaulted to neutral).

## Known failures

1. **Seat returns empty/unparsable after retry.** In `/api/council` a failed parse after one strict-format retry returns `council_response_invalid` (502) rather than rendering raw text — this is the fix for the 2026-07-15 chain-of-thought leak. In `deliberate`, an empty seat lands in `degradedSeats` and the CHAIR is told which seats were unavailable.
2. **All models in `FREE_MODEL_CHAIN` fail.** `runSeat` throws after exhausting the chain; `deliberate` isolates this per-seat, but if CHAIR synthesis itself fails the whole route returns 503 `Council synthesis unavailable`.
3. **A caller stops reading the route's response shape.** Distinct from 1: the
   council succeeds and the verdict is persisted, but the client renders an
   error because it reads a key the route no longer returns. Broke signal-card
   "Go Deeper" for ~6 weeks — see
   [[incident-2026-08-31-signals-go-deeper-contract-drift]].
5. **The council's most-seen surface is a hardcoded mockup nobody validates.**
   `components/landing/CouncilScrollDebate.tsx` is the six-seat debate most
   visitors actually read — a static, hand-written XLE argument on the
   signed-out landing, unconnected to `/api/council/*`. Because nothing
   executes it, its content rots silently: it was labeled "Example — NVDA"
   from its introduction in PR #43 until PR #113, while all six lines, the
   component's own docstring, and the signal matrix directly above it said
   XLE. Its presentation rotted the same way — see
   [[concept-composited-contrast]] for the three contrast defects PR #113
   fixed here, including seat labels rendering at 2.00:1 and a
   `prefers-reduced-motion` fallback that never applied. The live sample
   above (`/api/council/sample`) is grounded and tested; this one is prose in
   a `.tsx` file, and should be read as marketing copy with the review
   discipline that implies.

4. **Grounding silently degrades.** If every grounding source misses, the brief falls back to "reason from general knowledge and say so" with no hard failure — see [[entity-grounding-tier-ladder#known-failures]].

## Open questions

- ❓ The `SEAT_MODELS` primary assignments predate the §10 residual-difficulty analysis; only the CHAIR verdict call currently uses `SMALLEST_MODEL`. Should T1/T2/MACRO be reassigned once Layer-B flag-rate telemetry exists?
- ❓ RISK's counter-slice uses the *live signal* direction as the majority proxy at brief-build time (there's no real majority yet). Does that match the actual round-1 majority often enough to be useful?
- ❓ No live-model golden tests run in CI — the deterministic Vitest suite covers parsing/critique/validation logic but not whether a real 7B produces parseable output. Deferred in PR #37.
- ❓ Should the landing's hardcoded debate mockup (failure 5) be generated from a cached real `deliberate` run instead of hand-written prose, so it cannot drift from the product it advertises?
- ❓ Nothing asserts that each caller of `/api/council` still reads the shape the route returns. This is cheap to cover deterministically and would have caught [[incident-2026-08-31-signals-go-deeper-contract-drift]] on day one.

## Verdict persistence notes (2026-12-30, PR #537)

`saveVerdict` is still non-fatal, but it now logs insert failures instead of swallowing them, so an empty public verdict page can be traced to a failed write. It also stores NULL for an invalidation level that is implausibly far from the live price (see [[concept-verdict-repair-loop]]).


## See also

- [[entity-grounding-tier-ladder]] — where each seat's brief comes from
- [[concept-small-model-prompting]] — the prompting techniques every seat now follows
- [[concept-verdict-repair-loop]] — the numeric/trade-logic validators
- [[decision-four-field-verdict-scaffold]] — why 4 fields, not 6
- [[concept-composited-contrast]] — why the landing debate's seat labels were invisible
- [[decision-split-chair-synthesis-and-verdict]] — why the verdict is a separate call
- [[decision-langsmith-council-tracing]] — why external traces are opt-in and content-free
- [[concept-ai-run-privacy]] — operational metadata boundary for model-call traces
- `gcp3-mobile/docs/wiki-mobile/entity-council-composer.md` — the mobile council this was ported from
- `../moo-council-simulation-todo.md` — the MOO ETF simulation build-out this PR shipped step 1 of
- [[entity-openrouter-client]] failures #8, #9 — the two production defects this PR's simulation run found and fixed

- [[decision-verdict-pages-indexable-when-recorded]] — recorded verdicts are now discoverable through the sitemap and indexable per page
