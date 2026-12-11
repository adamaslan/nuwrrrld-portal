---
date: 2026-09-11
type: entity
tags: [openrouter, llm, models, seats, fallback, free-tier]
sources: [../../lib/openrouter.ts, ../../scripts/refresh-free-models.mjs, ../../__tests__/openrouter-fallback.test.ts, ../../__tests__/live/openrouter-resilience.live.test.ts, PR#29, PR#30, PR#37, PR#97, PR#302]
---

# Entity: OpenRouter Client (`lib/openrouter.ts`)

The single module that talks to OpenRouter. Owns the seat definitions, the seat→model map, the free-tier fallback chain, and `runSeat()` — the primitive every council call goes through.

## What it is

- **`CouncilSeat`** — `'T1' | 'T2' | 'RISK' | 'MACRO' | 'QUANT' | 'CHAIR'`.
- **`DEBATE_SEATS`** — the five that answer in round 1 (`T1, T2, RISK, MACRO, QUANT`); CHAIR only synthesizes.
- **`SEAT_SYSTEM`** — one system prompt per seat, all written to the [[concept-small-model-prompting]] contract.
- **`SEAT_MODELS`** — each seat's primary model. Every seat is `:free` as of PR #115 — see "Model assignment" below.
- **`FREE_MODEL_CHAIN`** — the ordered fallback list every seat drops through on failure.
- **`SMALLEST_MODEL`** — `= SEAT_MODELS.QUANT`, reused for the 3× CHAIR verdict vote.
- **`CHAIR_VERDICT_SYSTEM`** — the tiny JSON-only prompt for the separate verdict call ([[decision-split-chair-synthesis-and-verdict]]).

## Model assignment

`SEAT_MODELS` spends the best free model on the one irreducibly hard job and the smallest on tasks reduced to pure classification ([[concept-small-model-prompting]] §10):

Current as of **2026-09-11**, which repointed T1, T2 and MACRO after
[[incident-2026-09-11-nulogdash-blind-sweep]] found that three of six seats could
not actually be called — the first refresh to live-probe every seat rather than
look it up in the catalog:

| Seat | Primary model | Size | Vendor | Rationale |
|---|---|---|---|---|
| T1 | `nvidia/nemotron-3.5-lightning:free` | lightning | nvidia | tactical 1-60 day read → small, fast model. Was `qwen/qwen3.8-27b:free`, withdrawn 2026-10-08 (404 "unavailable for free", paid slug only); before that `thinkingmachines/inkling-small:free`, which **403s** for this account: OpenRouter gates both `inkling*` ids to "agentic harnesses" (see failure #10) |
| T2 | `poolside/laguna-s-2.1:free` | s | poolside | secular thesis reasoning. Was `google/gemma-4-31b-it:free`, which **429s on every call including the retry** (failure #11) |
| RISK | `poolside/laguna-xs-2.1:free` | xs | poolside | adversarial framing. Was `inclusionai/ling-3.0-flash-fin:free`, which now 404s (PR #211); before that dead `z-ai/glm-5.2:free` (PR #115) |
| MACRO | `dots-studio/dots-3-note-preview:free` | preview | dots-studio | rotation/rates narrative; 512k context suits macro grounding. Was `google/gemma-4-26b-a4b-it:free` — same 429 as T2 (failure #11) |
| QUANT | `liquid/lfm-2.5-2.6b:free` | 2.6B | liquid | numbers-only → smallest model (updated PR #97, was `nvidia/nemotron-nano-9b-v2:free`) |
| CHAIR | `nvidia/nemotron-3-ultra-550b-a55b:free` | 550B | nvidia | synthesis (hardest job) |

**Six seats, four distinct vendors** (nvidia x2 / poolside x2 / dots-studio / liquid) as of 2026-10-08. T1 and CHAIR share nvidia, and T2 and RISK share poolside (after PR #211 retired two 404ing ids), so one nvidia or poolside outage now degrades two seats.

The **Vendor** column is load-bearing, not decoration. `FREE_MODEL_CHAIN` is nvidia-heavy (failure #6), so if the seats were too, one account-tier outage would remove every primary *and* its entire fallback simultaneously. Distinct vendors across every seat mean such an outage degrades some seats to the chain rather than all of them at once.

**Every seat primary is now `:free`.** T1 was the last paid holdout; the `$0` claim on this page and [[decision-free-tier-model-chain]] is accurate again as of PR #115.

The CHAIR *verdict* call (not synthesis) uses `SMALLEST_MODEL`, because a verdict reduced to a single JSON line is classification, not reasoning.

## `runSeat` — the fallback primitive

`runSeat(seat, messages, apiKey, maxTokens, temperature, modelOverride?)` builds `[primaryModel, ...FREE_MODEL_CHAIN]` (deduped) and tries each in order, falling through on **402 / 429 / 5xx**, and on the primary also **404 / 400 / 403**,
with a **20 s per-model timeout** (`MODEL_ATTEMPT_TIMEOUT_MS`).

`403` was added 2026-09-11: an id gated to "agentic harnesses" is unavailable *to
this account*, which on a primary is the same situation as retirement — but it
matched neither the transient branch nor the retired branch, so a 403 primary
**threw instead of degrading** and took `GET /api/council/sample` down as a hard
503. The predicate is now `isUnavailableToUsStatus` (404 / 400 / 403 on the
primary only).

Callers that wrap the walk in their own `AbortController` must size it from the
exported **`MODEL_CHAIN_WALK_BUDGET_MS`** — `(FREE_MODEL_CHAIN.length + 1) ×
MODEL_ATTEMPT_TIMEOUT_MS` — not a hand-picked number. `portfolio/health-ai` and
`brief` both used a literal `25_000`, shorter than one full walk, so any request
that fell through was aborted with healthy models untried and returned
`503 "AI unavailable"`. Deriving it means lengthening the chain cannot silently
invalidate every caller again. As of PR #115 **all six seat primaries are `:free`** — a full ~11-call deliberation is back to **$0** (the WS2.6 intent). `maxTokens` defaults to **1200** (failure #9); callers should not pass less — `followed-tickers` (`500`) and `followed-tickers-judge` (`400`) did, and PR #115 dropped both overrides so they take the default.

**`seatPrimaryModel(seat)`** (exported, PR #115) returns `SEAT_MODELS[seat]` — used by [[entity-model-usage-log]] to tell a `runSeat` call that the primary served from one the chain had to rescue.

## Where used

- [[entity-ai-council]] — both `/api/council` and `/api/council/deliberate` route every model call through `callCouncilSeat` / `runSeat`
- [[entity-grounding-compiler]] — the compile script uses the same free-tier philosophy (`COMPILE_MODEL` defaults to a `:free` model) but its own fetch, not this client

## Committed-chain monitoring (PR #302)

The Monday GitHub Actions refresh remains the sole chain writer; it notifies on
successful unchanged runs and names the changes and PR when it rewrites the
chain. `scripts/free-model-health-check.mjs`, scheduled in Modal for Wednesday
09:00 UTC, reads the committed chain without modifying this client. Defaults cap
completion requests at six including retries, each at 15 seconds, within a
180-second run that reserves 10 seconds for alerts. Probes allow 1200 output
tokens, matching the reasoning allowance needed to reach visible output, and
reject empty or reasoning-only replies as temporary failures.

Regression signatures advance only after notification delivery. Incomplete
checks retain unverified committed ids, discard removed ids, and preserve the
key finding until a probe establishes key usability. Topics, a separately
provisioned `contents:read` Modal token, and deployment remain owner actions;
live deployment, delivery, and model probes were not validated in this review.
See [[decision-free-tier-model-chain]] and [[concept-free-tier-resilience]].

## Known failures

1. **Whole chain exhausted.** If every model in `[primary, ...FREE_MODEL_CHAIN]` fails, `runSeat` throws. `deliberate` isolates this per-seat via `Promise.allSettled`; a failed CHAIR synthesis, however, returns a route-level 503.
2. **Free models rotate / disappear.** OpenRouter's free roster churns. `scripts/refresh-free-models.mjs` (cron, Mondays 06:17 UTC) refreshes `FREE_MODEL_CHAIN`; the grounding compile runs at 06:23, after it, deliberately. PR #44 (2026-07-27) swapped `google/gemma-4-31b-it:free` for `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` — routine churn, not an incident.
3. **Account-wide daily quota, not per-model.** OpenRouter's free tier caps the whole API key at **50 requests/day** (not per-model) unless ≥10 credits are added, which raises it to 1000/day. When exhausted, *every* model in `[primary, ...FREE_MODEL_CHAIN]` 429s simultaneously — `refresh-free-models.mjs`'s live probe (and any caller) sees "0 working models" and can't tell that apart from an actual dead roster. Observed 2026-07-30: the refresh script's own probe run burned into this ceiling. `X-RateLimit-Reset` on the 429 response headers gives the exact reset timestamp (UTC midnight, key-specific). See [[decision-free-tier-model-chain]] "Validated by" — this is the concurrency risk that section flagged as unvalidated.
4. **Chain-of-thought leak.** Reasoning-style free models emit `<think>` blocks. This client doesn't strip them — [[entity-ai-council]]'s `stripReasoning` does, downstream.
5. ~~**`SEAT_MODELS` has rotted — 5 of 6 primaries no longer exist**~~ — **fully resolved 2026-08-19 (PR #75).** History retained because the *why it stayed invisible* generalizes. (Confirmed 2026-08-18; fallback fixed that day, ids replaced the next.) Checked against the live 412-model catalog: only T1's `cohere/command-r7b-12-2024` is still present. T2/MACRO/CHAIR's `qwen/qwen3-next-80b-a3b-instruct:free`, RISK's `meta-llama/llama-3.3-70b-instruct:free`, and QUANT's `mistralai/mistral-7b-instruct:free` are all gone. The consequence is worse than a slow seat: a retired id returns **404**, which is *not* in `runSeat`'s retry set (`402/429/5xx`), so it `break`s the loop — **a dead primary means the seat never reaches its fallback chain at all**. `refresh-free-models.mjs` has been faithfully maintaining `FREE_MODEL_CHAIN` while the other model list in the same file rotted untouched, because the script only knows about the chain. Two fixes were identified; **the first is now done** (2026-08-18): `runSeat` gained `isRetryableStatus(status, isPrimary)`, which makes 404/400 retryable *only in the primary position* — a retired seat model now falls through to the chain (with a loud `console.warn` naming `SEAT_MODELS`, since the seat still answers and the rot is otherwise invisible), while the same status inside the chain stays fatal, because those ids are refreshed weekly against the live catalog so a 404 there means a malformed request that will fail identically on every remaining model. Live-verified: QUANT's retired `mistralai/mistral-7b-instruct:free` now warns and advances instead of disabling the seat. **Resolved 2026-08-19 (PR #75)** — both halves. The five stale ids are replaced with live models chosen against the §10 size intent (550B on CHAIR synthesis, 9B on QUANT and therefore `SMALLEST_MODEL`) *and* deliberate vendor spread (cohere / google / z-ai / nvidia), so a single account-tier outage degrades some seats rather than all six. And `refresh-free-models.mjs` now audits `SEAT_MODELS` against the live catalog on every weekly run, exiting 1 when a seat is dead — it reports rather than rewrites, because a seat assignment encodes size and vendor intent a script cannot infer, and substituting "some model that exists" would satisfy the check while quietly discarding both. The audit queries the **full** catalog, not `fetchFreeModels()`'s `:free`-only list, so a paid seat isn't reported as dead. **Recurred and hardened again in PR #115 (2026-09-07):** RISK's `z-ai/glm-5.2:free` was gone — z-ai **retired its entire `:free` tier**, not just one id — so every RISK call 404'd into the chain, exactly as in #5/#8. Three fixes: (a) RISK repointed at `inclusionai/ling-3.0-flash-fin:free`; (b) the audit now classifies each seat **`ok` (exists, $0) / `PAID` (exists, billed) / `DEAD` (gone)** and prints the paid seats by name — a paid primary passed the old existence check silently, which is how T1's paid `cohere/command-r7b-12-2024` survived #5's audit unnoticed until PR #115 repointed it at `thinkingmachines/inkling-small:free`; (c) the exit-code split below finally makes the audit's exit non-blocking in CI. The script now exits **3** (not 1) when the chain refreshed fine but a seat is dead, and `.github/workflows/refresh-free-models.yml` wraps the call in `set +e` and maps exit 3 → `::warning::` + `exit 0` so the `create-pull-request` step still runs — a dead RISK seat had been failing the step before the PR step, so *no* weekly chain refresh could land at all. Hard failures (catalog unreachable, unparseable `SEAT_MODELS`, `MIN_WORKING` not met) still exit 1 and fail the job.
6. ~~**`FREE_MODEL_CHAIN` is single-vendor — nominal depth 4, real depth 1**~~ — **the vendor-diversity constraint shipped in PR #115 (2026-09-07).** History retained. All four entries were `nvidia/*:free`, so the chain had no independence against any failure landing at the vendor or account-tier level — the failure that actually happens (failure #3). Observed 2026-08-18: on daily-quota exhaustion all four returned 429 within ~100 ms of each other and the fallback loop absorbed nothing. Not bad luck: `refresh-free-models.mjs` ranked purely on "$0 and probes healthy" with no vendor constraint, reproducing whatever monoculture dominated the free tier that week. **Fixed:** `selectWorking()` now caps the chain at `MAX_PER_VENDOR = 2` ids per `vendor/` prefix, applied on both the probed and `--no-probe` paths — a shorter multi-vendor chain survives an account-tier outage where a longer single-vendor one does not, so the cap is hard (the chain can be < `CHAIN_SIZE`; `MIN_WORKING = 1` still guards empty). Same PR added a **single 429 retry** (2 s) in `probe()` before dropping a candidate, because the probe treated a transient account-level rate limit identically to "not free / not reachable" — that is how both Google models were excluded from the whole week's chain on 2026-09-07. `SEAT_MODELS` remains *deliberately* spread across five vendors (failure #5), so a vendor-wide outage degrades some seats rather than all six.

7. **A non-ASCII `X-Title` silently disabled the whole fallback chain (found and fixed 2026-08-19, PR #72).** One caller passed `"NuWrrrld Precompute — Portfolio Health"`. HTTP header values are ByteStrings, so the em-dash (U+2014) made `fetch()` throw a **TypeError before the request was ever sent** — not a network error, a construction error. Inside `fetchWithModelFallbackChecked`'s loop that lands in the `catch` that treats a throw as an unreachable model and `continue`s, so *every* model in the chain "failed" without ever recording a status, and the chain ended by reporting its **initial** `lastStatus = 503`.

   Two consequences, both worse than the missing request: the real upstream state (OpenRouter was answering **429** — daily quota exhausted, failure #3) was completely invisible, and `precompute-ai`'s `isQuotaExhausted()` matches on `/OpenRouter 429/`, so the early-stop never fired and the run kept spending subjects against an allowance that was already gone. A quota guard defeated by a typographic character in a log label.

   Fixed at both levels: the offending title is ASCII, and `toHeaderSafe()` now sanitizes every `X-Title` (em/en dashes → `-`, other non-Latin-1 → `?`) so no future caller can reintroduce it. Only this one caller was affected — `/api/brief`, `/api/portfolio/health-ai` and `/api/nuai` all pass ASCII titles. Verified end-to-end: the same request now reports `OpenRouter 429`, `quotaExhausted: true`, and stops after 1 subject instead of attempting 3.

   Worth generalizing: this is the third failure on this page whose *symptom* pointed at the wrong layer (cf. #5's 404-vs-fallback and #3's "0 working models"). The chain's habit of collapsing distinct causes into one terminal status is the recurring hazard, not any single bug.

8. **`SEAT_MODELS` rotted again — QUANT dead (found and fixed 2026-09-02, PR #97).** `nvidia/nemotron-nano-9b-v2:free` (QUANT's primary, and therefore `SMALLEST_MODEL`) started 404ing. This is the *same class* of failure as #5, recurring less than a month after #5's fix and its "add a CI check that pings SEAT_MODELS weekly" open item — `scripts/refresh-free-models.mjs` already has the audit (`--dry-run` prints `DEAD`/`ok` per seat) but nothing runs it on a schedule or fails a build on it, so the fix from #5 caught this occurrence only because a human ran the audit by hand while chasing an unrelated task (a MOO ETF simulation, [[../moo-council-simulation-todo.md|docs/moo-council-simulation-todo.md]]). Fixed by repointing QUANT at `liquid/lfm-2.5-2.6b:free`, the smallest live $0 model in the catalog at the time — matching QUANT's "reduced to classification" role. **The CI-check open item from #5 is still open.**

9. **`runSeat` treated an HTTP 200 with an empty completion as success (found and fixed 2026-09-02, PR #97).** `fetchWithModelFallbackChecked` (the streaming path used by `/api/brief`, `/api/portfolio/health-ai`, `/api/nuai`) already treats a 200-with-zero-content-tokens as a failure and advances the chain — but `runSeat`, the non-streaming primitive every council seat call goes through, did not. A reasoning model in `FREE_MODEL_CHAIN` that spends its entire `max_tokens` budget on hidden chain-of-thought returns HTTP 200 with `choices[0].message.content === ""`; `runSeat` returned that empty string as a normal successful answer. Every caller that only checks "did I get an answer" (not "is it non-empty") then persisted, transcripted, and rendered a blank seat as if it had genuinely deliberated and had nothing to add — indistinguishable from a seat that legitimately abstained.

   Compounded by the default `max_tokens` (500) being too low for the current all-reasoning `FREE_MODEL_CHAIN` composition: at 500, three of five debate seats returned empty in a live test run, and the CHAIR verdict call (100 tokens, formerly on the now-dead QUANT-adjacent id) never got far enough to emit valid JSON in any of 3 samples — `reconcileVerdicts` silently returned `{direction: null, …}`.

   Fixed: `runSeat` now treats an empty/whitespace `answer` on a 200 the same as a retryable failure and advances the chain (mirroring `fetchWithModelFallbackChecked`'s `anyEmptyModel` logic), throwing `"OpenRouter: council {seat} — every model returned an empty completion"` only if *every* model in the chain comes back empty. Default `max_tokens` raised 500→1200 in `runSeat`/`callCouncilSeat`, and the deliberate route's explicit per-call overrides raised proportionally (repair 500→1200, round-2 critique 200→500, CHAIR synthesis 400→1000, verdict 100→300) — free, since these are $0 models. Live-verified after the fix: `__tests__/live/council-verdict.live.test.ts` passed cleanly (0 failures) against the real catalog.

   **Not fixed**: a model that emits visible reasoning *as* `content` (not into a separate `reasoning` field) still burns its budget without producing the four required fields — the empty-answer fix stops the *silent* failure but not this one. Observed live (dev-server end-to-end test, no real MOO signal data available that run): a reasoning-model T2 spent all 1200 tokens narrating whether it was "allowed" to answer without DATA, never emitting `OUTLOOK:`/etc. A stricter system-prompt rewrite or a model-aware reasoning-strip is needed; deferred because a crude strip risks breaking the prose-only seats (RISK/MACRO/CHAIR) that are supposed to write free text.

   Also observed live in the same test: when there is genuinely no DATA (GCP3's `/signals/MOO` was 503 at the time), T1 fabricated a quote and invented price levels rather than admitting no data — the `_GROUND` "never invent evidence" instruction has no fallback behavior defined for the *zero-DATA* case, only for the has-DATA case. Open item, not yet fixed.

10. **A seat primary that 403s disabled its seat instead of degrading it
    (fixed 2026-09-11).** `thinkingmachines/inkling-small:free` is `$0`, listed in
    the catalog, and refuses every call from a non-"agentic harness" with a 403.
    T1 therefore threw, and `GET /api/council/sample` (T1 + T2) returned a flat
    503 while every chain model was healthy. Both the seat and the fall-through
    predicate were fixed; either alone would have left the other latent.
11. **Two seats answered entirely from the chain for an unknown period (fixed
    2026-09-11).** T2 and MACRO both sat on `google/gemma-4-*:free`, which return
    `429 "Provider returned error"` on every probe including the retry. This is
    failure #6's invisible degradation recurring for the third time, and it
    recurred because the weekly audit checks **existence and price, never
    reachability** — the exact blind spot that also hid the paid T1 in failure #5.
    The audit now live-probes each seat and counts an unreachable one as degraded.
12. **The fallback chain could select a non-chat model (fixed 2026-09-11).** The
    2026-09-11 refresh picked `cohere/north-mini-code:free` — a code model — into
    the chain, because it is `$0` and answers a one-token ping. A seat falling
    through to it would get a code completion where a trader's outlook belongs, and
    `runSeat` only checks that an answer is *non-empty*, not that it is on-topic.
    The catalog also carries a safety classifier that replies "User Safety: safe"
    and audio-preview ids, both equally ping-clean.
    `SPECIALIST_MODEL_PATTERNS` now excludes code / classifier / media ids from
    chain candidacy.

13. **`/api/brief` and `/api/nuai` used the unchecked fallback, and the chain held dead ids (found and fixed 2026-10-02, PR #211).** Both routes called `fetchWithModelFallback`, which treats any HTTP 200 as success. A chain model that opens a stream and never emits a content token therefore ended the loop and surfaced as "Brief returned empty", even though `fetchWithModelFallbackChecked` (which buffers until a real content token arrives) existed for exactly this. Both now use the checked variant. The brief's market-overview upstream timeout moved 8s to 15s to cover a ~13s cold start. In the same pass `FREE_MODEL_CHAIN`'s last entry (a finance-tuned id that now 404s) was replaced with `qwen/qwen3.8-27b:free`, and the T1 and RISK seats were repointed off ids that 404. Only the qwen replacement was verified end to end; RISK's replacement (`poolside/laguna-xs-2.1:free`) is intermittent: a re-probe on 2026-10-03 returned 200 then 429, while T2's `laguna-s-2.1` returned 200 twice. A 429 on a seat primary falls through to the chain, so RISK degrades to a different vendor rather than failing. This is failure #6's recurrence again: the seat list rots between audits, and an unchecked 200 hides it.

## Open questions

- ❓ `SEAT_MODELS` primary assignments predate the §10 residual-difficulty analysis. Should T1/T2/MACRO be re-tuned once Layer-B flag-rate telemetry exists? (mirrors an open question on [[entity-ai-council]])
- ❓ The 20 s per-model timeout × 4 models = up to 80 s worst-case per seat. Is that within the route's own timeout budget under a full chain-failure cascade?
- ✅ Resolved 2026-08-18: a 404 on a *primary* seat model now falls through to the chain; within the chain it stays fatal. The status alone cannot distinguish "retired id" from "malformed request" — position can, and that is what `isRetryableStatus(status, isPrimary)` encodes.
- ❓ Should `SEAT_MODELS` be a hand-written constant at all, or generated data the weekly job owns (measured latency/success per model)? Failure #5 is what happens when a human-edited literal has no scheduled maintainer — failures #8 and the PR #115 recurrence are the same thing happening again, ~1 month apart each time.
- 🟡 (PR #97, partly addressed PR #115) `scripts/refresh-free-models.mjs` already detects a dead/paid `SEAT_MODELS` entry — the **weekly `refresh-free-models.yml` cron already runs it** (not just on-demand), and PR #115 made its exit non-blocking so the seat report can't kill the chain-refresh PR. Still open: nothing *fails a build* on a `DEAD`/`PAID` seat, so a rotted seat is a warning on a weekly PR, not a red check. [[entity-model-usage-log]]'s `⚠ paid` report rows are a second, after-the-fact signal.
- ❓ (PR #97, **recurred 2026-09-11**) Live-tested against the real catalog with the #9 fixes applied, `__tests__/live/model-chain.live.test.ts`'s 20s `SEAT_LATENCY_BUDGET_MS` failed 6/20 assertions (MACRO/QUANT/CHAIR each hit 20.7–23.8s at least once) — is 20s still the right SLA for an all-reasoning-model chain, or does the chain need at least one fast non-reasoning entry ahead of the slow ones? A second, unrelated full-suite run on 2026-09-11 hit CHAIR at 20.9s and **26.8s** — a new worst outlier, ~3s past PR #97's ceiling. See [[incident-2026-09-11-model-chain-latency-budget-flake]]. (This live suite is excluded from `npm test`/CI, so nothing broke either time — but the tension has now recurred once and the budget still hasn't been re-derived.)

## Also consumed by the PR reviewer

`scripts/review/core.mjs` reads `FREE_MODEL_CHAIN` straight out of this file's source and re-verifies each id is free against the live catalog before use ([[entity-free-pr-reviewer]]). That makes the chain a second, offline consumer: a dead or paid id that the council's fallback walk silently absorbs is reported loudly there (the 2026-10-09 check surfaced a retired `ling-3.0-flash-fin:free` this way, since resolved by PR #211).

## See also

- [[incident-2026-09-11-nulogdash-blind-sweep]] — the sweep run that surfaced failures #10-#12
- [[decision-local-signal-chat-over-missing-gcp3-agent]] — a new caller of `runSeat`

- [[entity-ai-council]] — the primary consumer
- [[entity-model-usage-log]] — the per-run audit trail of which model `runSeat` actually served (PR #115)
- [[concept-small-model-prompting]] — the contract every `SEAT_SYSTEM` prompt follows
- [[decision-free-tier-model-chain]] — why everything is `:free`
- [[decision-split-chair-synthesis-and-verdict]] — why CHAIR calls twice with two different prompts
- [[concept-free-tier-resilience]] — the pattern failures #3, #5 and #6 all stress
- `../gha-modal-core-feature-coverage.md` — the scheduled-maintenance argument failures #5 and #6 motivate
- `../../__tests__/live/openrouter-resilience.live.test.ts` — the suite that found #5 and #6
- `../../__tests__/live/model-chain.live.test.ts` — the suite that surfaced the latency-SLA open question in #9
- `../moo-council-simulation-todo.md` — the MOO ETF simulation task that found failures #8 and #9 as a side effect
- [[incident-2026-09-11-model-chain-latency-budget-flake]] — the 2026-09-11 recurrence of the latency-SLA open question, with a new worst-case outlier

**2026-10-08 — dead chain head.** `qwen/qwen3.8-27b:free` (T1 and `FREE_MODEL_CHAIN[0]`) was withdrawn. The plain walks (`fetchWithModelFallback`, `fetchWithModelFallbackChecked`) treated 404 as fatal at any position, so one dead head failed `/api/brief` and `/api/portfolio/health-ai` outright while the rest of the chain was healthy; four open PRs' e2e jobs went red on it. Fix: the id is out of the chain, T1 moved to `nvidia/nemotron-3.5-lightning:free`, and both walks now advance past a 404. 400/401/403 stay fatal there, and `runSeat` keeps its own position-dependent rule. Lesson: the weekly audit checks existence and price, not reachability, so a withdrawn `:free` variant of a still-listed paid model slips through.

**2026-12-11 — expired key read as an outage.** A 401 is fatal for the whole chain (a property of the key, not the model), so `runSeat` stops after one attempt. It threw the same `council_provider_unavailable` as a provider outage, and `/api/council` answered a generic 503. A local reproduction with an expired key (`API key expired`, 401 from both `/auth/key` and chat completions) showed exactly that. A 401 now throws `council_provider_auth` and logs once at error level, and the user-facing copy says retrying will not help. The same check found `baidu/ernie-5.5-flash-preview:free` and `dots-studio/dots-3-note-preview:free` absent from the public catalog; they 404 and fall through, so they are not the cause, but they are stale entries. Production's key state was not verified.
