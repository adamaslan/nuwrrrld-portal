---
date: 2026-07-30
type: concept
tags: [free-tier, cost, resilience, openrouter, quota, fallback, cron]
sources: [../../lib/openrouter.ts, ../../scripts/refresh-free-models.mjs, ../../.github/workflows/refresh-free-models.yml, PR#44, PR#302, PR#471]
---

# Concept — Staying Robust on a Free Tier

Every model call in this portal runs on an OpenRouter `:free` model
([[decision-free-tier-model-chain]]). That decision buys $0 marginal inference
and, in exchange, imports someone else's rate limits, someone else's model
churn, and someone else's outages. This page is about the machinery that keeps
$0 from meaning *unreliable* — and where that machinery currently falls short.

## The pattern

PR#508 tightens the refresh probe and live-test harness to require a string
containing non-whitespace text. An HTTP success carrying only blank deltas is
an empty answer, while leading whitespace does not prevent a later answer
from passing. Mocked controls are documented in [[concept-test-strategy]].
This probe change does not alter the production fallback parser.

Free-tier robustness is layered. No single layer is sufficient; each catches a
different failure.

**Layer 1 — Redundancy within a request.** `runSeat()` builds
`[primaryModel, ...FREE_MODEL_CHAIN]` (deduped) and falls through on
**402 / 429 / 5xx** with a 20 s per-model timeout. One dead model is invisible
to the caller.

**Layer 2 — Freshness across weeks.** OpenRouter's free roster churns, so
`scripts/refresh-free-models.mjs` runs on a cron (Mondays 06:17 UTC) to rewrite
`FREE_MODEL_CHAIN`. It doesn't trust the catalog: it keeps only $0-priced
models *and then live-probes each one*, because a model can be priced $0 and
still return 402/429. The grounding compile is scheduled at 06:23 —
deliberately after — so it builds against the freshened list.
As of PR #115 the probe **retries once (2 s) on a 429** before dropping a
candidate — a transient account-level throttle was previously indistinguishable
from "dead", which excluded both Google models from a whole week's chain on
2026-09-07 — and the result is **capped at 2 ids per vendor prefix**
(`MAX_PER_VENDOR`), so the chain can no longer collapse to one vendor (see the
sharpened contradiction below, now resolved). Same PR: the seat audit that runs
here classifies each `SEAT_MODELS` entry `ok` / `PAID` / `DEAD`, and a `DEAD`
seat now degrades the run (exit 3 → workflow warning) instead of failing the
step before the PR is opened.

As of `feat/pipeline-full-runs-nulogdash` (2026-09-08) a failed *scheduled*
refresh also opens a `pipeline-failure` issue (`notify` job on
`refresh-free-models.yml`) — the "standing CI failure" noted under "The ceiling
nobody designed for" below was previously only a red mark in the Actions tab.
Same rollout added the same `notify` job to `precompute-ai.yml`,
`compile-grounding-pack.yml` and `backup-to-sqlite.yml`, so a stale chain, a
stale grounding pack, or a dead backup now surface instead of degrading
silently — the generalization of
[[incident-2026-09-03-nightly-hydration-dead-15-days]] gap #1 ("Fails red is
necessary, not sufficient").

**Layer 3 — Refuse to make things worse.** The refresh script carries
`MIN_WORKING = 1`: if fewer than one model survives probing, it writes nothing
and exits non-zero, leaving the last known-good chain in place. A refresh that
can't verify anything must not strand the app with an empty chain.

**Layer 4 — Degrade honestly at the edges.** When the chain is genuinely
exhausted, routes return a real error rather than inventing output — the same
principle as [[concept-graceful-degradation]]. `/api/brief` was fixed in PR #46
to 503 instead of letting a model narrate missing data.

**Layer 5 — Spend the best model where difficulty is irreducible.** Seat→model
assignment treats capability as a budget: the hardest job (CHAIR synthesis)
gets the strongest free model; work reduced to classification (the CHAIR
verdict vote) gets `SMALLEST_MODEL`. See [[concept-small-model-prompting]].

**Layer 6 — Record what actually ran (PR #115).** The layers above act; none of
them left a trace you could roll up. [[entity-model-usage-log]] (`pipeline_run_log`
+ `npm run model-usage`) writes one row per pipeline run — per-model calls,
empty completions, chain rescues, latency — and the weekly report marks each
model `$0` or `⚠ paid`. This is how "are we still all-`:free`, and is any single
model carrying the load" becomes a fact instead of a guess. Best-effort: a
failed audit write never fails the run.

**Layer 7 — Observe between refreshes (PR #302).** The Monday GitHub Actions
writer remains unchanged; successful runs now notify even when no chain changes,
while a changed chain reports its ids and PR. The Wednesday 09:00 UTC Modal
checker only reads the committed chain and catalog, then probes under a shared
six-request default budget including retries. Each request has a 15-second cap;
the 180-second total reserves 10 seconds for alerts. A 1200-token allowance
accommodates reasoning, but only nonempty visible content passes.

The checker records a delivered regression signature rather than acknowledging
failed pushes. Partial runs preserve unverified current-chain findings while
dropping removed ids, so budget exhaustion cannot masquerade as recovery or
keep obsolete failures alive. This observer still shares the upstream quota
risk; it adds evidence, not capacity. See [[decision-free-tier-model-chain]].

## Where it appears

- `lib/openrouter.ts` — `FREE_MODEL_CHAIN`, `SEAT_MODELS`, `SMALLEST_MODEL`,
  `runSeat` fallthrough ([[entity-openrouter-client]])
- `scripts/refresh-free-models.mjs` — catalog filter, live probe, `MIN_WORKING`
  guard, preference ranking
- `.github/workflows/refresh-free-models.yml` — Mondays 06:17 UTC
- `.github/workflows/compile-grounding-pack.yml` — Mondays 06:23 UTC, ordered
  after the refresh ([[decision-compile-time-grounding]])
- `__tests__/live/model-chain.live.test.ts` — asserts the chain has real
  fallback margin, not just one surviving model

## The ceiling nobody designed for

The layers above all assume failures are **per-model**. They are not.

OpenRouter's free tier caps the **API key**, not the model: 50 requests/day
across every free model, raised to 1000/day with ≥10 credits on the account.
When that ceiling is hit, *every* model returns 429 simultaneously — so:

- `runSeat`'s fallthrough exhausts the whole chain and throws,
- the refresh script's probe sees "0 working models" and, correctly per
  `MIN_WORKING`, refuses to write,
- and **neither can distinguish "the entire free roster died" from "we're out
  of requests until midnight UTC."**

Observed 2026-07-30: all 14 candidate models returned 429 with
`X-RateLimit-Remaining: 0` and `limit_source: openrouter_free_tier_daily`.
The signal that disambiguates it is on the 429 body itself
(`X-RateLimit-Reset`, a UTC-midnight epoch) and on `GET /api/v1/key` — neither
of which any code path currently reads.

This also explains a standing CI failure: the refresh cron has failed on both
recent scheduled runs (2026-07-20 and 2026-07-27). A weekly job that probes 14
models can itself consume a meaningful share of a 50/day budget.

## Concrete hardening (highest value first)

1. **Read the 429 body.** Detect `limit_source: openrouter_free_tier_daily`
   and surface "quota exhausted, resets at {X-RateLimit-Reset}" instead of
   "all models failed." One parse turns a mystery into a fact.
2. **Pre-flight the refresh script.** Check `GET /api/v1/key` before probing;
   if remaining is ~0, exit 0 with "skipped — quota exhausted" rather than
   exit 1 with "0 working models." That alone fixes the weekly red cron.
3. **Budget the probe.** Probe until `CHAIN_SIZE` models pass, then stop —
   currently it probes the full candidate list even after finding enough.
4. **Separate the keys.** CI/cron probing and user-facing inference share one
   key and therefore one 50/day budget. A dedicated key for automation stops
   maintenance from eating production capacity.
5. **Add the 10 credits.** $10 once moves the ceiling 50 → 1000/day and makes
   most of the above merely nice-to-have. The $0-*marginal*-cost property of
   [[decision-free-tier-model-chain]] survives intact.

## Contradictions / tensions

- **The chain head is chosen for council answers, not batch extraction**
  (PR #471, open). From Nov 26 to Dec 4 2026 the grounding-pack compiler read
  only the head of the chain, a large model with hidden reasoning that can't
  be switched off, and every daily compile timed out on every chunk. A
  real-chunk probe showed the second chain member answering in 4–6s. The
  compiler now walks the chain: one failed extraction moves it to the next
  model and retries that chunk. An explicit `COMPILE_MODEL` stays pinned. A
  healthy chain is no use to a consumer that reads only its first entry.

PR #302's owner setup remains pending: notification topics, a separately
provisioned read-only repository token for Modal, and deployment. The review
validated mocked behavior, not live probes, delivery, or the deployed schedule.


> ⚠️ Contradiction: [[decision-free-tier-model-chain]] lists as *not validated*
> "whether free-tier rate limits hold up under real concurrent user load." As
> of 2026-07-30 that is **refuted, not merely unvalidated** — the cap is
> account-wide and was exhausted by ordinary development plus one cron. The
> decision page has been updated; the design has not.

> ⚠️ Contradiction: the system is architected as though model failures are
> independent (chain, fallthrough, per-model timeout), but the dominant
> real-world failure is perfectly *correlated* across all models. Redundancy
> across models cannot mitigate a shared-quota failure — only a second key,
> paid capacity, or graceful deferral can.

> ✅ Sharpened 2026-08-18, **resolved 2026-09-07 (PR #115)**: the correlation
> was worse than the shared quota alone, because the chain was also
> **single-vendor** — all four `FREE_MODEL_CHAIN` entries `nvidia/*:free`
> ([[entity-openrouter-client]] known-failure #6), so even a vendor-scoped
> failure took the whole chain at once. `refresh-free-models.mjs` produced this
> without intending to: it ranked on "$0 and probes healthy" with no
> vendor-diversity constraint. PR #115 added exactly the per-vendor cap this
> paragraph asked for — `MAX_PER_VENDOR = 2` in `selectWorking()` — so the
> chain machinery now means what it appears to mean. The account-wide *quota*
> correlation (below) is unaffected: a second key or paid capacity is still the
> only mitigation for that.

> 🟡 Contradiction added 2026-08-18, **narrowed 2026-09-07 (PR #115)**: this
> page assumed the *chain* is the thing that rots and gets refreshed weekly,
> while `SEAT_MODELS` had no scheduled maintainer and rotted silently
> ([[entity-openrouter-client]] known-failure #5, then #8, then the PR #115
> recurrence). The weekly job now *does* audit the seats (`ok` / `PAID` /
> `DEAD`, on every run), and PR #115 made that audit's exit non-blocking so it
> can't kill the chain-refresh PR. What's **still** true: the audit only
> *reports* — it never rewrites a seat (size + vendor intent a script can't
> infer), and nothing *fails a build* on a dead seat, so the signal is a
> warning on a weekly PR, not a red check. "Presence of automation read as
> coverage" is reduced, not eliminated.

> ❓ Open question: should a whole-chain 429 fail loudly (current behavior) or
> serve a stale cached deliberation? [[concept-cache-then-degrade]] argues for
> stale-over-nothing on the data plane; no equivalent decision has been
> recorded for model output, where staleness is arguably worse.

## See also

- [[decision-free-tier-model-chain]] — the decision this page operationalizes
- [[entity-openrouter-client]] — `runSeat`, the chain, known failures
- [[entity-model-usage-log]] — Layer 6: the per-run record of which model served (PR #115)
- [[concept-graceful-degradation]] · [[concept-cache-then-degrade]] — the degradation rules
- [[concept-small-model-prompting]] — how prompts survive weak free models
- [[concept-test-strategy]] — why the `live` project is opt-in and retry-tolerant
- `../gha-modal-core-feature-coverage.md` — the scheduled-maintenance argument these two 2026-08-18 findings motivate
- `../api-failure-mitigation-build-options.md` — the degradation options for when the chain does fail
- `gcp3-mobile/docs/wiki-mobile/concept-free-tier-resilience.md` — the mobile counterpart (GCP infra free tiers, a different axis)
