---
date: 2026-10-12
type: concept
tags: [sync, parity, requirements, roadmap, mobile, web, shared]
sources: [../../lib, ../../lib/shared, gcp3-mobile/lib, gcp3-mobile/screens, ../../app/dashboard/page.tsx, ../../app/page.tsx]
---

# Concept — What Each Surface Needs to Sync

## Portal PR #515 — control accounting evidence

No mobile port is owed for the portal's dated synthetic allocation tests.
Any future consumer of these control returns must preserve the distinction
between price-only results and total returns: distributions are excluded and
split reconciliation remains unimplemented. See [[entity-paper-portfolios]]
and [[concept-mobile-web-parity]]; current parity denominators do not change.

## Portal PR #415 — Nulogdash quality evidence

The versioned quality evaluator and report reader are portal admin tooling;
they do not alter a mobile client, shared business logic, or a user-facing
cross-surface contract. No mobile port or shared-module de-drift task is owed.
The operational/job, useful-workload, and measured-quality distinction is
portal-local. Reassess if a mobile surface begins consuming the same evidence
artifact or evaluator.

## Portal PRs #400/#401 — LangSmith Council diagnostics

No mobile port or shared-module change is owed for this portal-only trace and
synthetic evaluation tooling. Keep LangSmith credentials on the server and do
not add the SDK to a client bundle. The feature-domain matrix, code-identical
module set, and historical headline remain unchanged. Reassess only if mobile
starts sending Council requests through this portal path or adopts a shared
server-side tracing contract.

## Portal PR #378 — Judge simulation

The deterministic rubric approximation lives in portal-only `lib/judge-sim.ts`
and is not wired to storage, an API, or a client surface. No mobile port,
shared-module promotion, or cross-surface contract is introduced by this
change. The parity matrix and historical headline remain as recorded; this is
a scoped assessment, not a fresh audit. See
[[concept-followed-tickers-tracking]] for the simulator's separation from real
Judge grades and backtests.

## Portal PR #346 se1 evidence surfaces - November 9, 2026

Before calling se1 cross-surface, compare the mobile copies of `lib/shared/se1-catalog.ts`, `lib/shared/se1-dossier.ts` and `lib/shared/ai-features.ts` against the exact landed portal versions; mobile availability and current drift coverage remain unverified. If a mobile port is chosen, preserve E0/spec-only labels, missing-provenance failure, unbuilt-feed markers and logic-only feature status. Test both surfaces before adding these modules to the shared drift gate. Public scan pages exist on web; no live results or new mobile parity percentage is claimed. #347 is the stacked provenance/status fix and must follow #346. See [[concept-se1-evidence-surfaces]] and [[concept-mobile-web-parity]].

## PR #316 — dark-launch flags, no port yet

[[decision-dark-launch-flags]] hides five wrong-number surfaces on the portal only. Mobile needs one check, not a port: confirm whether the mobile app shows track-record hit rates, paper benchmark figures, holdfold movers or a news-inclusive confluence score from the same data. If it does, the same figures are wrong there too and need an equivalent hide. This stays open until that check is done.

## PR #292 infrastructure scope — 2026-10-15

The new pipeline Terraform foundation and deployment status are operational work described by [[entity-new-pipeline-infrastructure]]. They add no mobile port or shared-module de-drift requirement. Feature parity remains at the historical ~62% headline; the existing domain matrix is unchanged. A later API or user-facing pipeline feature will need a separate parity assessment.
## Portal PR #304 — grounding recovery integrity

The workflow now reports a failed run when live extraction calls fail, so
partial output cannot be mistaken for complete recovery. This is portal
pipeline operations; it adds no mobile port, shared-code change, or cross-
surface contract. Independent Claude review and a truthful scheduled run remain
pending. No sync requirement or historical ~62% headline changes.


Companion page: [[concept-mobile-web-parity]] — the historical ~62% measurement this
page is a plan to raise. Mobile mirror:
`gcp3-mobile/docs/wiki-mobile/concept-sync-requirements.md`.

## PR #293 — portal schedule consolidation

The portal's daily observer now has one 16:30 America/New_York schedule in
place of the EST/EDT pair. Its close and calendar gates remain. This is a
portal operations change, so it adds no mobile port or shared-code sync task.

Four local-time schedules replace eight UTC entries while preserving the four
paper-trading slots. This portal operations change creates no mobile port or
shared-code sync requirement. Scheduled end-to-end behavior remains to be
verified after the existing credential and seed blockers are cleared.

## PR #291 and homebase PR #8 — cloud credential preflight

The manual [[entity-gcp-credential-preflight]] verifies existing provider
credentials from GCP without changing client behavior or a shared module.
There is no mobile port or de-drift task. Its open work is infrastructure:
run scheduled ingestion without a shared Alpaca rate budget (removed; see
[[decision-no-shared-alpaca-budget]]). The ~62%
client-parity headline and domain requirements below are unchanged.

## Drift-gate coverage — 2026-10-14

De-drift enforcement now runs in both directions for attribution, consent, legal-consent and retention: the portal gate gates the same files as mobile's. `lib/portfolio.ts` joined the gate later the same day (13 gated) once mobile PR #53 made it byte-identical, closing the "claimed identical but never gated" gap. Remaining gate work: `lib/nuai.ts` stays out until the divergence is resolved. No requirement percentages changed (~62% headline stands).

## Portal PR #271 — CI alerting, no client port

The open PR layers recovery closure and optional ntfy onto portal deduplication
PR #265. It changes workflow operations, not shared app logic or either client.
No new mobile port is required. Merge the base first, then validate deployed
issue permissions and optional delivery; conservative issue-age checks can defer
recovery until a later eligible successful run. Historical feature parity is
unchanged and has not been re-audited for this infrastructure-only change.

## The pattern

**2026-10-12 portal slowness assessment:** portal `app/dashboard/page.tsx` now requests `/market-overview?sections=brief`, and `app/page.tsx` bounds its optional council sample fetch at 5 seconds. No feature domain or shared module is added, removed, or edited; no interactive council budget changes. For this change, the existing domain matrix and recorded feature-domain ≈76%, code-identical ≈40%, blended ~62% figures remain unchanged. This is a scoped change assessment, not a fresh audit of all shared modules. Mobile’s existing full-overview briefing and council implementation remain separate; no new mobile port or de-drift item is introduced.

Closing the parity gap is not one project — it is three distinct kinds of work,
each with a different owner and risk profile:

1. **De-drift** existing duplicated modules (make "shared" actually shared).
2. **Port** features that exist on only one surface to the other (or record a
   decision that they intentionally stay single-surface).
3. **Converge** the one architecturally divergent domain (the AI Council) or
   formally split it.

Everything below is framed as: *what has to be true for the domain to count as
synced.*

## 1. De-drift — promote to a real single source

These modules are duplicated by filename but have drifted. The target end-state is
one copy in `lib/shared/`, imported by both repos (via a shared package, git
subtree, or the `nuwrrrld-fullstack` skill's single-sourcing workflow).

| Module | What's needed |
|--------|---------------|
| ~~`lib/subscription.ts`~~ | **Done — mobile PR #29 (2026-08-07), gcp-expo1.** Mobile ported `parseSubscriptionMetadata()` verbatim; both copies confirmed byte-identical. Single-surface fix (mobile-only PR — portal needed no change). See [[entity-billing]] and [[incident-2026-07-27-stripe-checkout-invalid-header]]. |
| ~~`lib/shared/prefs.ts`~~ | **Done — portal PR #50 (2026-08-07).** Confirmed to differ only on the intended localStorage/SecureStore storage-backend seam; reclassified ✅ Aligned rather than edited. |
| ~~`lib/shared/signalFilters.ts`~~ | **Done — portal PR #50 (2026-08-07).** Quote-style drift reconciled to mobile's single-quote convention; only the `@/lib/digest` vs `../digest` import-path seam remains, tracked by the drift gate. |
| ~~`lib/shared/signal-policy.ts`~~ | **Re-synced — mobile PR #43, gcp-expo1 (2026-09-04).** Re-drifted by portal PR #101 (`isCryptoShaped()`, Phase 2.4 of the signal-engine plan); ported verbatim to mobile the same day. Byte-identical again, confirmed by diff. Mobile has no caller (no registration route) — the port exists solely to hold the shared-drift gate, same shape as prior signal-policy.ts re-syncs. |
| ~~`lib/shared/live-price.ts`~~ | **Done — mobile PR #32 (2026-08-08).** Adopted verbatim (pure live-price row/batch parsing). Byte-identical, tracked by the drift gate. Mobile doesn't call `/api/signals/live` yet — see §2's Real-time price tier row. |
| `lib/shared/holdfold-map.ts` | New (PR #46), portal-only. Pure `/signals`→verdict mapper. **Not a drop-in share** — mobile's `clients/holdfold.ts` targets a different backend (`EXPO_PUBLIC_HOLDFOLD_BACKEND_URL`) with a different verdict schema entirely (`symbol`/`risk_level`/`volatility_regime`/`atr` vs. this module's `ticker`/`confidenceLabel`/`bias`/`adx`). De-drifting this one requires a backend-unification decision first, not just a port. |
| `lib/shared/fib-levels.ts` | New (portal PR #185), portal-only. Types the holdfold Fibonacci response and derives the ladder rows. Portable as-is, but mobile's `clients/holdfold.ts` declares `FibLevel { level, price }` (`level` never arrives): first fix that type to `{ name, price, distance_pct, strength, type }`, then adopt the module if mobile grows a Fibonacci surface. Do it via `/syncpr` so both wikis update together. |
| ~~`lib/digest.ts`~~ | **Re-synced — portal PR #66 + mobile PR #36 (2026-08-18)**, after the per-symbol `updated` staleness fix landed portal-first and drifted for part of one day; see [[concept-mobile-web-parity]]. Originally: **logic done — mobile PR #30 + portal PR #51 (2026-08-07).** Fixed a real ticker-precedence bug (portal's code contradicted its own comment) and ported `dataQualityScore` to mobile; both copies confirmed byte-identical. Still open: physically moving the file into `lib/shared/` (currently reconciled in place at `lib/digest.ts` in both repos) — a bigger, lower-priority restructuring with broad import fallout, not required for parity. |
| ~~`lib/signalCard.ts`~~ | **Logic done — same PRs.** Portal adopted mobile's `encodeURIComponent(signal.id)`; mobile adopted portal's `_baseAppUrl` unused-param convention. Move to `lib/shared/` still open, same as `digest.ts`. |
| `lib/nuai.ts` | Reconcile chat contract (token budget, refusal guardrails, prompt-chip grounding). Portal drives `/api/nuai`; ensure the request/response types match mobile's `useNuAI`. |

**Definition of done:** each file exists once in `lib/shared/`, is byte-identical
as consumed by both repos, and CI fails if the two copies drift (a checksum/diff
gate).

> ✅ **Done — mobile PR #31 + portal PR #52 (2026-08-08).** `scripts/check-shared-drift.mjs`
> (identical in both repos) + a CI job in each that checks out the sibling repo
> and diffs `lib/shared/sse.ts`, `lib/digest.ts`, `lib/signalCard.ts`,
> `lib/subscription.ts` (must be byte-identical) and `lib/shared/prefs.ts` /
> `lib/shared/signalFilters.ts` (must differ only by the documented seam).
> Answers the open contradiction below: "shared" now means "CI-enforced
> identical," not "manually kept in sync."

> ⚠️ **Known limitation — the gate is circular (found 2026-08-18, portal PR
> #66/#67 + mobile PR #36).** Each repo's `shared-drift-check` checks out the
> *sibling's default branch*, so a change to a gated file can only ever be
> green on one side at a time: the first PR to carry it fails against the
> other repo's not-yet-updated `main`, and the mirror PR fails symmetrically.
> Neither can go green first. The working procedure is to open both PRs, merge
> the one whose repo the change originated in while its drift job is still red
> (the failure is expected and its content should be *read* to confirm it names
> only the intended file), then re-run the sibling's job, which now passes.
> Skipping the read is how an unrelated drift would ride along unnoticed —
> the gate's failure text is the check, not its exit code.

## 2. Port — one-surface features

### Portal has, mobile lacks
| Feature | To sync mobile needs… |
|---------|----------------------|
| **Backtest** ([[entity-backtest-engine]]) | A mobile screen + a `clients/` call hitting `/api/backtest/[symbol]`. Or a decision that backtest stays web-only (heavier UI, desktop-first). |
| **Watchlist store** (`watchlist-store.ts`) | Confirm mobile's `usePortfolio` watchlist and portal's `watchlist-store.ts` agree on shape and persistence; ideally share the store logic. Note: portal's watchlist-add now **enqueues a signal refresh** (PR #40) — mobile's does not. Portal also has a bulk CSV import (`watchlist/import`, portal-only; mobile would call the endpoint, not port the validation). |
| **Portfolio health provenance** ([[entity-portfolio-intelligence]] failure 5) | Read `X-Portfolio-Health-Source` in `lib/usePortfolio.ts` and render a "computed by the portal signal engine" line in `PortfolioScreen.tsx`, matching web's `.port-health-source`. Cheap (a header read + a label) and **higher priority than its size suggests**: mobile currently presents a portal-computed score as though it came from the documented backend. New 2026-09-11 — and the first item on this list where the two surfaces diverge on *what the user is told* rather than on code, so `shared-drift-check` cannot see it. Adding a response field one client reads is a cross-surface contract change even when no `lib/shared/` file moves. |
| **Effective-tier overrides** ([[entity-billing]]) | Mobile derives tier from its own `lib/subscription.ts` + Clerk metadata, so it never sees the portal's `resolveTier()` overrides — an allowlisted admin or beta tester is **Pro on web, Free on mobile**. Cheapest fix is *not* porting `lib/subscription-admin.ts`/`lib/beta-testers.ts` (which would need the same env/allowlist on a client bundle — a non-starter for the allowlist and wrong for a mobile binary): have `useSubscription` read `GET /api/stripe/subscription`, which already returns the override-aware tier from `parseSubscriptionMetadataWithAdmin()`. New 2026-09-13. Second instance of the class the row above opened — divergence in *outcome* with no shared file touched, invisible to `shared-drift-check`. |
| **Hold/Fold cache** ([[entity-holdfold-cache]]) | Decide whether mobile should read the same cached verdicts or keep calling the backend live. Today portal caches; mobile does not. |
| **Signal cache/queue + drain** ([[decision-pending-signals-queue]]) | New in PR #40: `signal-queue.ts`, `signal_cache`, `/api/signals/drain`. `signal-policy.ts` (ticker validation, cache-freshness, backoff) is now shared (mobile PR #32) — mobile has the pure logic but not the queue/cache feature built on top of it. |
| **Real-time price tier** ([[entity-live-price-tier]]) | New in PR #40: Finnhub WS → `/api/signals/live` → `live_prices`. `lib/shared/live-price.ts` parsing is now shared (mobile PR #32) — mobile still needs either to read `GET /api/signals/live` or a decision that live quotes stay web-only. |
| **Public council demo + share cards** | New in PR #43: `/api/council/public` (no-login, ticker-only, 1/day/IP), `/api/og/verdict/[ticker]`, `/verdict/[ticker]`. Portal-only by nature (a growth/marketing surface, not core product), but if mobile ever wants an app-store-listing teaser or a deep-link share flow, this is the pattern to copy — same fail-closed-quota / server-built-prompt safety rules should apply. |
| **Daily Brief** (`/api/brief`, PR #46) | Grounded, structured (market overview + Hold/Fold verdicts), 4-sentence one-shot completion — cheap and fast (~0.5–1.3s to gather data) compared to mobile's `BriefingScreen`, which composes a full long-term council prompt from three unscoped fetches. If mobile wants this lighter-weight brief format, it needs its own Hold/Fold data source normalized to this shape first (see §1's `holdfold-map.ts` row) — not a simple port. |
| **Signal engine** ([[entity-signal-engine]], PR #189) | Nothing yet — it runs in shadow mode and its ladder route is flagged off. If mobile later wants engine-derived levels it needs a `clients/` call to `GET /api/engine/[ticker]` and a Fibonacci surface; mobile's `clients/holdfold.ts` already declares the matching response type. Until then this is a portal-only capability, not a de-drift or port item. |

### Mobile-only performance note (not a port item)

`BriefingScreen`'s `getMarketOverview()` (`gcp3-mobile/lib/clients/gcp3.ts`)
fetches `/market-overview` with no `sections=` param — the same ~16.4s
unscoped call PR #46 just fixed on the portal side by adding
`?sections=brief`. Mobile's screen genuinely needs more sections (it also
renders `MacroPulseCard`), so this may not be pure waste — but if
`MacroPulseCard` doesn't need `history` (the most expensive section per the
backend's own `days` param), scoping to `sections=brief,ai_summary,sentiment`
would likely cut this well below 16s with no behavior change. Worth a quick
profiling pass before assuming it's intentional.

### Cookie consent / privacy rights — portal has, mobile *must* get (PR #77)

New with portal PR #77 and different in kind from the rows above: this is not an
optional port, it is a **compliance obligation that binds both surfaces**. The
mobile app runs `analytics.ts` + `sentry.ts` today with no consent gate at all;
GDPR (opt-in) and CPRA (opt-out + GPC + "Do Not Sell or Share") apply to it
exactly as they apply to the portal.

| Piece | To sync, mobile needs… |
|-------|------------------------|
| **Consent model** | Adopt `lib/shared/consent.ts` verbatim (the four categories, `buildConsent`/`acceptAll`/`rejectAll`, `applyDoNotTrack`, `parseConsent`). Portable today — the only platform seam is where the choice is persisted, and `lib/shared/prefs.ts` (SecureStore) already solves that. The portal's drift gate already covers this module (as of portal PR #286); the open work is completing mobile's consent integration. |
| **Legal consent** | Adopt `lib/shared/legal-consent.ts`; add the required unticked ToS/Privacy checkbox to the mobile sign-up flow. A consent event recorded on either surface should satisfy both — the `legal_consent_events` table is already keyed by Clerk `user_id`, not by surface. |
| **Consent capture UI** | A React Native equivalent of `ConsentBanner` + `ConsentPreferences` (first-run banner, per-category screen, a "Cookie preferences" entry in settings). Honor the OS-level tracking signal (iOS ATT / `expo-tracking-transparency`) as the mobile analogue of GPC — same "browser/OS privacy signal wins" rule. |
| **Analytics/Sentry gating** | Wrap every `analytics.ts` / `sentry.ts` init behind `isAllowed(record, "analytics")`. This is the concrete action item that makes the existing "Analytics + Sentry" mobile-only row below safe to *keep* mobile-only. |
| **Privacy-rights endpoints** | `/api/privacy/export|profile|delete` are Clerk-`user_id`-keyed and surface-agnostic — mobile can call the portal's endpoints directly rather than re-implementing them. Deletion cascades across shared tables regardless of which surface triggered it. |

### Mobile has, portal lacks
| Feature | To sync portal needs… |
|---------|----------------------|
| **Onboarding** (`OnboardingScreen`) | A first-run/onboarding flow in the portal, or a decision that web onboarding is handled by the marketing/landing site instead — PR #42 substantially strengthened that landing site (plain-language copy, brand-aligned tokens, a fixed market-data bug, scroll/parallax motion), making "the landing page is portal's onboarding" a more credible answer than before, though still undecided. |
| **Analytics + Sentry** (`analytics.ts`, `sentry.ts`) | Portal has no client analytics or error reporting module found. Add equivalents (or wire Vercel Analytics + a Sentry Next.js SDK) for observability parity — **but gated behind `lib/shared/consent.ts`'s `analytics` category from the start** (PR #77), so the portal doesn't repeat mobile's un-gated tracking. This is Phase 3 of `docs/todo-auth-cookies-tracking.md`. |
| **Schwab health** (`schwab-health.ts`) | A portal health check for the Schwab integration, if that integration is meant to surface on web. |

## 3. Converge — the AI Council

The flagship is the least synced domain and needs an explicit decision, not a
silent port:

- **Portal**: self-contained 6-seat OpenRouter `:free` deliberation, server-side,
  with compile-time grounding — [[entity-ai-council]], [[entity-openrouter-client]].
- **Mobile**: `clients/council.ts` composer that builds prompts and calls the
  ai-text RAG backend (`ragChat()`).

**What's needed:** a recorded `decision-*.md` (on both wikis) answering — do the
surfaces converge on the portal's OpenRouter engine (mobile calls a portal
`/api/council/*` endpoint), or do they stay deliberately different (deep desktop
deliberation vs. lightweight mobile tap-in)? Until that decision exists, "council
parity" is undefined and should not be counted for or against the sync %.

## Priority order (highest ROI first)

1. ~~`lib/subscription.ts` de-drift~~ — **done, mobile PR #29 (2026-08-07)**.
2. ~~`lib/shared/prefs.ts` + `signalFilters.ts` de-drift~~ — **done, portal PR #50 (2026-08-07)**.
3. ~~`digest.ts` + `signalCard.ts` de-drift~~ — **done, mobile PR #30 + portal PR #51 (2026-08-07)**. Resolved standing cross-wiki open issue (mobile #6).
4. ~~Add a drift-detection CI gate so `lib/shared/` can't silently diverge again.~~ — **done, mobile PR #33 + portal PR #52 (2026-08-08).** (An earlier mobile PR #31 attempting this went stale — its content had landed on `main` via other PRs by the time it was reviewed — and was closed in favor of #33, rebased clean.) Original `/sync-pr` batch closed out.
5. ~~Adopt `lib/shared/signal-policy.ts` + `live-price.ts` before mobile reimplements them.~~ — **done, mobile PR #32 (2026-08-08).** Byte-identical, tracked by the drift gate. Neither is consumed by a mobile feature yet — that's still #6/#7 below.
6. **Adopt `lib/shared/consent.ts` + `lib/shared/legal-consent.ts` into `gcp3-mobile` and gate `analytics.ts`/`sentry.ts` behind the `analytics` category (PR #77).** Highest-ROI of the open items because it is a compliance obligation, not a nice-to-have, and the modules are portable today (only the prefs storage seam differs). The portal drift gate already covers both modules (as of portal PR #286); the open work is completing mobile's consent integration.
7. Record the AI Council convergence decision.
8. Port observability (analytics/Sentry) to portal — consent-gated from the start (see #6); port backtest to mobile (or decide against). Wire mobile up to consume `signal-policy.ts`/`live-price.ts` if the real-time signal tier is ever ported.

## Where it appears

This page is the actionable half of the parity pair — where
[[concept-mobile-web-parity]] measures, this one plans. The work it describes
lands in:

- `lib/shared/` in both repos — the target destination for every §1 de-drift
  item. `holdfold-map.ts` remains the one portal-only file generating share-debt;
  `signal-policy.ts` and `live-price.ts` were adopted by mobile PR #32.
- `lib/subscription.ts`, `lib/digest.ts`, `lib/signalCard.ts`, `lib/nuai.ts` —
  the duplicated-by-filename modules §1 tracks.
- The `nuwrrrld-fullstack` skill — the intended mechanism for single-sourcing
  cross-surface business logic.
- `~/.claude/rules/mobile-web-wiki-sync.md` — the rule that forces this page to
  be revisited on every PR, so the plan tracks reality rather than aging out.

## Contradictions / tensions

> ✅ Resolved for the eight §1 files with a mobile PR #33 + portal PR #52
> (2026-08-08) CI gate — not a shared package, but "manually kept in sync" no
> longer means "silently," since a CI job now fails the build on drift (running
> on both repos as of PR #33). `signal-policy.ts` + `live-price.ts` joined the
> gate's file list once mobile PR #32 adopted them. `holdfold-map.ts` is the
> one `lib/shared/` file still portal-only and outside the gate — a real
> npm-workspace/git-subtree mechanism remains open if that set grows further.

## See also

- [[concept-mobile-web-parity]] — the measurement this page targets
- [[entity-signal-data-plane]] · [[entity-holdfold-cache]] · [[entity-portfolio-intelligence]] · [[entity-backtest-engine]] · [[entity-ai-council]] · [[entity-billing]]
- `gcp3-mobile/docs/wiki-mobile/concept-backend-is-source-of-truth.md` — the principle behind §1
- `gcp3-mobile/docs/wiki-mobile/overview.md` — open-issue #6 (adapter divergence)

## Drift-gate pairing — 2026-11-05 (candidate, PR #337)

A pairing-aware resolver for the shared-core gate is on draft PR #337 (`fix/drift-pair-resolver`). It is **not active**: `shared-drift-check` still compares against the mobile default branch, and pairing is not wired onto the open #327 or mobile #61. The 13-file gated set is unchanged. Feature-domain parity and the blended headline (~62%) are unchanged; no requirement percentage was recomputed. The candidate job is staged at `scripts/drift-pair/activation/` and applies only after the helpers reach trusted main.
