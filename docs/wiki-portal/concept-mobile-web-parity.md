---
date: 2026-10-13
type: concept
tags: [sync, parity, mobile, web, cross-surface, shared]
sources: [../../lib, ../../lib/shared, ../../app/api, ../../app/dashboard, gcp3-mobile/lib, gcp3-mobile/screens, ../../app/dashboard/page.tsx, ../../app/page.tsx]
---

# Concept — Mobile ⇄ Web Parity (% Synced)

## Portal PR #515 — control accounting evidence, 2026-12-13

Regression tests and corrected corporate-action documentation add no mobile
feature or shared runtime logic. The historical approximately 62% blended
headline and existing feature-domain matrix remain unchanged; no new parity
measurement was performed. The fixed control allocation worksheet is local
accounting evidence, not a live benchmark certification. See
[[entity-paper-portfolios]] and [[concept-sync-requirements]].

## Portal PR #415 — nulogdash quality evidence, 2026-11-21

This adds a versioned evidence reader and quality panel to the portal's
admin-only Nulogdash sweep/report. It changes no mobile client, shared module,
or cross-surface API contract. The feature-domain and single-source
denominators remain unchanged; the historical ~62% blended headline and domain
matrix remain as recorded. This is a scoped assessment, not a fresh parity
audit. Actual news-quality values and workload denominators were not recovered.
See [[entity-nulogdash]] and [[concept-sync-requirements]].

## Portal PRs #400/#401 LangSmith assessment — November 16, 2026

The Council's per-attempt trace adapter and synthetic evaluator are portal-side
operational tooling. They add no mobile client, shared module, route contract,
or user-facing feature domain. The mobile Council continues to call its backend
service and does not receive a LangSmith key. No matrix row or denominator
changes; the historical ≈76% feature-domain, ≈40% single-source, and ≈62%
blended figures remain unchanged. This is a scoped assessment, not a fresh
parity audit.

## Portal PR #378 Judge-simulation assessment - November 14, 2026

The deterministic Judge simulator is a portal-only library addition with no
API, stored result, or UI integration. It changes neither the mobile client nor
a shared module or cross-surface contract. No parity-matrix row changed; the
historical headline remains unchanged and is not presented as a fresh audit.
See [[concept-followed-tickers-tracking]] for its separate `SIMULATED` label,
version, and confidence-input limitation.

## Holdings alert engine assessment - November 13, 2026

Adds a pure signal-change detector for watchlist tickers in portal `lib/`, gated on the existing Pro feature `watchlist_alerts`. It has no storage, endpoint or delivery path yet. It is a candidate for `lib/shared/` once a mobile push consumer exists, but nothing is shared today and no mobile counterpart was compared. No parity-matrix row changed; the historical headline remains. Scoped assessment, not a fresh parity audit. Not deployed when written.
## Indexable verdict pages assessment - November 13, 2026

Adds sitemap entries and per-page metadata for the public `/verdict/[ticker]` pages. Web-only SEO surface: the mobile app has no crawlable equivalent. No shared module, API contract or parity-matrix row changed. The historical headline and matrix remain unchanged; this is a scoped assessment, not a fresh parity audit. Not deployed when written.
## Public track-record view and tab fix assessment - November 13, 2026

Adds an aggregate, counts-only recorded-outcomes section to the public `/track-record` page and fixes a hover-contrast rule on the Followed Tickers dashboard tabs. Both are web-only presentation: the mobile app has no equivalent public marketing page and the dashboard CSS is not shared. No shared module, API contract or parity-matrix row changed. The historical headline and matrix remain unchanged; this is a scoped assessment, not a fresh parity audit. Not deployed when written.

## PR #346 se1 evidence surfaces assessment - November 9, 2026

Portal #346 adds public scan specification pages and shared pure TypeScript catalog/dossier/feature-registry modules. The pages are web-only and E0/spec-only; no real scan results are wired. A mobile client port and byte-level shared-module comparison have not been verified. Do not count the new pages or logic-only features as mobile parity, and do not recalculate the historical headline from this scoped assessment. The existing domain matrix is retained as historical evidence, not a fresh all-surface audit. See [[concept-se1-evidence-surfaces]] and [[concept-sync-requirements]].

## PR #316 assessment — 2026-10-30

The portal now hides five surfaces behind dark-launch flags ([[decision-dark-launch-flags]]): track-record hit rates, paper benchmark metrics, top movers, the news-vote confluence component, and the public council demo. This is a one-surface change with no shared module touched. Whether mobile shows the same figures is unchecked, so the matrix rows for Backtest, Hold/Fold and the public demo are unchanged and the headline percentage is not recomputed here. It is computed on the last-merging branch. Mobile impact: unverified, no port required yet.

## PR #292 infrastructure assessment — 2026-10-15

The NWF portal now proposes a separate Terraform slot and records its validation and billing gate in [[entity-new-pipeline-infrastructure]]. This PR changes no client feature or shared application module. The existing feature-domain matrix, its denominator, and the historical ~62% headline remain unchanged; this is a scoped assessment, not a fresh parity audit. The mobile mirror records the same disposition.
## PR #304 assessment — 2026-10-21

Portal PR #304 makes scheduled grounding compilation fail when a live model
extraction fails, including partial failures, and clarifies the recovery alert.
This changes backend workflow reliability only: no mobile feature, shared
client module, API contract, or parity-matrix row changed. The historical ~62%
headline and matrix remain unchanged; this is a scoped assessment, not a fresh
parity audit. The fix is pending independent Claude review and is not deployed.


## PR #296 assessment — 2026-10-18

The draft slot 2 hydration worker is server-side portal pipeline code. It
introduces no mobile client feature, shared client module, or cross-surface
contract. The historical ~62% headline and domain matrix remain unchanged; this
is a scoped assessment, not a fresh parity audit. The runtime is not deployed.

Companion page: [[concept-sync-requirements]] — the concrete work each surface needs to close the gap.
Mobile mirror: `gcp3-mobile/docs/wiki-mobile/concept-mobile-web-parity.md`.

## PR #293 assessment — 2026-10-16

The followed-ticker workflow now schedules once at 16:30 New York time across
daylight saving changes. This changes portal automation frequency, not a
mobile feature, shared module, API contract, or matrix row. The historical
~62% headline is unchanged; no new mobile port is required.

Paper portfolio automation now uses four New York timezone schedules in place
of eight seasonal UTC entries. The change affects portal runner frequency and
slot resolution; it adds no mobile feature, API contract, or shared module.
The historical ~62% headline and feature-domain matrix are unchanged.

## PR #291 and homebase PR #8 assessment — 2026-10-15

**Headline remains ~62% synced.** The new [[entity-gcp-credential-preflight]]
checks provider credentials in a manual Cloud Run Job. It changes no portal or
mobile client, shared module, data contract, or domain behavior. This is a
scoped PR assessment, not a fresh parity audit. Homebase PR #8 adds an
unapplied Terraform foundation for the dedicated slot, also with no client
change. The domain matrix below and its denominator remain unchanged.

| Operational dimension (outside the domain matrix) | Portal/GCP | Mobile impact |
| --- | --- | --- |
| Provider credential preflight | One bounded Alpaca read plus OpenRouter key metadata; no data publication | No mobile implementation or sync requirement |

## Drift-gate coverage note — 2026-10-14

The portal's shared-drift gate now also covers `lib/shared/attribution.ts`, `lib/shared/consent.ts`, `lib/shared/legal-consent.ts` and `lib/retention.ts` (all byte-identical across surfaces), bringing it to 12 gated files and matching the mobile gate for those paths. This closes the one-directional gap where a portal-only edit left the portal gate green while mobile's went red. `lib/nuai.ts` (known divergent) stays ungated. Headline unchanged at ~62%; no percentages recomputed, since enforcement changed and shared code did not.

**Follow-up, same day:** the gate now also covers `lib/portfolio.ts` (13 gated files), after mobile PR #53 ported the portal copy byte-identically. This closes the gap where `portfolio.ts` was *claimed* identical but never gated: mobile had silently drifted about 30 lines behind the portal's `isPortfolioHealth` guards with nothing failing. `lib/nuai.ts` remains divergent and ungated. Headline still ~62%; nothing recomputed.

## PR #271 assessment — 2026-10-12

Portal PR #271 is open and stacked on #265. It adds recovery closure and optional
ntfy to the portal CI issue lifecycle. The historical feature headline remains
**~62%**; this is a scope assessment, not a new parity audit. Neither feature
domains nor shared application modules changed, so the feature-domain matrix
and its denominator remain unchanged.

| Operational dimension (outside feature parity) | Portal proposal | Mobile impact |
| --- | --- | --- |
| Pipeline issue lifecycle | Nine existing alert workflows gain eligible recovery close and optional transition push | No mobile client or shared-module change; no port required |
| Validation | Mocked issue/push lifecycle and workflow checks passed | Client and deployed behavior unverified |

> ℹ️ **Portal PR for paper slot scheduling (2026-10-27) assessed — portal-only pipeline change, headline unchanged at ~62%.** Trading slots now run from their nominal start until the next slot begins, instead of within 30 minutes, and each slot has three uncommon-minute cron entries ([[decision-paper-slots-run-until-next-slot]]). Changes are confined to `.github/` (gate, workflow and their tests). No `lib/shared/` module changed, so the feature-domain matrix and its denominator did not move. Mobile has no paper-trading code, so there is no counterpart to port.
> ℹ️ **Portal PRs #261–#272 (2026-10-13) assessed — portal-only changes, headline unchanged at ~62%.** A drain of the portal PR queue: a paper-arena comparison page (with nav links and a real last-run status for paper portfolios), a `/api/health` check that flags a placeholder Stripe webhook secret, lighter data loading on the dashboard and homepage, the CI alert lifecycle (deduplicated issues, closed on recovery, optional push), plus a skipped malformed-digest e2e case, agent-tier docs, a model-usage report and a free-model chain refresh. No `lib/shared/` module changed, so the feature-domain matrix and its denominator did not move. The arena page extends the paper-trading domain on the web only; porting it to mobile is optional and creates no new sync requirement. Each PR had a static review by a second model; none were verified on a deployed environment.

## The pattern

**2026-10-12 portal slowness assessment:** portal `app/dashboard/page.tsx` now requests `/market-overview?sections=brief`, and `app/page.tsx` bounds its optional council sample fetch at 5 seconds. No feature domain or shared module is added, removed, or edited; no interactive council budget changes. For this change, the existing domain matrix and recorded feature-domain ≈76%, code-identical ≈40%, blended ~62% figures remain unchanged. This is a scoped change assessment, not a fresh audit of all shared modules. Mobile’s existing full-overview briefing and council implementation remain separate; no new mobile port or de-drift item is introduced.

NuWrrrld Financial ships as **two surfaces over one product**: the Expo/React
Native app (`gcp3-mobile`) and this Next.js 16 portal (`nuwrrrld-portal`). Both
authenticate with Clerk, entitle off `publicMetadata.subscription_status`, and
present the same product domains (signals, Hold/Fold, portfolio, Nu AI, the AI
Council, billing, retention). "Synced" means a feature behaves the same on both
surfaces **and** its business logic is single-sourced rather than re-implemented
per platform.

The intended sync mechanism is `lib/shared/` — a folder present in *both* repos
holding platform-agnostic modules meant to be identical. Where a module lives in
`lib/shared/` and is byte-identical across repos, that domain is truly synced.
Where the same filename exists in both `lib/` roots but has drifted, the surfaces
agree in intent but not in code.

> ℹ️ **PR #42 (2026-07-24) assessed, no change.** A signed-out landing-page
> revamp (`app/page.tsx`, `app/landing.css`, new `components/landing/*` motion
> primitives) — copy, brand-token alignment, a market-data parsing bug fix, and
> Framer Motion/Lenis polish. Touches no `lib/shared/` module and no
> cross-surface business logic; mobile has no directly analogous public
> marketing surface (its nearest equivalent, `OnboardingScreen`, is already
> tracked below as mobile-only). Headline and matrix are unchanged by this PR.

> ℹ️ **PR #43 (2026-07-24) assessed, minor matrix addition, headline unchanged.**
> Phase 3+4 of the landing revamp: a sticky scrollytelling council demo, a
> RISK-seat spotlight, a "how it works" section, and — the one piece with
> real backend — a no-login "ask the council" public demo
> (`POST /api/council/public`, `public_demo_usage`/`public_demo_cache` tables)
> plus shareable OG verdict cards (`/api/og/verdict/[ticker]`) and public
> `/verdict/[ticker]` pages. This reuses the *existing* portal-only AI Council
> stack (`lib/openrouter.ts`) rather than adding a new shared module — no
> `lib/shared/` file touched — so it doesn't move single-source parity. Added
> a matrix row below since it's a real, if portal-only, extension of the AI
> Council domain (unauthenticated growth/demo surface, not full deliberation).

> ⚠️ **PR #45 (2026-07-27) assessed — new drift in a previously-identical
> module.** A Stripe checkout production incident fix
> ([[incident-2026-07-27-stripe-checkout-invalid-header]]): defensive
> try/catch on the Stripe SDK calls, `/api/health` checks for a malformed
> Stripe key and a Clerk dev-instance key in production, and a new
> `parseSubscriptionMetadata()` in `lib/subscription.ts`. That last change was
> added **only to the portal's copy** — `lib/subscription.ts` was previously
> byte-identical with mobile's (per the matrix row below), so this PR quietly
> creates new single-source drift in a module that was supposed to be the
> easy, already-solved case. No feature-domain change (billing already worked
> on both surfaces); single-source parity nudges down slightly. See
> [[concept-sync-requirements]] §1 for the de-drift task this adds.

> ℹ️ **PR #48 (2026-08-06) assessed — CI/lint infra only (env-schema validator, CI test job, eslint flat-config fix). No feature-domain or single-source code changes. Headline unchanged at ~60%.**

> ✅ **Mobile PR #29 (2026-08-07) assessed — de-drifts `lib/subscription.ts`, first item of the [[concept-sync-requirements]] §1 priority list.** Ports `parseSubscriptionMetadata()` verbatim from the portal copy into mobile's `lib/subscription.ts`, closing the drift introduced by PR #45. Confirmed byte-identical by diff post-port. Single-surface fix (mobile-only PR, no portal change needed — portal already had this code). No feature-domain change; single-source parity nudges back up.

> ✅ **Portal PR #50 (2026-08-07) assessed — de-drifts `lib/shared/signalFilters.ts` and confirms `lib/shared/prefs.ts`, item #2 of the [[concept-sync-requirements]] §1 list.** `signalFilters.ts` had drifted by quote style only (double vs single); standardized on mobile's single-quote convention, leaving only the necessary import-path seam (mobile's `@/` alias is unconfigured — a separate, pre-existing bug documented in `docs/findings-neon-and-stray-files.html`, not sync-batch scope). `prefs.ts` was assessed and confirmed to differ *only* on the intended localStorage/SecureStore storage-backend seam — reclassified from 🟡 Partial to ✅ Aligned rather than edited, since forcing byte-identity there would break the platform split by design. Single-surface fix (portal-only PR — mobile's copy needed no change).

> ✅ **Mobile PR #30 + portal PR #51 (2026-08-07) assessed — de-drift `lib/digest.ts` (`adaptLiveSignals`) and `lib/signalCard.ts`, resolving open-issue #6, item #3 of [[concept-sync-requirements]] §1.** This was real functional drift, not formatting: portal's ticker-precedence code (`s.symbol ?? symbolKey`) contradicted its own comment claiming the map key is authoritative — mobile's precedence was actually correct and portal was fixed to match (a genuine bug fix, not just reconciliation). Portal's `dataQualityScore` field (backend-reported freshness, taking precedence over the client-side staleness heuristic) is now ported to mobile, since both adapters target the same GCP3 `/signals` API. Mobile's more defensive entry-filtering and trimmed/filtered indicators/reasons were adopted by portal. `signalCard.ts`: portal adopted mobile's `encodeURIComponent(signal.id)` URL-safety fix; mobile adopted portal's `_baseAppUrl` unused-param convention. Both files confirmed byte-identical post-merge. First dual-surface (two-PR) item in this batch — items #1–2 were single-surface.

> ⚠️ **PR #46 (2026-07-30) assessed — new portal-only `lib/shared/` module, same
> pattern as PR #40.** Fixed `/api/brief`: it was calling a nonexistent
> `/holdfold` endpoint (always 404→null) and fetching `/market-overview`
> without `sections=brief` (16.4s against a 6s timeout, always null) — so on
> every request it silently fell back to a prompt that told the model to
> "cite specific indices, percentages, or verdicts" with none actually
> fetched, and the model dutifully wrote a brief narrating its own missing
> data. Fix extracts the `/signals`→verdict mapping out of
> `app/api/holdfold/route.ts` into **`lib/shared/holdfold-map.ts`** — but
> mobile's own Hold/Fold client (`clients/holdfold.ts`) hits a *different*
> backend entirely (`EXPO_PUBLIC_HOLDFOLD_BACKEND_URL`, not gcp3) with an
> incompatible verdict shape (`symbol`/`risk_level`/`volatility_regime`/`atr`
> vs. portal's `ticker`/`confidenceLabel`/`bias`), so this isn't portable to
> mobile as-is — it just adds a fourth `lib/shared/` file with no mobile
> counterpart (after `signal-policy.ts`, `live-price.ts`; see the
> contradiction below). Separately, mobile's `BriefingScreen` has its own
> independent long-term-brief implementation (`buildLongTermPrompt` composing
> live `getMarketOverview()` + `getMacroPulse()` + `getSignals()` into a
> council prompt) that was never in this matrix — added as its own row since
> it's architecturally divergent from portal's one-shot `/api/brief`, not a
> feature gap. Also notable: mobile's `getMarketOverview()` still fetches the
> **unscoped** `/market-overview` (no `sections=` param) on every
> `BriefingScreen` load — the same ~16s-vs-~0.5s cost this PR just fixed on
> the portal side, but for mobile's full-section long-term-brief use case
> that may be closer to intentional than a bug (see
> [[concept-sync-requirements]] §2).

> ✅ **Portal PR #52 (2026-08-08) assessed — drift-detection CI gate, item #4 of
> [[concept-sync-requirements]] §1.** Adds `scripts/check-shared-drift.mjs` plus
> a CI job that checks out `gcp3-mobile` and fails the build if `lib/shared/sse.ts`,
> `lib/digest.ts`, `lib/signalCard.ts`, or `lib/subscription.ts` isn't
> byte-identical, or if `lib/shared/prefs.ts` / `lib/shared/signalFilters.ts`
> drift beyond the documented localStorage/SecureStore + import-path seam.
> Also fixes two CodeRabbit-flagged bugs from its own review: `lib/digest.ts`'s
> `symbolKey || entry.symbol` never fell back to `entry.symbol` for
> whitespace-only keys (symbolKey, an object key, is always truthy) — now
> trimmed first; and the drift script's `stripCommentsAndImports` blindly
> dropped every import line before comparing `signalFilters.ts`, so a changed
> binding would've passed the gate as equal — now only the documented
> `@/lib/digest` vs `../digest` module specifier is normalized away, bindings
> stay in the comparison.

> ℹ️ **Mobile PR #32 (2026-08-08) assessed — tsc baseline fix, one bundled shared-drift fix. Headline unchanged at ~64%.** Resolved all 38 pre-existing `npx tsc --noEmit` errors on the mobile repo's baseline: missing `@/*` path alias, `@vercel/node` types on `api/*.ts`, missing `expo-notifications`/`svix` dependencies, deleted three dead components, plus type-safety fixes in `lib/api.ts` and `lib/auth-provider.tsx` — same infra-only class as portal PR #48. Also ported this repo's `lib/digest.ts` fix from PR #52's CodeRabbit review to keep the two copies byte-identical. Notably, this PR also adopted `lib/shared/signal-policy.ts` + `lib/shared/live-price.ts` verbatim from the portal — see the next entry, since that's the parity-moving part.

> ✅ **Mobile PR #32 (signal-policy/live-price adoption) + mobile PR #33 (drift-gate CI, 2026-08-08) — item #5 of [[concept-sync-requirements]] §1, closes the `lib/shared/signal-policy.ts` + `lib/shared/live-price.ts` share-debt PR #40 created.** Both pure, dependency-free modules (ticker validation, cache freshness/backoff, live-price row/batch parsing) are now byte-identical copies in `gcp3-mobile/lib/shared/`, tracked by the drift gate on both sides. Mobile doesn't yet *consume* either module (no live-price feed wired up on this surface), but landing them now — rather than mobile writing its own version later — is exactly the "adopt before drift" ordering [[concept-sync-requirements]] §1 recommends. Mobile PR #33 also finally adds the drift-gate CI job to `gcp3-mobile` itself (it existed only on the portal side after #52) plus a real `usePortfolio`/`PortfolioScreen` fix (a 204 empty watchlist was showing "health score unavailable" instead of "add tickers to get scored"). PR #33 supersedes an earlier stale mobile PR #31 whose wiki/code content had already landed on `main` via other merged PRs — only the still-missing CI workflow and portfolio fix were carried forward.

> ℹ️ **Portal PR #56 (2026-08-11) assessed — portal-only, headline unchanged at ~66%.** Adds [[entity-disclaimer-system]] (hash-derived disclaimer text + Neon acknowledgement, gating `/verdict`, `/signals`, `/portfolio-intelligence`, `/dashboard/holdfold/[ticker]`) and a per-ticker live-analysis panel calling the *second signal-data* backend (`holdemfoldem-api` via `MCP_ANALYZE_URL`, see [[decision-second-analyze-backend]]) — not `gcp3-backend`, and not shared with mobile. The one new `lib/shared/` file this PR adds, `analyze-policy.ts`, is pure cache-key derivation with no mobile counterpart yet, same starting state `signal-policy.ts` was in before mobile PR #32 adopted it — a parity candidate for a future PR, not this one. No existing `lib/shared/` module touched; single-source parity unaffected.

> ℹ️ **Portal PR #59 (2026-08-14) assessed — CI/scheduler infra only, headline unchanged at ~66%.** Adds `afternoon-pipeline.yml` (GitHub Actions cron) and `setup-schedulers.sh` (GCP Cloud Scheduler provisioning) — see [[decision-afternoon-pipeline-cron-split]]. Touches no `lib/`, `lib/shared/`, or `app/` code; nothing here is mobile-reachable or mobile-relevant (mobile has no equivalent server-side cron layer to sync against). Neither denominator moves.

> ℹ️ **Portal PR #64 (2026-08-17) assessed — test tooling only, headline unchanged at ~66%.** Adds [[entity-playwright-e2e]] (the `e2e/` Playwright suite, `e2e-resiliency.yml`, `sync-e2e-secrets.sh`) and one `__tests__/digest-adapt.test.ts` addition pinning `adaptLiveSignals`'s existing batch-wide `generatedAt` behavior. Touches no `lib/shared/` module and adds none — the fault-injection suite asserts against portal-only UI (`app/dashboard/*`), and the digest-adapt test pins behavior already in `lib/digest.ts`, unchanged by this PR. Same shape as PR #59: portal-only tooling, no mobile-reachable code, neither denominator moves. `gcp3-mobile` has no Playwright/e2e layer of its own to compare against yet — a parity candidate only if/when mobile adopts an equivalent test tier, not before.

> ℹ️ **Portal PR #65 (2026-08-18) assessed — portal-only UI + docs, headline unchanged at ~66%.** Second-pass review of PR #64's cheap fix commit. Adds `app/dashboard/HealthBanner.tsx` (a client component polling `/api/health`, the UI end of [[concept-graceful-degradation]]) so the [[entity-playwright-e2e]] health EXPOSE test has a real `data-testid="health-banner"` target instead of asserting against a selector nothing rendered; plus doc-consistency fixes (`e2e-next-steps.md` blocker scope, incident cause count). Touches no `lib/shared/` module and no cross-surface business logic — the banner is a dashboard-only surface with no mobile counterpart (mobile has no `/api/health` dashboard probe). Same shape as PR #59/#64: portal-only, neither denominator moves. A parity candidate only if mobile later grows an equivalent health-status surface.

> ℹ️ **Portal PRs #66 + #67 and mobile PR #36 (2026-08-18) assessed — headline unchanged at ~66%, but one shared module was re-synced.** Portal PR #66 landed the coverage pipeline ([[entity-ticker-universe-pipeline]], precompute-AI, ETF/stock seeding) and, in passing, changed `lib/digest.ts`: `adaptLiveSignals` now derives `generatedAt`/`isStale` from each symbol's own `updated` field, falling back to the batch-wide timestamp only when a symbol omits one. That closed a real defect — a symbol whose data lagged the batch inherited the batch's fresh timestamp and never tripped `computeIsStale()` — but it landed web-only, so the drift gate went red on **both** repos at once, each comparing against the other's `main`. Mobile PR #36 ported the same fix verbatim, which cleared the deadlock and restored `digest.ts` to byte-identical. No new shared module and no new shared domain, so neither denominator moves; this is a *repair* of existing single-source parity, not an extension of it. Portal PR #67 (`scripts/hydrate-local.mjs`) is portal-only tooling — a local runner for the hydration pipeline whose indicator math is now pinned to the Modal Python implementation by `__tests__/hydrate-indicators.test.ts`; mobile has no counterpart and needs none.

> ✅ **Portal PR #66/#67 + mobile PR #36 (2026-08-18) assessed — `lib/digest.ts` re-drifted and re-synced within the same day, headline unchanged at ~66%.** Portal PR #66 changed `adaptLiveSignals` to read each signal's own `updated` field, falling back to the batch-wide timestamp only when a symbol omits one — the "batch-timestamp blind spot", where a symbol whose data lagged the batch inherited the batch's fresh timestamp and never tripped `computeIsStale()`. This is the behavior [[entity-playwright-e2e]]'s `signal-timing.spec.ts` DIAGNOSE test was written to expose, and the behavior portal PR #64's `__tests__/digest-adapt.test.ts` had *pinned as correct* — so the pin described a bug, not a contract. Landing it portal-only tripped `shared-drift-check` on both repos at once, and revealed a **circular gate**: each repo's drift job checks out the *other's default branch*, so with the fix on only one side neither PR could go green first. Broken by porting the identical change to mobile (mobile PR #36) and merging portal #66 first, then re-running mobile's job. Post-merge both copies are byte-identical again and `lib/subscription.ts` — open item 12, drifted since portal PR #45 — came back into sync in the same pass. Neither denominator moves: `digest.ts` was already counted as single-source, and this restored that state rather than adding a module. Worth noting as the first drift caught *by the gate rather than by review*, which is the gate working as designed.

> ℹ️ **Portal PR #67 (2026-08-18) assessed — portal-only local tooling, headline unchanged at ~66%.** Adds `scripts/hydrate-local.mjs`, a JS re-implementation of [[entity-ticker-universe-pipeline]]'s indicator math (`deploy/universe-hydration/modal_app.py`) for running hydration against a local dev server. Review found the first cut shipped *placeholder* indicators — `macdCross` returned a five-bar price direction rather than a signal-line crossover, `adx` ignored high/low and scaled with nominal share price, `volatilityPercentile` ranked aggregate volatility against individual daily returns, and `confluence` mixed in `Math.random()`, making persisted scores non-reproducible. Replaced with a faithful port verified numerically identical to the Python across five market regimes and both crossover directions, including pandas' `ewm()` NaN-seeding conventions (`.diff()`'s leading NaN is *skipped* when seeding RSI, but `np.where`/`Series.combine(max)` collapse it to a real 0.0/high-low value in ADX — two different conventions in one file). No mobile counterpart: mobile has no hydration tooling and does not compute indicators client-side. **This is the second copy of the indicator math**, exactly the "creates a second RSI implementation" cost [[incident-2026-08-18-modal-under-recommended]] records as an argument *against* routing around Modal — the duplication is now real rather than hypothetical, and is a de-drift candidate should a third consumer appear.

> ℹ️ **Portal PR #70 (2026-08-19) assessed — portal-only pipeline repair, headline unchanged at ~66%.** Extends `scripts/hydrate-local.mjs` (the PR #67 tooling above) and the [[entity-ticker-universe-pipeline]] behind it: lane-aware `stock`/`etf` hydration so ETF cards stop being labeled as stocks, chunk-resilient Alpaca fetching (one non-equity symbol was 400-ing an entire 10-symbol request), a `universe` filter on `topCards()` defaulting to `'stock'` after inverse/leveraged ETFs turned up ranked as BUY recommendations, and fixes to `scripts/compile_grounding_pack.mjs` whose hardcoded model id had been retired by OpenRouter. Adds [[concept-three-state-signal]]. All server-side pipeline and CLI work — no `lib/shared/` module touched, no `app/` surface, nothing mobile-reachable; mobile has no ticker universe, card ranking, or grounding compiler to compare against. Same shape as #59/#64/#65/#67: neither denominator moves. The one portable piece is the *rule* in [[concept-three-state-signal]] (absent ≠ measured-negative ≠ measured-positive), a data-contract principle worth carrying across if mobile ever grows its own signal-ingest path — not shared code.

> ⚠️ **Portal PR #71 (2026-08-19) assessed — a *new portal-only* `lib/shared/` module, headline unchanged at ~66% but the single-source denominator drifts again.** Adds `GET /api/signals/top` (the first caller of `topCards()`; until now the ranking existed in the database and nothing in the product read it) and **`lib/shared/universe-policy.ts`** holding its pure decisions — scope, horizon, limit, strong-card threshold, card age, page summary. Also fixes a `barDate` off-by-one-day bug in `rowToStored()` ([[entity-ticker-universe-pipeline]] known failure 11).
>
> The parity-relevant part is the new `lib/shared/` file. This is the same shape as PR #40's and PR #46's additions and it lands on the same side of the contradiction recorded below: portal now has **13** modules under `lib/shared/` against mobile's **5**, so "shared" continues to describe *portal's* intent rather than a fact about both surfaces. `universe-policy.ts` is not portable today for a concrete reason rather than a stylistic one — it reads a ticker-card universe mobile has no equivalent of (no `ticker_universe`, no `ticker_cards`, no ranking) — so this is a parity *candidate* only if mobile grows a coverage layer, not a de-drift task anyone should pick up now. Feature-domain parity is untouched: no user-visible surface changed on either side.

> ℹ️ **Portal PR #72 (2026-08-19) assessed — portal-only pipeline + a shared-module *fix*, headline unchanged at ~66%.** Adds `{"source":"ranking"}` to `/api/pipeline/precompute-ai` so the AI batch draws subjects from [[entity-ticker-universe-pipeline]]'s ranking instead of the watchlist, with `batchThesisSubjects()` packing ten tickers per prompt (a 100-ticker sweep costs 10 requests against the 50/day ceiling, not 100). Extends the existing `lib/shared/precompute-policy.ts` rather than adding a new shared module — so unlike PR #71 the single-source denominator does **not** drift further; portal stays at 13 shared modules to mobile's 5.
>
> The one change with cross-surface reach is `toHeaderSafe()` in `lib/openrouter.ts` ([[entity-openrouter-client]] failure #7): a non-ASCII `X-Title` made `fetch()` throw before sending, which the fallback chain reported as "all models failed" with the wrong status. `lib/openrouter.ts` is portal-only — mobile's council talks to gcp3, not OpenRouter directly — so there is nothing to port. But the *class* of bug is portable and worth knowing on both sides: any header value assembled from human-readable text needs the same guard, and mobile's clients do set custom headers.


> ℹ️ **Portal PR #73 (2026-08-19) assessed — data-plane maintenance, headline unchanged at ~66%.** Adds `scripts/prune-universe.mjs`, which deactivates tickers no data source can card (48 pruned, active coverage 920/981 → 932/933), and recovers 12 that were casualties of an already-fixed bug. Touches no `lib/`, no `lib/shared/`, and no `app/` surface — a CLI script and a database state change. Mobile has no ticker universe to prune. Neither denominator moves.


> ℹ️ **Portal PR #74 (2026-08-19) assessed — CI/scheduler infra only, headline unchanged at ~66%.** Adds `.github/workflows/hydrate-universe.yml` (weekday scheduled hydration of the ticker universe) and `scripts/sync-hydration-secrets.sh` (the repo's variable contract for it, wrapping the shared secrets-sync script). Same shape as PR #59's scheduler work: server-side scheduling and a local secrets helper, touching no `lib/`, `lib/shared/`, or `app/` code. Mobile has no equivalent server-side cron layer and no ticker universe to hydrate, so this creates no gap and closes none. Neither denominator moves.


> ℹ️ **Portal PR #75 (2026-08-19) assessed — portal-only AI infrastructure, headline unchanged at ~66%.** Replaces five retired `SEAT_MODELS` ids in `lib/openrouter.ts` and teaches `scripts/refresh-free-models.mjs` to audit that list weekly ([[entity-openrouter-client]] failure #5, now resolved). `lib/openrouter.ts` is portal-only — mobile's council talks to gcp3 rather than OpenRouter directly — so there is nothing to port and no `lib/shared/` module is touched. Neither denominator moves. The transferable part is the *failure mode*, not the code: a graceful-degradation fix (a dead primary falling through to a fallback chain) made a fully-rotted config invisible, because a degraded seat answers exactly like a healthy one. Any surface with a fallback chain should expect that trade.


> ⚠️ **Portal PR #77 (2026-08-29) assessed — a new cross-surface *obligation* domain lands web-only, and two more portal-only `lib/shared/` modules. Headline drops to ~63%.** Adds cookie/tracking consent infrastructure (`ConsentBanner` + `ConsentPreferences` mounted in the root layout, the `nu_consent` first-party cookie via `POST /api/consent`, `consent_records` + `legal_consent_events` tables), an express ToS/Privacy checkbox gating Clerk `<SignUp/>` (`LegalConsentGate` → `/api/legal-consent`), and the data-subject-rights endpoints the privacy policy already promises (`/api/privacy/export|profile|delete`, the last a two-step HMAC-token confirm gate).
>
> Two things move the number. First, **`lib/shared/consent.ts` and `lib/shared/legal-consent.ts` are new** — pure, deliberately written to be mirrored in `gcp3-mobile`, but not yet ported. Portal is now at **15** modules under `lib/shared/` against mobile's **5**; same standing-drift-invitation shape as `signal-policy.ts`/`live-price.ts` before mobile PR #32, and the same remedy applies ("claim the module before mobile grows its own copy" — [[concept-sync-requirements]]). Unlike `universe-policy.ts` or `holdfold-map.ts`, these two *are* portable today: consent has no backend or schema dependency mobile lacks, only a storage seam (`lib/shared/prefs.ts` / expo-secure-store) already solved elsewhere in this matrix.
>
> Second, consent capture is a **genuine cross-surface obligation** — GDPR/CPRA apply to the mobile app too — so it enters the feature-domain denominator as a real gap, not a portal-only extension like Backtest or the public council demo. Mobile has `analytics.ts` + `sentry.ts` today (tracking with *no* consent gate); this PR makes the portal the only surface that asks. New matrix row below, ⬅️ portal-only but flagged as a required port, not an optional one.

> *(Superseded: PR #77 alone took the headline ~66% → ~63%; PRs #78/#79 and mobile PR #39 then moved it to the current figure below.)*

> ℹ️ **Portal followed-tickers fill PR (2026-10-09) assessed — portal-only data and grounding fix, headline unchanged at ~62%.** Adds an Alpaca SIP daily-bar rung to the followed-tickers price chain, a stored-card fallback in council grounding (`lib/council-grounding.ts`), and a one-off backfill script. No `lib/shared/` module is added or changed, so the single-source denominator does not move, and the benchmark stays web-only by decision. See [[incident-2026-10-09-followed-tickers-empty-scorecard-and-judge]].

> ℹ️ **Portal PR #217 (2026-10-04) assessed — portal-only pipeline and correctness fix, headline unchanged at ~62%.** Fixes [[concept-followed-tickers-tracking]], which had never written a production row. The change is server-side (`app/api/pipeline/followed-tickers*`, `lib/followed-tickers-*`, `lib/alpaca-latest-price.ts`), CI gates in five workflows, and additive schema. No `lib/shared/` module is touched and no new shared module is added, so the single-source denominator does not move. The followed-tickers feature is web-only by decision: mobile has no benchmark surface, so the gap is not counted as drift. The price chain (`live_prices` → Alpaca → `daily_bars`, freshness-bounded) is a portal-side data-contract change. Mobile reads `live_prices` differently, so it is not a parity item. See [[incident-2026-10-04-followed-tickers-never-produced-data]].


> ℹ️ **Portal PRs #253 and the GHA parity PR (2026-10-10) assessed: CI and workflow infra only.** These cover a grounding-workflow dependency install, CI for the Modal Python code, workflow retries, an NYSE-calendar gate and workflow lint. No feature-domain or `lib/shared/` change, so the headline is unchanged. See [[concept-gha-cloud-parity]].
## Headline: ~62% synced (2026-08-29, after portal PRs #77/#78/#79 + mobile PR #39 — consent/DSAR land web-only, `attribution.ts` mirrored to mobile)

Two different denominators, deliberately kept separate:

- **Feature-domain parity ≈ 76%** (was ~82%) — 9 of 12 shared product domains
  exist and work on both surfaces. PR #77 adds a 12th, **Cookie consent /
  privacy rights**, a real cross-surface obligation (GDPR/CPRA bind the mobile
  app too) that today exists on the portal only — counted as a gap, not a
  portal-only bonus. The AI Council is still architecturally divergent; Nu AI is
  still drifted.
- **Single-source (code-identical) parity ≈ 40%** (was ~44%) — no module was
  de-drifted or adopted this round, and PR #77 adds two more portal-only files
  under `lib/shared/` (`consent.ts`, `legal-consent.ts`), so the denominator
  grows while the numerator holds; portal now carries 15 `lib/shared/` modules
  to mobile's 5. Prior progress unchanged: mobile PR #29
  ported `parseSubscriptionMetadata()`; portal PR #50 reconciled
  `signalFilters.ts` and confirmed `prefs.ts`'s seam; mobile PR #30 + portal
  PR #51 de-drifted `digest.ts`/`signalCard.ts` (open-issue #6), including a
  genuine bug fix (portal's ticker-precedence code contradicted its own
  documented intent) and porting portal's `dataQualityScore` field to mobile;
  mobile PR #32 adopted `lib/shared/signal-policy.ts` + `lib/shared/live-price.ts`
  verbatim, closing the two-module share-debt PR #40 created (mobile has the
  code but not yet the feature — see the matrix row below). Still owed: PR #40's
  wider real-time signal tier (`signal-queue`, `signal-cache` read-through,
  `/api/signals/drain` + `/live`) still has no mobile counterpart, and PR #46
  adds a fourth portal-only `lib/shared/` file (`holdfold-map.ts`), not portable
  as-is since mobile's Hold/Fold client targets a different backend with an
  incompatible verdict shape.

The blended **~63%** (down from ~66%) reflects the earlier de-drift batch
progress, minus PR #77's two effects: a new required cross-surface domain that
exists on one surface, and two more unadopted `lib/shared/` modules. The blended
number sat at ~66% from 2026-08-08 through PR #75 (a run of portal-only infra
PRs that moved neither denominator); PR #77 is the first since then to move it,
downward, because it is feature work rather than infra.

The historical ~66% reflected the four completed items of the original
`/sync-pr` de-drift batch (see `docs/sync-pr-large-scale-run.md`) plus a fifth,
follow-on item — adopting `signal-policy.ts`/`live-price.ts` — done once the
drift gate made "adopt before it drifts" enforceable. The drift-detection CI
gate now runs on **both** repos (mobile PR #33 added the mobile-side job;
portal PR #52 added the portal-side one), covering 8 shared-core files.
Remaining work (AI Council convergence decision, observability/backtest ports,
Hold/Fold backend unification) is backlog, not batch scope. The portal still
pulls ahead on the signal/Hold-Fold data plane; the risk lives in the gap
between the two denominators.

> ℹ️ **Portal PR fix(signals) (2026-08-31) assessed — portal-only bug fix, headline unchanged.** Repairs signal-card "Go Deeper", which had rendered every successful T1 council call as an error since the four-field migration ([[incident-2026-08-31-signals-go-deeper-contract-drift]]): `/api/council` returns `{ verdict, model, seat }` and `SignalsClient` still read `data.answer`. Adds one new `lib/shared/` module, **`councilErrors.ts`** (the `/api/council` error-code → sentence map, previously private to `HoldFoldClient`), and edits `lib/shared/prompts.ts` to drop prose tails that contradicted the structured-verdict instruction. Neither is mobile-reachable: `gcp3-mobile` has no `/api/council` caller and carries neither `prompts.ts` nor `councilErrors.ts` — the council remains the divergent flagship ([[entity-ai-council]]). Same shape as `universe-policy.ts` in PR #71: a new portal-only shared module is a *parity candidate* only if mobile ever grows a council surface, not a drift of an existing shared file. The **module count does move** — portal is now at **18** modules under `lib/shared/` against mobile's **5**, continuing the standing asymmetry recorded below — but the *blended headline* does not, exactly as PR #71 recorded for `universe-policy.ts`: feature-domain parity is untouched (no user-visible surface changed on mobile), and no existing single-source file drifted. `councilErrors.ts` is not portable today for a concrete reason rather than a stylistic one — mobile has no `/api/council` caller to show these sentences.

> ℹ️ **Portal PR #185 (2026-09-26) assessed — portal-only UI plus one new `lib/shared/` module, headline unchanged at ~62%.** The Hold/Fold live-analysis panel now renders the Fibonacci data the backend was already sending (nearest support/resistance, the levels nearest price, top confluence zones). The new **`lib/shared/fib-levels.ts`** types the real response shape and holds the pure ladder derivation. It is portable today, since it has no backend or storage dependency mobile lacks, but mobile's `clients/holdfold.ts` still declares `FibLevel { level, price }`, a field the backend never sends, and mobile has no Fibonacci surface at all. So this is a new portal-only shared module, a parity candidate rather than a drift of an existing file. Feature-domain parity is unchanged: Hold/Fold stays 🟡 Partial. See [[concept-sync-requirements]] for the port item.

> ℹ️ **Mobile PR fix/holdfold-fib-type (2026-09-26) assessed — mobile type fix only, headline unchanged at ~62%.** `clients/holdfold.ts` now declares the Fibonacci response the backend actually sends (`FibLevel { name, price, distance_pct, strength, type }`, `fib_confluence_zones`, `nearest_fib_support/resistance`), replacing `{ level, price }` whose `level` never arrived. Nothing in the mobile app reads these fields yet, so no behavior changed. Mobile and portal now agree on the *type*; the portal's `lib/shared/fib-levels.ts` (portal PR #185) is deliberately not copied into mobile until that PR merges, since the drift gate compares against the other repo's `main`. No denominator moves.

> ℹ️ **Portal PR #212 (2026-10-03) assessed — portal-only admin console, headline unchanged at ~62%.** Adds the pipelines console's category sections at `/dashboard/nulogdash/pipelines`: paper-trading accounts (per-slot latest run and NAV), GitHub Actions workflows, and Modal apps, all read from a new catalog (`lib/nulogdash-catalog.ts`) and a read-only paper status query (`lib/paper-status-db.ts`). Both are admin-only and render nothing a user sees. No `lib/shared/` module changed, so neither denominator moves and the drift gate is untouched. Mobile has no paper-trading console and no GHA or Modal surface, so the matrix row set is unchanged. The page is mobile-responsive as part of this PR (single-column cards under 600px, wrapped jump links, scrolling run table).

> ℹ️ **Portal PR #189 (2026-09-26) assessed — portal-only signal engine in shadow mode, headline unchanged at ~62%.** Lands [[entity-signal-engine]]: a pure TypeScript port of the canonical Fibonacci logic under `lib/engine/` with a golden-fixture parity suite, a `daily_bars` store, four `engine_*` tables, a nightly fetch-run-label workflow, a flagged ladder route, and the pure decision core of a paper `engine` account ([[decision-engine-shadow-mode-first]]). Three new `lib/shared/` modules (`engine-bars.ts`, `engine-ladder.ts`, `paper-engine-events.ts`) are portal-only: mobile has no bar store, no ticker universe and no engine, so they are parity candidates only if mobile ever grows a Fibonacci surface — not drift of an existing shared file, and none is in the drift gate's synced set. Feature-domain parity is unchanged because nothing user visible moved on either surface; the ladder route ships off. `engine-ladder.ts` reuses the portal's `FibSummary` shape, which mobile's type fix (see above) now agrees with, so a future mobile ladder would not need a new response contract. The portal's `lib/shared/` module count rises by three against mobile's unchanged five.

## Domain parity matrix

| Domain | Mobile | Portal | Shared module | Status |
|--------|--------|--------|---------------|--------|
| **Auth (Clerk)** | `@clerk/clerk-expo` | `@clerk/nextjs` | — (SDK differs by design) | ✅ Aligned — same provider + entitlement key |
| **Subscription/billing** | `subscription.ts`, `PaywallScreen`, `useSubscription` | `subscription.ts`, `stripe.ts`, `dashboard/billing`, `upgrade` ([[entity-billing]]) | `lib/subscription.ts` **byte-identical (mobile PR #29)**; portal-only tier overrides in `lib/subscription-admin.ts` + `lib/beta-testers.ts` | 🟡 Code synced, **effective tier diverges** — admins and beta testers are Pro on web, Free on mobile (2026-09-13) |
| **Retention** | `retention.ts`, `useStreak`, `TrialExpiryBanner` | `retention.ts`, `/api/retention` | `lib/retention.ts` **identical** | ✅ Synced |
| **Portfolio** | `portfolio.ts`, `PortfolioScreen`, `usePortfolio` | `portfolio.ts`, `/api/portfolio`, `dashboard/portfolio` | `lib/portfolio.ts` **identical**; the *score itself* is now portal-computed and served to both | 🟡 Partial — both surfaces work again (2026-09-11), but only web reads `X-Portfolio-Health-Source` ([[entity-portfolio-intelligence]] failure 5) |
| **SSE transport** | `shared/sse.ts` | `shared/sse.ts` | **identical** | ✅ Synced |
| **Signals / Digest** | `digest.ts`, `signalCard.ts`, `DigestScreen` | `digest.ts`, `signalCard.ts`, `/api/signals`, `dashboard/signals` | `digest.ts`, `signalCard.ts` **byte-identical (mobile PR #30 + portal PR #51)** | ✅ Synced — was 🟡 Partial (open-issue #6, resolved); portal-only signal data plane depth is a separate axis ([[entity-signal-data-plane]]) |
| **Signal cache / queue** | `signal-policy.ts` present, unconsumed | `signal-queue.ts`, `signal-policy.ts`, `signal_cache`, `/api/signals/drain` ([[decision-pending-signals-queue]]) | `signal-policy.ts` **byte-identical (mobile PR #32)** | 🟡 Partial — module shared, feature still portal-only |
| **Real-time price tier** | `live-price.ts` present, unconsumed | `live-price.ts`, `live-price-db.ts`, `live_prices`, `/api/signals/live` ([[entity-live-price-tier]]) | `live-price.ts` **byte-identical (mobile PR #32)** | 🟡 Partial — module shared, feature still portal-only |
| **Nu AI chat** | `nuai.ts`, `NuAIScreen`, `useNuAI` | `nuai.ts`, `/api/nuai`, `dashboard/nuai` | `nuai.ts` **diverged** | 🟡 Partial |
| **Hold/Fold** | `clients/holdfold.ts`, `HoldFoldScreen` — different backend, incompatible verdict shape | `/api/holdfold`, `dashboard/holdfold`, `holdfold-cache`, `/api/brief` (PR #46) | `lib/shared/holdfold-map.ts` in `lib/shared/` but portal-only (PR #46) | 🟡 Partial — portal has cache + shared mapper ([[entity-holdfold-cache]]) |
| **Daily Brief / Market Briefing** | `BriefingScreen` — live council prompt from `getMarketOverview()` + `getMacroPulse()` + `getSignals()` | `/api/brief` — one-shot LLM completion grounded on scoped market data + Hold/Fold verdicts (PR #46) | none | 🔴 Divergent — different data (mobile: full sections + macro; portal: brief-only + verdicts), different output shape (council prose vs. 4-sentence structured brief) |
| **Shared prefs** | `shared/prefs.ts` (SecureStore) | `shared/prefs.ts` (localStorage) | **byte-identical except the storage-backend seam** (confirmed, PR #50 assessment) | ✅ Aligned — same seam class as Auth SDK |
| **Shared signal filters** | `shared/signalFilters.ts` | `shared/signalFilters.ts` (PR #50) | **byte-identical except the import-path seam** (mobile's `@/` alias is unconfigured — separate bug, see `docs/findings-neon-and-stray-files.html`) | ✅ Synced — was 🟡 Partial (quote-style drift), reconciled by portal PR #50 |
| **Feedback** | `feedback.ts` | `/api/feedback`, `lib/feedback` | none | 🟡 Present both, unshared |
| **Push** | `pushNotifications.ts` | `/api/push` | none | 🟡 Present both, unshared |
| **Referral / share** | `shareSheet.ts` | `/api/referral`, `dashboard/share` | none | 🟡 Present both, unshared |
| **AI Council** | `clients/council.ts` composer → ai-text RAG backend | 6-seat OpenRouter deliberation, server-side ([[entity-ai-council]]) | none | 🔴 Divergent architectures |
| **Cookie consent / privacy rights** | — (mobile `analytics.ts`+`sentry.ts` run *without* a consent gate) | `ConsentBanner`+`ConsentPreferences` in root layout, `nu_consent` cookie, `/api/consent`, `/api/legal-consent`, `/api/privacy/{export,profile,delete}`, `consent_records`+`legal_consent_events` (PR #77) | `lib/shared/consent.ts`, `lib/shared/legal-consent.ts` — **portal-only so far, but portable now** (no backend/schema dep mobile lacks; only the prefs storage seam) | ⬅️ Portal-only — **required port**, not optional: GDPR/CPRA bind the mobile app too ([[concept-sync-requirements]] §new) |
| **Public council demo + share cards** | — | `/api/council/public`, `/api/og/verdict/[ticker]`, `/verdict/[ticker]` (PR #43) | none (reuses `lib/openrouter.ts`) | ⬅️ Portal-only, unauthenticated growth surface |
| **Backtest** | — | `/api/backtest`, `backtest.ts` ([[entity-backtest-engine]]) | — | ⬅️ Portal-only |
| **Watchlist store** | (folded into `usePortfolio`) | `watchlist-store.ts` | — | ⬅️ Portal-only |
| **Signal engine (Fibonacci, shadow)** | — | `lib/engine/`, `engine_*` tables, `/api/pipeline/engine-*`, flagged `/api/engine/[ticker]` ([[entity-signal-engine]]) | none — three portal-only shared modules | ⬅️ Portal-only |
| **Onboarding** | `OnboardingScreen` | — | — | ➡️ Mobile-only |
| **Analytics / Sentry** | `analytics.ts`, `sentry.ts` | — | — | ➡️ Mobile-only |
| **Schwab health** | `schwab-health.ts` | — | — | ➡️ Mobile-only |

Legend: ✅ synced · 🟡 partial · 🔴 divergent · ⬅️ portal-only · ➡️ mobile-only.

## Contradictions / tensions

> ⚠️ Contradiction: `lib/shared/` is meant to be the single source of truth, but
> `prefs.ts` and `signalFilters.ts` differ between repos *inside that very
> folder* on documented seams — and PR #46 added `holdfold-map.ts`, portal-only
> with no mobile counterpart. `signal-policy.ts` + `live-price.ts` (PR #40) were
> the same standing-drift-invitation pattern until mobile PR #32 adopted them
> verbatim, resolved by "claim the module before mobile grows its own copy," per
> [[concept-sync-requirements]]. `holdfold-map.ts` can't follow the same path —
> mobile would first need to switch its Hold/Fold backend and verdict schema to
> match portal's.

> ⚠️ Contradiction: mobile ships `analytics.ts` + `sentry.ts` (client tracking)
> with **no consent gate**, while the portal (PR #77) now blocks all
> non-necessary tracking until the user opts in and honors GPC/DNT. The two
> surfaces share one Clerk identity and one user base, so a user who opts out on
> the web is still tracked on the app. Until mobile adopts `lib/shared/consent.ts`
> and gates its analytics init (see [[concept-sync-requirements]] §"Cookie
> consent / privacy rights", priority #6), the *product* is non-compliant even
> though the portal in isolation is not.

> ⚠️ Contradiction: the mobile wiki's
> `gcp3-mobile/docs/wiki-mobile/concept-backend-is-source-of-truth.md`
> argues for one canonical adapter, yet `digest.ts` / `signalCard.ts` exist as two
> independently-evolved copies. Mobile's `overview.md` open-issue #6 flags exactly
> this divergence.

> ❓ Open question: the AI Council is the flagship feature and is the *least*
> synced — portal runs a self-contained 6-seat OpenRouter debate while mobile taps
> a RAG backend. Is convergence a goal, or are these deliberately different products
> (deep desktop deliberation vs. lightweight mobile tap-in)? Decision not recorded.

> ⚠️ **Portal PR #77 (2026-08-29) assessed — a cross-surface *obligation* domain lands web-only, plus two portal-only `lib/shared/` modules. Headline drops ~66% → ~63%.** Added cookie/tracking-consent infrastructure (`ConsentBanner` + `ConsentPreferences` in the root layout, the `nu_consent` first-party cookie via `POST /api/consent`, `consent_records` + `legal_consent_events` tables), a ToS/Privacy checkbox gating Clerk sign-up (`LegalConsentGate` → `/api/legal-consent`), and the data-subject-rights endpoints the privacy policy already promises (`/api/privacy/export|profile|delete`). Two things move the number. **First**, `lib/shared/consent.ts` and `lib/shared/legal-consent.ts` are new pure modules written to be mirrored but not yet ported — portal now carries **15** `lib/shared/` modules to mobile's **5**, the same standing-drift shape as `signal-policy.ts`/`live-price.ts` before mobile PR #32, and portable today (consent has no backend/schema dependency mobile lacks). **Second**, consent capture is a genuine cross-surface obligation — GDPR/CPRA bind the mobile app too — so it enters the feature-domain denominator as a real gap: mobile runs `analytics.ts` + `sentry.ts` with **no** consent gate, and portal is now the only surface that asks. See [[concept-sync-requirements]].

> ⚠️ **Portal PR #78 (2026-08-29) assessed — auth hardening + DSAR rights + analytics/attribution scaffolding, headline ~63% → ~62%.** Builds on PR #77's branch. Three parity-relevant facts. **First**, one new `lib/shared/` module — `attribution.ts`, the pure first-party acquisition model (`nu_attrib` cookie, UTM/gclid/fbclid/referrer, 90-day first-touch), written to be mirrored, and mobile PR #39 does exactly that. **Second**, the auth-hardening work is structurally portal-only and should stay that way: `middleware.ts` edge-matcher coverage and the `lib/http-auth.ts` timing-safe bearer compare guard server routes mobile does not have. (`lib/http-auth.ts` is deliberately pure-JS, not `node:crypto`: the Edge Middleware bundle cannot load `node:crypto`, and `next build` surfaced that as an Ecmascript error *while still exiting 0* — a build-passes-but-is-broken shape.) **Third and most consequential**: the data-subject-rights surface (`/api/privacy/{export,profile,delete,rectify}`, the `privacy_requests` statutory-clock ledger) and the analytics consent gate (`lib/analytics.ts`, no-ops unless `nu_consent.analytics` is true) are web-only. Combined with mobile's un-gated tracking, the shared-identity product now has a **second** compliance asymmetry: a user can exercise GDPR access/erasure/rectification on web but has no mechanism on mobile, against the same account — a feature-domain gap, so that denominator moves too. `docs/privacy-register.md` is the shared input both surfaces' policies should generate from.

> ℹ️ **Portal PR #79 (2026-08-29) assessed — portal-only revenue fix + docs, headline unchanged at ~62%.** Repaired a live production defect: `STRIPE_PRICE_ANNUAL` held a placeholder string and no annual price existed on the Stripe account at all, so every annual checkout returned HTTP 500 from the placeholder guard in `app/api/stripe/checkout/route.ts` — silently, since monthly worked and nothing alerts on it. Both plans were consolidated onto a single Stripe product, because Stripe's in-place subscription update with proration only works within one product; across two it degrades to cancel-and-resubscribe. The consequent price change ($79 → $79.99) invalidated hardcoded UI copy in four `app/` files, corrected in the same PR. **No `lib/shared/` module touched and no new one added**, so the single-source denominator holds at 15 portal / 5 mobile. Neither does the feature denominator move: mobile has no Stripe checkout surface of its own — it defers to the portal for billing — so there is no counterpart to drift from. Same portal-only shape as #59/#64/#65/#67/#70. The portable content is documentary, not code: `docs/stripe-price-consolidation.md` records that Stripe prices can never be deleted (only archived, `active:false`), that archiving does **not** migrate existing subscribers off a price, and that `vercel env add` silently refuses to overwrite an existing variable — all three are operational facts that bite either surface.

> ℹ️ **Portal PR #85 (2026-08-30) assessed — CI/scheduler infra + docs only, headline unchanged at ~62%.** Adds the monthly bear/bull **followed-tickers cohort** ([[concept-followed-tickers-tracking]]): `docs/tickers-followed.md`, `select-followed-tickers.yml` (monthly — freezes the app's 10 strongest bearish + 10 strongest bullish signals from `/api/signals/top`), and `track-followed-tickers.yml` (weekday daily — scores the 20 through backtest + signal + council). Same portal-only shape as #59/#64/#65/#67/#70/#74: both workflows are orchestration shipped ahead of their `/api/pipeline/*` routes, touch no `lib/`, `lib/shared/`, or `app/` code, and mobile has no server-side cron layer, ticker universe, or backtest engine to compare against. Neither denominator moves — portal stays at 15 shared modules / mobile 5. The one portable idea is documentary: the *monthly-cohort-not-rolling-watchlist* design (freeze a call so it can be checked against reality; keep a flipped thesis rather than pruning it) — a data-methodology principle worth carrying if mobile ever grows its own signal-tracking surface, not shared code.

> ℹ️ **Portal PR #88 (2026-08-31) assessed — followed-tickers eval-harness backend, headline unchanged at ~62%.** Lands follow-up items 1–8 of `docs/tickers-followed.md` behind the PR #85 workflows: the 3-table schema (`followed_ticker_picks`/`_observations`/`_scores`), the three `/api/pipeline/followed-tickers*` routes (monthly select, daily observer + horizon resolution, weekly gold-gated judge), the pure outcome math (`lib/eval-scoring.ts` — per-horizon dead-band, n<30 suppression, four baselines), the judge rubric + gold-set gate (`lib/eval-judge.ts`), the store access + doc-section rewriter (`lib/followed-tickers-db.ts` / `lib/followed-tickers-render.ts`), and pure cohort selection (`lib/shared/followed-tickers-policy.ts`). Same portal-only shape as #85: none of it is mobile-reachable — mobile has no ticker universe, no council-grounding path, no backtest engine, and no server-side cron. `lib/shared/followed-tickers-policy.ts` is a *new* `lib/shared/` module but a portal-only one with no mobile counterpart or candidate, exactly like `universe-policy.ts` (PR #71) and `analyze-policy.ts` (PR #56) before it — the single-source denominator is unchanged (15 portal / 5 mobile), and the feature denominator does not move either. Portable content is methodology only: outcome-vs-reasoning as separate axes, the n<30 publish floor, baseline-relative scoring.

> ℹ️ **Portal PR #89 (2026-08-31) assessed — portal-only billing repair, headline unchanged at ~62%.** A live-account audit of [[entity-billing]] found checkout broken on *both* plans, not just annual. `STRIPE_PRICE_ANNUAL` still held the literal `price_annual_placeholder` — the same defect **portal PR #79 recorded as repaired ten days earlier**, which is the finding worth carrying forward: #79 fixed the code path and the docs but the value never reached `.env.local`, so the repair was invisible to the running app and no test caught it. `STRIPE_PRICE_MONTHLY` was worse and undocumented — it pointed at an `active: false` archived $10.00 price, so the monthly plan had been unpurchasable too. Both now point at live active IDs sharing the `NuWrrrld_Monthly` product ($9.99/mo, $79.99/yr), which matches the "Save 33%" copy already hardcoded across `app/pricing` and `app/dashboard/{upgrade,billing}` — the UI was correct and only the environment was stale. Separately, the account's **only** live webhook endpoint targets the `gcp3-backend` Cloud Run service, not the portal: nothing is registered for `/api/webhooks/stripe`, so the long-missing `STRIPE_WEBHOOK_SECRET` was never the real blocker — no events were reaching the portal at all, and the existing endpoint omits `customer.subscription.created`, which the portal's handler switches on. `scripts/create-stripe-webhook.sh` provisions the endpoint and captures the once-shown `whsec_…` directly into `.env.local`. **Parity impact: none.** `lib/subscription.ts` is untouched and stays byte-identical; the changed surface is portal-only env wiring and provisioning tooling. Mobile reads entitlement through the same Clerk identity and has no Stripe price IDs or webhook endpoint of its own, so neither denominator moves. The transferable lesson is a process one, not a code one: **a price ID marked "fixed" in a doc is not fixed until the deployed environment holds it** — worth checking against mobile's own store-billing config, which has never been audited this way.

> ℹ️ **Portal PR #97 (2026-09-02) assessed — portal-only AI Council infrastructure, headline unchanged at ~62%.** Same shape as PR #75: fixes to `lib/openrouter.ts` ([[entity-openrouter-client]] failures #8 and #9 — a rotted `SEAT_MODELS.QUANT` id, and `runSeat` accepting an HTTP 200 with an empty completion as a successful answer) plus a landing-page change to `/api/council/sample` (the unauthenticated `#council` demo now simulates a $10,000 MOO position instead of a bare SPY prompt). `lib/openrouter.ts` is portal-only — mobile's council talks to gcp3, not OpenRouter directly ([[entity-ai-council]] "Where used") — so there is nothing to port, no `lib/shared/` module is touched, and the landing sample is a portal-only marketing surface with no mobile screen rendering it. Neither denominator moves. The transferable content is the same *class* of finding PR #75 recorded: a fallback chain's habit of degrading silently (an empty completion looks identical to a real answer; a 404'd primary looks identical to the fallback chain working as designed) means the fix that resolved failure #5 a month ago did not prevent its recurrence as failure #8 — the weekly `refresh-free-models.mjs` audit exists but nothing runs it on a schedule, an open item still unfixed.

> ⚠️ **Cross-wiki drift (pre-existing, noted 2026-08-31 during PR #88 ingest):** this wiki's headline sits at **~62%** (portal PRs #77/#78/#79 dropped it from ~66% via the web-only DSAR/consent asymmetry); `gcp3-mobile/docs/wiki-mobile/concept-mobile-web-parity.md` still reads **~66%** (last recomputed 2026-08-08). The two need re-mirroring — a `wiki-mobile` change, out of scope for this portal PR, tracked here so it is not lost.

> ⚠️ **Portal PR #101 (2026-09-03) assessed — signal-engine three-phase plan, code-only Phases 1–3. Headline unchanged at ~62%; one *synced* shared module drifts.** Lands the code slice of `docs/signal-engine-three-phase-plan.md` on [[entity-ticker-universe-pipeline]]: loud failure alerting + an out-of-writer freshness check (`signal-freshness-check.yml`, `GET ?meta=freshness`), Alpaca `next_page_token` pagination in `hydrate-local.mjs`, `lib/shared/hydration-constants.json` as the single source for the hydration constants, `BRK-B`→`BRK.B` symbology normalization at ingest, an `isCryptoShaped()` reject at the `PUT` registration route, and a real `dataQuality` (`completeness × barQuality(frameStats)`) in `lib/shared/card-policy.ts`. **`card-policy.ts` and `hydration-constants.*` are portal-only** — mobile has no ticker universe, hydration lane, or card ranking — so they are not parity candidates, same shape as `universe-policy.ts` (#71). **The drift is in `lib/shared/signal-policy.ts`**, which mobile adopted *verbatim* (mobile PR #32) and which the drift gate keeps byte-identical: this PR adds `isCryptoShaped()` to it. The function has no mobile caller (mobile has no registration route), but the module is single-sourced, so mobile must either port the addition to restore byte-identity or the two copies drift. Feature-domain parity is untouched — no user-visible mobile surface changed — so the blended headline holds, exactly as PR #71/#88 recorded for portal-only shared additions; the difference here is that the file itself was already in the synced set. Portal is now at **~19** `lib/shared/` modules to mobile's **5**. Tracked in [[concept-sync-requirements]].

> ✅ **Mobile PR #43, gcp-expo1 (2026-09-04) — closes the drift PR #101 opened, same day.** Ports `isCryptoShaped()` verbatim into mobile's `lib/shared/signal-policy.ts`, restoring byte-identity (confirmed by diff, not just by intent). No mobile caller exists — mobile has no ticker-registration route — so this is a pure drift-gate-holding port, the same shape mobile PR #32 established for this file originally. Verified with a clean `tsc --noEmit` rather than a mirrored test, since `gcp3-mobile`/`gcp-expo1` has no test runner configured at all (no vitest/jest, no `test` script) — the portal's `__tests__/signal-policy-crypto.test.ts` was deliberately not copied over, as it would have been dead code. Neither denominator moves; this restores existing single-source parity rather than extending it.
> ℹ️ **Portal PR #108 (2026-09-04) assessed — landing-page-only fix, headline unchanged at ~62%.** The signed-out landing mockup fetched a live `/market-overview` MCP response and re-keyed it by symbol for the S&P/QQQ/DIA/IWM mini-grid — the same unscoped, ~16s-class endpoint PR #46 found costing `/api/brief` its timeout. Pre-signup, that fetch regularly returned nothing useful, so the mockup showed a loading/empty state instead of a snapshot. Replaced with static, labeled sample data ("Sample data — illustrative only"); removes `indexBySymbol()` and the market-overview fetch from `fetchLandingData()` entirely. **No `lib/shared/` module touched, no mobile counterpart** — this is the signed-out marketing page, not a screen mobile has; mobile's own `getMarketOverview()` unscoped-fetch cost (noted in [[concept-sync-requirements]] §2) is unaffected and still open. Neither denominator moves.
> ℹ️ **Portal PR #113 (2026-09-06) assessed — landing-page CSS only, headline unchanged at ~62%.** Three contrast defects on the signed-out landing: the `--dim` token measured 4.12:1 on `--bg` (under the 4.5:1 AA floor) across all ten of its consumers; the [[entity-ai-council]] scroll-debate's seat labels used that token *multiplied by* the reveal opacity, compositing to 2.00:1; and the component's `prefers-reduced-motion` reset never applied, because a media query adds no specificity and its two-class selector lost to the three-class `.is-revealed` rule — pinning every line dim for reduced-motion users permanently. See [[concept-composited-contrast]]. **No `lib/shared/` module touched and no mobile counterpart exists**: this is the signed-out marketing page, and React Native has no CSS cascade, no `@media` queries, and no `--dim` token to share. Same shape as portal PR #108 and the PR #42/#43 landing revamps before it — neither denominator moves.
> ℹ️ **Portal PR #118 (2026-09-10) assessed — admin/test tooling only, headline unchanged at ~62%.** Repairs [[entity-nulogdash]]'s inventory (13 routes had no `FEATURE_META` entry, so a cookieless sweep scored them `fail` instead of `blocked` — six of them because Clerk answers an unauthenticated request to a proxy-matched API route with `404` rather than `401`), and adds `e2e/frontend/nulogdash-admin.spec.ts` to [[entity-playwright-e2e]]. **No `lib/shared/` module touched and none added; no `app/` behavior changed** — the only source edits are a build-time inventory script and a new read-only test spec. Mobile has no admin console, no feature-sweep inventory, and (still) no test runner configured at all, so there is nothing to port and no gap created. Same shape as PR #64, which added the Playwright suite itself, and PRs #59/#74's scheduler tooling: portal-only, neither denominator moves. The transferable piece is a *principle* rather than code — a pure gate function extracted for testability is testable without its caller, so unit coverage proves the predicate correct while saying nothing about whether it is reached ([[concept-test-strategy]]) — which would apply to any mobile auth gate, but mobile has no equivalent surface today.

> ℹ️ **Portal PR #211 (2026-10-02) assessed — portal-only fixes, headline unchanged.** Switches `/api/brief` and `/api/nuai` to the checked model fallback, repoints dead free-model ids in `lib/openrouter.ts`, and fixes `/api/analyze` timeout plus the holdfold trade-plan field mapping. No `lib/shared/` module touched, so single-source parity is unchanged, and no feature domain is added or removed. Mobile has its own AI-call path and no `/api/analyze` consumer, so nothing to port; the dead-id audit lesson is already captured in [[entity-openrouter-client]].

> ℹ️ **Portal PR #213 (2026-10-03) assessed — portal-only paper-trading policy, headline unchanged at ~62%.** Policy v4 gives each of the six trading council seats a holdings floor of 15–20 names, filled from a persona starter book (`lib/shared/paper-core-books.ts`), plus a `fillHoldingsFloor` pass in `lib/shared/paper-engine-core.ts` and a 7-day stop cooldown in `lib/paper-db.ts`. **One new `lib/shared/` module (`paper-core-books.ts`) and two edited (`paper-engine-core.ts`, `paper-policy.ts`), all portal-only.** Mobile has no paper-trading code at all (`paper-policy`, `paper_accounts` and `PAPER_POLICY` are absent from `gcp3-mobile`), so there is no drift and no counterpart to port. Feature-domain parity is unchanged: the paper dashboard is still a portal surface and nothing user-visible moved on mobile. Same shape as portal PR #189 and the paper-engine PR #204 before it — neither denominator moves.

## Where it appears

- Shared backbone: `lib/shared/` in both repos (only `sse.ts` is truly shared today)
- Identical logic modules: `lib/subscription.ts`, `lib/retention.ts`, `lib/portfolio.ts`
- The `nuwrrrld-fullstack` skill exists specifically to single-source cross-surface
  business logic and keep Clerk parity — the mechanism this page measures.

> ✅ **Portal portfolio-health local fallback (2026-09-11) assessed — headline
> unchanged at ~62%, and it is the most interesting *unchanged* number on this
> page.** The portal stopped waiting on gcp3's never-deployed
> `/api/portfolio/health` and now scores watchlists from `ticker_cards`
> ([[decision-local-portfolio-scoring-over-upstream-wait]]). Because
> `gcp3-mobile`'s `lib/usePortfolio.ts` calls the **portal's** route rather
> than gcp3 directly, mobile's Portfolio tab went from permanently dead to
> working **with zero mobile commits** — the single clearest payoff this page
> has recorded for the portal owning a contract instead of both surfaces
> calling a third party. Neither denominator moves: no new shared module, no
> new mobile surface, no domain gained or lost.
>
> But the row above moved from ✅ to 🟡, and the reason is worth stating
> because it inverts this page's usual failure mode. The two surfaces did not
> drift in *code* — `lib/portfolio.ts` is still byte-identical and neither
> repo's copy changed. They drifted in **what the user is told**: the response
> now carries `X-Portfolio-Health-Source: upstream|local`, web renders a
> provenance line from it, and mobile silently ignores a header it does not
> know exists. A locally-computed score therefore reads as a backend score on
> mobile.
>
> **The lesson for the drift gate: byte-identity does not catch this class.**
> Every drift this page has tracked was a shared `lib/shared/` file diverging,
> which CI can see. Here the divergence is a *new response field one client
> consumes and the other doesn't* — invisible to `shared-drift-check`,
> invisible to both test suites, and introduced by a change that touched no
> shared file. Adding a response header is a cross-surface contract change even
> when no shared module moves. Tracked as item in [[concept-sync-requirements]];
> the mobile fix is a three-line read in `usePortfolio.ts` plus a label in
> `PortfolioScreen.tsx`.
>
> Mirrored 2026-09-11 into `gcp3-mobile/docs/wiki-mobile/concept-mobile-web-parity.md`
> and `concept-sync-requirements.md` (mobile PR #45) — `usePortfolio.ts`
> already calls the portal's health route, so it gets the fix for free; a new
> "response-contract parity" gap class was filed there for the unread headers.

> ℹ️ **Portal, 2026-09-11 assessed — headline unchanged at ~62%, but a second
> provenance header now exists and mobile reads neither.**
> [[decision-local-signal-chat-over-missing-gcp3-agent]] makes the portal the owner
> of per-ticker signal chat, exactly as PR-time portfolio health made it the owner
> of the health score — and it emits `X-Signal-Chat-Source: upstream | local` on the
> same pattern as `X-Portfolio-Health-Source`.
>
> **Parity effect is asymmetric and worth naming precisely.** If mobile calls the
> portal's `/api/signals/{ticker}/chat`, its per-ticker chat went from permanently
> broken to working with **no mobile change** — the same free fix portfolio health
> delivered, and the recurring payoff of the portal owning a contract. What mobile
> does *not* get is the label: it now ignores two provenance headers instead of one,
> so a locally-answered reply is indistinguishable from a gcp3-agent one on that
> surface.
>
> This is the same blind spot the portfolio-health entry above closes with: the
> divergence is a *new response header one client consumes and the other doesn't*,
> which `shared-drift-check` cannot see because no `lib/shared/` module moved.
> **Two instances make it a pattern, not an incident** — the drift gate needs a
> notion of response-contract parity, not just file identity. Tracked in
> [[concept-sync-requirements]].
>
> Neither denominator moves: no `lib/shared/` module was touched, and
> `lib/signal-chat-local.ts` is portal-only with no mobile counterpart (same
> starting state `analyze-policy.ts` is still in).
>
> Mirrored 2026-09-11 alongside the portfolio-health entry above (same mobile PR).
> No mobile caller of `/api/signals/{ticker}/chat` exists yet, so this one has no
> free-fix effect — only the same unread-header gap, folded into the one entry.

> ⚠️ **Portal beta-tester Pro allowlist (2026-09-13) assessed — headline
> unchanged at ~62%, and the third instance of the blind spot the two entries
> above name.** `lib/beta-testers.ts` resolves an allowlisted Clerk
> primary-verified address to `pro` inside `resolveTier()`, so beta testers
> exercise every Pro feature without a Stripe subscription
> ([[entity-billing]]). Neither denominator moves: no `lib/shared/` module was
> touched, none was added, and `lib/subscription.ts` is still byte-identical
> across repos — the override deliberately lives in portal-only
> `lib/subscription-admin.ts`, the same placement `shared-drift-check` forced
> on PR #119's admin override.
>
> **The matrix row still moved ✅ → 🟡, and the reason is the pattern this page
> has now recorded three times.** The surfaces did not drift in code; they
> drifted in *outcome*. Mobile computes its own tier from
> `lib/subscription.ts` + Clerk metadata and knows nothing about either
> override list, so the same signed-in beta tester is **Pro on web and Free on
> mobile** — an entitlement asymmetry no file-identity check can see, because
> the divergence is in a portal-only file that is *supposed* to be portal-only.
> Structurally identical to the unread `X-Portfolio-Health-Source` and
> `X-Signal-Chat-Source` headers above: a portal-side contract extension mobile
> does not consume. Note that PR #119 introduced this asymmetry for admins and
> was never ingested here — this entry backfills that row too.
>
> **Not a free fix, unlike portfolio health.** Where mobile calls a portal
> *route*, portal-owned logic reaches mobile for free; tier resolution is not a
> route, so mobile gets nothing until it either ports an override module or
> calls a portal endpoint for its effective tier. `GET /api/stripe/subscription`
> already returns `parseSubscriptionMetadataWithAdmin()`'s output — the
> override-aware tier — which makes "mobile reads the portal's tier instead of
> deriving its own" the cheaper of the two paths. Tracked in
> [[concept-sync-requirements]].

> ℹ️ **Portal PR feat(watchlist): CSV import (2026-10-08) assessed — portal-only feature, headline unchanged at ~62%.** Adds a bulk watchlist import: the browser parses the CSV and posts a ticker array to `POST /api/portfolio/watchlist/import`, which re-validates it server-side (see [[entity-portfolio-intelligence]]). Touches no existing `lib/shared/` module and adds none — `lib/watchlist-import.ts` and `lib/watchlist-csv.ts` are portal-only, and the store/queue additions sit in portal-only files. Mobile's `usePortfolio` watchlist has no bulk path and no server counterpart, so this is a one-surface feature in the watchlist domain; the domain row stays "partial" and neither denominator moves. Parity candidate only if mobile wants CSV import — it would call the portal endpoint rather than port the validation. The mobile wiki mirror of this entry is still owed (separate repo, separate PR).

## See also

- [[concept-sync-requirements]] — the checklist to raise the number
- [[decision-local-signal-chat-over-missing-gcp3-agent]] — the second portal-owned contract, and the second unread provenance header
- [[entity-signal-data-plane]] · [[entity-holdfold-cache]] · [[entity-portfolio-intelligence]] · [[entity-backtest-engine]] · [[entity-billing]]
- [[entity-ai-council]] — the divergent flagship
- [[incident-2026-07-27-stripe-checkout-invalid-header]] — the PR #45 incident that introduced the `lib/subscription.ts` drift
- [[entity-openrouter-client]] — PR #46's account-wide free-tier quota finding, relevant to any future council-based mobile brief work
- `gcp3-mobile/docs/wiki-mobile/overview.md` — open-issue #6 (adapter divergence)
- `gcp3-mobile/docs/wiki-mobile/concept-backend-is-source-of-truth.md`

**PR #375 (2026-11-14), scoped assessment.** Four se1 rows are now web-only: A2, A3, B2 and G3. The shared logic they call (`lib/shared/se1/ask.ts`, `dossiers.ts`, `explain.ts`) is not copied to `gcp3-mobile` and is not in the shared-drift gate. The historical headline and domain matrix are unchanged. This is not a fresh parity audit. Mobile port of these rows is still open, and the ledger lists it as `planned`.

> ℹ️ **PR #413 (2026-11-20), scoped assessment.** Adds six portal-only `lib/shared/se1/bar-only-batch-0{1..6}.ts` modules carrying 36 S26 bar-only scans ([[concept-se1-bar-only-scan-batches]]). `gcp3-mobile` has no `lib/shared/se1/` directory, so none of these modules is in the shared-drift gate. No user-visible surface changed on either side. The historical headline and domain matrix are unchanged. This is not a fresh parity audit. No mobile port is queued.

**2026-12-30, signals page 10x PR (portal):** this PR adds server and pipeline code and behind-flag page panels. No shared module, no mobile feature and no parity-matrix row changed. The historical ~62% blended headline, the ≈76% feature-domain and ≈40% single-source figures all stay unchanged. No percentages recomputed. See [[concept-signals-page-10x]].

<!-- model-stamp: Claude Haiku 5.5 (claude-haiku-5-5) | session 01Sh4FFY | 2026-12-30 | editor -->
