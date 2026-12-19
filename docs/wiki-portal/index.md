# Wiki Index — nuwrrrld-portal

_Index navigation and recent main changes reviewed December 13, 2026. Linked pages have their own dates._

## Start here

- [System design](system-design.md) — two high-level diagrams, design principles, and the difference between source and live operation.
- [Start Here](START-HERE.md) — task-based reading order.
- [Overview](overview.md) — earlier stack and route notes; use System Design for a current orientation.

## Recent changes on main

- [#503](https://github.com/adamaslan/nuwrrrld-portal/pull/503): full Council debate view. [#475](https://github.com/adamaslan/nuwrrrld-portal/pull/475) and [#477](https://github.com/adamaslan/nuwrrrld-portal/pull/477) add ADK code, not an active ADK Council route.
- [#510](https://github.com/adamaslan/nuwrrrld-portal/pull/510): Portfolio Health explanation and Optimizer signal citations. See [Portfolio Intelligence](entity-portfolio-intelligence.md).
- [#505](https://github.com/adamaslan/nuwrrrld-portal/pull/505) and [#507](https://github.com/adamaslan/nuwrrrld-portal/pull/507): dated Followed Tickers and honest signal freshness. See [Data Freshness](concept-data-freshness-badge.md).
- [#499](https://github.com/adamaslan/nuwrrrld-portal/pull/499): pending beta grants resolve to the same plan tier as the dashboard. See [Billing](entity-billing.md).

Open pull requests are not part of the main-branch status above. Older entries below are historical scope notes, not live checks.

_Last updated: 2026-11-28 (email notification retry behavior; portal-only, no parity shift)_

**PR #460 scope:** digest, trial-nudge, and launch-reminder sends now derive
provider-supported repeat keys from recipient, message kind, and UTC date.
Resend deduplicates within its 24-hour key window; Brevo single-send has no
documented repeat-safe key. This is server-side delivery behavior and adds no
mobile feature or shared module. See [[entity-notification-delivery]].

**PR #415 scope:** Nulogdash now reads a versioned quality artifact separately
from operational probe results and labels absent numeric evidence as
unrecorded. This is portal-only admin reporting; it adds no mobile client,
shared module, or parity-matrix domain. See [[entity-nulogdash]],
[[concept-mobile-web-parity]], and [[concept-sync-requirements]].

**PRs #400/#401 scope:** add opt-in, content-free LangSmith attempt traces and a
synthetic fallback evaluator in the portal only. No mobile client or shared
module changed; the parity matrix and historical denominators are unchanged.
See [[entity-ai-council]], [[decision-langsmith-council-tracing]],
[[concept-ai-run-privacy]], and [[concept-mobile-web-parity]].

**PR #304 scope:** live grounding extraction failures now fail the scheduled
workflow, including partial failures, so issue recovery cannot infer a clean
compile from a partial result. This is portal-only pipeline behavior; no mobile
port or shared-module sync is required. See [[entity-workflow-alert-lifecycle]],
[[concept-run-coverage-status]], [[concept-mobile-web-parity]], and
[[concept-sync-requirements]]. Independent Claude review is pending; the change
is not deployed.

**Draft PR #296 scope:** a proposed isolated hydration worker uses the existing
JS indicator and card policies and targets `nwf-hydration`. It changes no
mobile client or shared module, so the ~62% parity headline remains unchanged.
The deployment gates and unverified status are recorded in
[[entity-ticker-universe-pipeline]] and [[concept-mobile-web-parity]].

**PR #291 and homebase PR #8 scope:** the manual GCP provider preflight and
Terraform foundation changed no client or
shared module. The [[concept-mobile-web-parity]] headline and domain matrix
remain ~62% and unchanged; [[concept-sync-requirements]] adds no mobile port.

**New here / cold-started? Read [[START-HERE]] first** — it routes you to the right pages for your task in the right order (step 0: Orient, per [[concept-wiki-led-development]]).

**2026-10-12 portal slowness assessment:** portal `app/dashboard/page.tsx` now requests `/market-overview?sections=brief`, and `app/page.tsx` bounds its optional council sample fetch at 5 seconds. No feature domain or shared module is added, removed, or edited; no interactive council budget changes. For this change, the existing domain matrix and recorded feature-domain ≈76%, code-identical ≈40%, blended ~62% figures remain unchanged. This is a scoped change assessment, not a fresh audit of all shared modules. Mobile’s existing full-overview briefing and council implementation remain separate; no new mobile port or de-drift item is introduced. See [[concept-mobile-web-parity]] and [[concept-sync-requirements]].

Catalog is organized by page type. Read `index.md` (or [[START-HERE]]) first on any query to find relevant pages, then drill in. This wiki is portal-only; cross-repo references link by path (see [[SCHEMA]] → Cross-Repo Boundary).

**Catalog scope:** the AI Council + grounding subsystem, the signal/data plane (Signals, Hold/Fold, backtest, caching, portfolio), and Clerk auth + Stripe billing. Still pending: retention and nuai internals — see [[overview]] "Not yet documented."

---

## Start Here / Overview

- [[START-HERE]] — **orient first**: the 60-second orient + a task-routed reading order for cold-started agents
- [[overview]] — earlier stack, routes and historical health notes

---

## System Entities

One page per named component. These are the hubs — everything links to entities.

**AI Council**
- [[entity-ai-council]] — the six-seat deliberation system; `app/api/council/*` + `lib/openrouter.ts`
- [[entity-openrouter-client]] — `lib/openrouter.ts`; seats, model map, `FREE_MODEL_CHAIN`, `runSeat` fallback
- [[entity-free-pr-reviewer]] — `scripts/free-pr-review.mjs`; lens×file PR triage on verified-$0 models, quote-anchored, with a golden eval
- [[entity-paper-portfolios]] — 8-phase build turning the six seats into simulated $10k paper-trading books; `lib/db/schema.sql`'s `paper_*` tables + `lib/shared/paper-policy.ts` + `lib/paper-db.ts` + `scripts/seed-paper-portfolios.mjs` + `lib/paper-engine.ts` + `.github/workflows/paper-portfolios.yml` + `lib/paper-arbitration.ts` + `lib/paper-firestore-mirror.ts` + `lib/paper-metrics.ts` + `app/dashboard/council/portfolios/` (Phases 1–6 and 8 merged, PR #124/#127/#128/#137/#138/#140; PR #204 fixed trading bugs; PR #293 reduces eight seasonal schedule fires to four local-time slots)

**Grounding**
- [[entity-nwf-lab]] — `tools/nwf-lab/`; local read-only Python lab running every data/analysis feature as pure functions (CLI, Streamlit, notebook); fetch/compute split via `DataBundle`; PR #235
- [[entity-grounding-tier-ladder]] — `lib/grounding/*` + `lib/council-grounding.ts`; the four-tier deterministic brief resolver
- [[entity-grounding-compiler]] — `scripts/compile_grounding_pack.mjs` + `corpus/`; the one place a model reads the corpus

**Signal Data Plane**
- [[entity-signal-data-plane]] — **canonical signals doc**; `lib/shared/signal-lookup.ts` for the gcp3 fetch-and-shape path and `lib/shared/signalFilters.ts` for shared client-side filtering and sorting
- [[entity-signal-engine]] — pure-TS canonical Fibonacci engine (`lib/engine/`), golden-fixture parity with the lab, `daily_bars` + `engine_*` tables, nightly shadow run and labels; ladder route flagged off; paper `engine` account core
- [[entity-nwf4-news-pipeline]] — `deploy/aws-modal-news/`; Alpaca news → per-ticker `news_score` in shadow (weight 0), one dispatcher cron, labeling blocked on SIP bars
- [[entity-backtest-engine]] — `lib/backtest.ts`; the *separate* hit-rate engine, disabled by default
- [[entity-holdfold-cache]] — `lib/holdfold-cache-db.ts` + `watchlist-store.ts`; Neon L2 cache vs. user-data store
- [[entity-portfolio-intelligence]] — `lib/portfolio.ts`; health score, optimizer, watchlist
- [[entity-live-price-tier]] — `/api/signals/live` + `live_prices`; Finnhub WS lane + the Modal drain cron
- [[entity-local-signal-pipeline-scripts]] — `scripts/pipeline/`: Alpaca-first local signal pipeline (`locrun.py`, `refresh-signals.py`, `market_data.py`, `alpaca_md.py`), moved from homebase
- [[entity-ticker-universe-pipeline]] — `ticker_universe`/`ticker_cards` + `app/api/pipeline/hydrate-universe`; the coverage pipeline that scores tickers at zero AI cost, and the seed scripts (S&P 500/Nasdaq-100, Yahoo portfolio CSV import, ETF cards) that populate it
- [[entity-sqlite-backup]] — `scripts/backup-to-sqlite.mjs` + `lib/db/schema.sqlite.sql`; point-in-time Neon → local SQLite snapshot export, zero new dependencies
- [[entity-db-parity-suite]] — `scripts/gen-sqlite-schema.mjs` (generates the SQLite schema instead of hand-maintaining it) + `test/db-parity/`; contract-tests 10 of 14 `lib/*-db.ts` modules against both engines
- [[entity-modal-backend]] — `deploy/modal-backend`: Postgres-of-record Modal backend (evening pipeline, council + paper trading, billing, FastAPI) with a DynamoDB mirror; written and tested locally, **never deployed**
- [[entity-model-usage-log]] — `pipeline_run_log` + `lib/pipeline-run-log-db.ts` + `scripts/model-usage-report.mjs` (`npm run model-usage`); per-run audit of which OpenRouter model served each pipeline, rolled up daily/weekly/monthly into `docs/model-usage/`

**Billing / Auth**
- [[entity-billing]] — Clerk (auth + entitlement source of truth) + Stripe (checkout, portal, webhook sync); `lib/subscription.ts`, `lib/stripe.ts`, `app/api/stripe/*`, `app/api/webhooks/*`
- [[entity-clerk]] — Clerk identity layer itself: dev/prod instances, `middleware.ts` route protection, free-plan constraints (no MFA, no satellite domains)
- [[entity-disclaimer-system]] — hash-derived disclaimer text + Neon-backed acknowledgement gating `/verdict`, `/signals`, `/portfolio-intelligence`, `/dashboard/holdfold/[ticker]`; `lib/disclaimer.ts`, `lib/disclaimer-db.ts`
- [[entity-consent-system]] — cookie/tracking consent (`nu_consent` cookie, `consent_records`), express ToS/Privacy consent at sign-up (`legal_consent_events`), and data-subject-rights endpoints (`/api/privacy/{export,profile,delete}`); `lib/shared/consent.ts`, `lib/consent-db.ts`, `app/api/consent`, PR #77

**Engagement / Notifications**
- [[entity-notification-delivery]] — provider-scoped repeat keys for digest, trial-nudge, and launch-reminder email routes; Resend's 24-hour dedup window and Brevo's unsupported single-send path

**Dev Tooling / Workflow**
- [[entity-new-pipeline-infrastructure]] — historical single-slot `nwf-new-*` Terraform proposal from PR #292; never applied and superseded by the per-slot implementation
- [[entity-slot2-terraform]] — applied core and hydration Terraform foundation, with 10 additional resources pending owner approval; PR #309
- [[entity-dev-command-suite]] — the `.claude/commands/` catalog: `/pr`, `/sync-pr`, `/bugmerge1`, `/postbugmergerev`, `/friction`, `/suggest-commands`, `/resume-safe`, `/local-check`, `/nulogdash`; guardrails + the pre-PR conflict guard
- [[entity-nulogdash]] — the self-audit surface: `FEATURE_META` inventory ↔ `app/api/**` filesystem scan with bidirectional drift warnings, the sweep runner, and the MFA-gated admin console at `/dashboard/nulogdash`
- [[entity-playwright-e2e]] — the fourth test layer above vitest: `e2e/` credential-gated fault injection (preflight/health/ci/frontend tiers), `e2e-resiliency.yml` CI, and the nulogdash browser-tier merge
- [[entity-gcp-credential-preflight]] — manual Cloud Run check of existing Alpaca and OpenRouter credentials; no production data writes

---

## Concepts

Cross-cutting patterns and design choices.

- [[concept-ai-run-privacy]] — content-free metadata boundary for external model-call traces
- [[concept-small-model-prompting]] — the prompt contract every seat follows (write for the worst free model)
- [[concept-scan-expansion-s26]] — S26 scan and X26 AI-feature proposal catalog; every row SPEC/E0, nothing built or run
- [[concept-unvalidated-recommendation-surface]] — the app emits BUY/HOLD/SELL from four booleans with no backtest, no fundamentals, and no risk model; the vocabulary of rigor exists where the capability does not
- [[concept-verdict-repair-loop]] — deterministic validators turned into a mechanical re-prompt
- [[concept-graceful-degradation]] — every dependency degrades to honest-lesser rather than failing
- [[concept-composited-contrast]] — a token passing WCAG can still render at 2:1 once opacity multiplies it; and a media query adds no specificity
- [[concept-mobile-web-parity]] — how synced the mobile app and this portal are (~64%, 2026-08-07 after mobile PR #30 + portal PR #51) + full parity matrix
- [[concept-sync-requirements]] — what each surface needs to reach parity (de-drift, port, converge)
- [[concept-cache-then-degrade]] — L1→L2→backend caching, and why caches degrade but user data propagates
- [[concept-public-surface-audit]] — which 4 of 44 routes are truly unauthenticated, the amplification bug found on the cheapest one, and why a grep can't prove a property is absent
- [[concept-test-strategy]] — the three vitest projects, why `live` is opt-in, the stub/live pairing rule, and why nothing runs the suite in CI
- [[concept-live-backend-liveness-tests]] — how to test the portal against real gcp3/OpenRouter data (add a real ticker, run each panel for real); found 3 live incidents mocked tests couldn't
- [[concept-gha-cloud-parity]] — GitHub Actions brought toward Modal/GCP reliability: write-safe retries, an NYSE-calendar gate, CI for the Modal Python code, and what's still missing (on-time start, a shared idempotency ledger)
- [[concept-free-tier-resilience]] — the layered machinery keeping $0 inference reliable, and the account-wide quota ceiling it wasn't designed for
- [[concept-three-state-signal]] — absent vs measured-negative vs measured-positive; collapsing the first two emptied the entire top-N ranking
- [[concept-signal-engine-host-parity]] — three engines write one `ticker_cards` table; the raw indicators are pinned, but `confluence` drifted (Modal = full signals-app port, JS = pre-port vote) and the portal's re-score absorbs the sign but not the posted direction/magnitude
- [[concept-wiki-led-development]] — the process where this wiki is the control surface for the work: orient → change → ship → ingest, hook-enforced
- [[concept-bottleneck-command-suggestion]] — the self-improving loop: `/friction` logs pain, `/suggest-commands` mines it and proposes automation from bottlenecks mined out of `log.md` + incidents
- [[concept-global-automation-layer]] — the `~/.claude/` global tier (`/geepr`, `/bugz`, `/reb`, `/rem1`, `/maxtoke`, `/locrun`…), always-on rules, hooks, and the `wiki-guard` PR hook that automate + enforce the build process
- [[concept-followed-tickers-tracking]] — the monthly bear/bull cohort as a standing benchmark: 10 strongest bearish + 10 strongest bullish signals frozen as scoreable predictions, resolved across seven horizons (d1→y1) against realized prices, with reasoning quality graded separately by an outcome-blind LLM judge; one 16:30 ET daily schedule
- [[concept-run-coverage-status]] — ok/degraded/partial/fail: how a pipeline run's coverage (not just crash/no-crash) becomes one status column, and why `hydrate-universe` carding 700/762 stocks used to exit green
- [[concept-nuai-signals-01-progress]] — NUAI-SIGNALS-01 weighted progress (56%, 5.0 of 9) with the basis, and the owner-blocked items that stop it reaching 75% offline

---

## Decisions

Recorded design decisions — the *why* behind the architecture.

- [[decision-paper-arena-settle-metrics]] — reuse validated settle metrics and batch fallback reads for the arena; keep per-account failure isolation
- [[decision-langsmith-council-tracing]] — content-free traces require explicit opt-in and endpoint selection
- [[decision-paper-slots-run-until-next-slot]] — a paper trading slot runs from its nominal start until the next slot begins, so late cron queues still trade; the 30-minute cap was not a price-freshness constraint because prices refresh in the same job before the POST
- [[decision-four-field-verdict-scaffold]] — 4 verdict fields, not 6 (small models drop later directives)
- [[decision-split-chair-synthesis-and-verdict]] — CHAIR calls twice: prose synthesis, then a 3× JSON verdict vote
- [[decision-compile-time-grounding]] — grounding is a weekly build step, not request-time RAG
- [[decision-free-tier-model-chain]] — every seat but T1 uses `:free` models; T1 is paid (~$0.20–$0.50/deliberation)
- [[decision-free-pr-review-lenses-and-verifier]] — review by closed lens questions, quote anchoring and a verifier; free-ness proven at three layers
- [[decision-holdings-alert-engine-before-storage]] — signal-change alerts for held tickers start as a pure, fail-closed function gated on the Pro feature `watchlist_alerts`; storage, delivery and pricing are undecided
- [[decision-verdict-pages-indexable-when-recorded]] — verdict pages are listed in the sitemap and indexable only for tickers with a recorded verdict; empty ones are noindex
- [[decision-public-track-record-counts-only]] — the public /track-record page shows aggregate hit/miss/flat/unpriced counts per horizon and withholds the rate under 30 decisive calls; never a ticker or price
- [[decision-precompute-ai-at-quota-reset]] — batch AI runs just after OpenRouter's UTC-midnight reset and is served from cache, so the daily allowance goes to interactive calls
- [[decision-incremental-sqlite-backup]] — opt-in `--incremental-base` backups read only changed `daily_bars` rows (every other table stays full); a restore chain refuses gaps, schema changes and deletes
- [[decision-pending-signals-queue]] — watchlist-add enqueues a `pending_signals` row instead of calling gcp3 inline
- [[decision-no-shared-alpaca-budget]] — Alpaca requests are paced or counted per pipeline; no AWS-backed shared budget
- [[decision-dynamo-capacity-fit-free-tier]] — the four `nwf_*` tables are sized to the always-free 25 RCU / 25 WCU with no headroom (pipeline 4/4, cache 2/2, locks 1/1); 34/34 as coded would have billed
- [[decision-dark-launch-flags]] — wrong-number surfaces hide behind constant flags that all start `off`; promotion is a reviewed code change
- [[decision-second-analyze-backend]] — `/api/analyze` calls holdemfoldem-api (a second Cloud Run service), not gcp3-backend — and why that's a deliberate first step, not the end state
- [[decision-exact-offset-and-fresh-price-for-followed-tickers]] — benchmark horizons exit on their own trading-day offset (a missing close voids, never borrows a later one); prices must be dated on or after a freshness bound and record their source
- [[decision-afternoon-pipeline-cron-split]] — scheduling split across GHA (afternoon pre-close), GCP Cloud Scheduler (market-clock jobs), and Vercel (pre-market warm + weekly calibrator) instead of one runner
- [[decision-midday-partial-card-replacement]] — 15:00 UTC hydration run writes partial-bar cards (`is_final=false`) that the 22:30 close run replaces; same-bar replacement rule changed in code and SQL
- [[decision-modal-backend-skip-before-claim]] — multi-fire jobs (weekly council, Thu+Fri) decide "act today?" before claiming their run key, because a recorded skip makes the later run `not_claimed`
- [[decision-self-implemented-totp-over-clerk-pro]] — nulogdash's admin mutation gate self-implements TOTP instead of paying for Clerk's $25/mo Pro plan or migrating identity providers
- [[decision-nulogdash-browser-trigger-handshake]] — the nulogdash pipeline-run buttons are a dry-only → live-only two-action handshake (server-minted single-use token + typed name + prod-DB guard + rate limit), never a client `dryRun` flag
- [[decision-local-portfolio-scoring-over-upstream-wait]] — the portal scores portfolios from its own `ticker_cards` instead of waiting any longer on gcp3's never-deployed `/api/portfolio/health`; upstream demoted from dependency to preferred optimisation
- [[decision-local-signal-chat-over-missing-gcp3-agent]] — the same call made a second time: `/api/signals/{ticker}/chat` proxied to a gcp3 agent that was never registered and 503'd for its entire life, so the portal now grounds and answers it locally, upstream-first, with an `X-Signal-Chat-Source` header
- [[decision-clerk-subdomain-without-satellite]] — financial.nuwrrrld.com uses `allowed_origins`, not Clerk's paid satellite-domain feature; `change_domain` silently no-ops if misused as an "add a subdomain" call
- [[decision-engine-shadow-mode-first]] — the engine writes only its own tables and is promoted by a pre-committed checklist, not switched in; older signal writers stay until then
- [[decision-engine-gate-on-skipped-hydration]] — Engine nightly skips only when its triggering hydration run explicitly reported `status=skipped written=0 total=0` and the last engine run succeeded; every missing or ambiguous input runs it. Activation is a staged workflow change
- [[decision-agent-model-tiers]] — coding agents (Claude Code, Codex) follow one tiered rule set in `AGENTS.md`: judgment stays in the main session, bulk reads/edits go to cheaper tiers returning summaries, one `TODO.md` item per session

---

## Incidents

- [[incident-2026-07-26-portfolio-health-endpoint-missing]] — both Portfolio Health panels dead on web *and* mobile; the gcp3 route they call was never implemented, and the two sides share no field names. **Score panel resolved 2026-09-11 after 47 days** by scoring locally instead of waiting for the upstream deploy ([[decision-local-portfolio-scoring-over-upstream-wait]]); `health-ai` is still ungrounded
- [[incident-2026-07-27-stripe-checkout-invalid-header]] — production checkout silently failing; a malformed `STRIPE_SECRET_KEY` + a Clerk dev-instance key on the production domain, both root-caused via Vercel telemetry
- [[incident-2026-08-06-bugmerge1-command-file-loss]] — `/bugmerge1`'s own command file vanished mid-run during git checkouts/stash; now guarded by a self-integrity check + out-of-tree backup ([[concept-wiki-led-development]] feedback-loop instance)
- [[incident-2026-08-16-stash-recovery-and-cross-repo-drift]] — a stale 5-commit stashed branch's rebase produced a silent `log.md` duplication (caught by full-file review) and exposed a cross-repo drift-gate merge-order dependency; resolved by squash-before-rebase and a companion mobile PR
- [[incident-2026-08-17-e2e-ci-cascade]] — five stacked failures kept the E2E `auth` job red, each masking the next; root cause was `gh secret set --body -` silently storing one-character secrets, which `gh secret list` cannot detect
- [[incident-2026-08-18-modal-under-recommended]] — Modal routed around across six separate decisions despite fitting the hydration lane; each deferral locally reasonable, the pattern never evaluated, and three `modal_app.py` files read as coverage while zero have ever been deployed
- [[incident-2026-08-31-signals-go-deeper-contract-drift]] — `/api/council` changed its response shape in the four-field migration and only one of two callers was updated; signal-card "Go Deeper" turned every success into "empty response" for ~6 weeks, billing a full model call each time, while the deterministic suite stayed green
- [[incident-2026-08-31-bear-side-starved-at-universe-scale]] — monthly cohort selection took a signed `score DESC` top-200, which is the 200 most *bullish* cards; the bear side silently emptied as the universe grew toward 950 tickers, returning HTTP 200 with a half-empty benchmark
- [[incident-2026-08-31-clerk-dev-handshake-redirect-loop]] — a signed-out browser hitting `/dashboard/*` on local `next dev` enters an unbounded 307 handshake cycle until Chromium aborts with `ERR_TOO_MANY_REDIRECTS`; surfaced by the first genuinely cold-context E2E project
- [[incident-2026-09-11-nulogdash-blind-sweep]] — the feature sweep's auth (`NULOGDASH_SESSION_COOKIE`, a hand-pasted Clerk cookie) **could never have worked** — a ~1-minute refreshed JWT, and dev instances read a suffixed cookie name — so 38 of 59 features sat permanently `blocked` in a state that read as a pending chore. Authenticating for the first time immediately exposed four real bugs it had been covering: a per-ticker chat dead since inception, a council seat 403-gated into throwing instead of degrading, two seats silently answering from the fallback chain, and two routes aborting their own model walk. Also: the sweep had been POSTing a **live** Stripe key
- [[incident-2026-09-04-e2e-clerk-prod-key-in-ci]] — a Clerk prod-cutover doc's `gh secret set` step pointed E2E's own Clerk secrets at the live, domain-locked production instance, breaking the `auth` job for 6 consecutive runs; misdiagnosed as the known OTP flake until the actual `[WebServer]` log was read
- [[incident-2026-09-04-precompute-ai-double-schedule]] — `precompute-ai.yml` (GHA) and `deploy/precompute-ai/modal_app.py` (Modal) both scheduled for the same cron minute; likely latent since Modal has never been deployed ([[incident-2026-08-18-modal-under-recommended]]), but **documented, not resolved** — still needs a live `modal app list` check and a manual stop/redeploy before it's actually safe from an OpenRouter-quota double-spend
- [[incident-2026-09-11-sqlite-backup-dead-since-launch]] — `backup-to-sqlite.yml` failed 7/7 runs since launch on its own live-schema guard: `signal_digest_cache.created_at` existed in production but was never declared in `lib/db/schema.sql`, because the table predated its own `CREATE TABLE IF NOT EXISTS` declaration; fixed in PR #120, verified with a real backup against production and a manual CI dispatch
- [[incident-2026-09-11-model-chain-latency-budget-flake]] — a full local test run hit CHAIR's live latency at 20.9s and 26.8s against the 20s `SEAT_LATENCY_BUDGET_MS`, recurring and worsening the open SLA question first raised in PR #97; not resolved, documented as a recurrence
- [[incident-2026-09-03-nightly-hydration-dead-15-days]] — `hydrate-universe.yml` failed red on its own missing-secret guard for 11 consecutive scheduled runs (the sync script from PR #74 was never run); no alerting, `max(bar_date)` frozen 15 days; the cron has never once hydrated the universe
- [[incident-2026-09-03-unowned-tables-in-shared-neon-db]] — building the SQLite backup tool found 4 live tables (`comments`, `invoices`, `processed_webhook_events`, `rate_limit_counters`) not declared anywhere in `lib/db/schema.sql` or referenced in this repo's code; `invoices`'s schema looks like it belongs to a different, unrelated application sharing this Neon project, and may contain customer PII (row contents unverified)
- [[incident-2026-09-14-model-handoff-destroyed-foreign-work]] — an Opus→Haiku handoff carried intent in prose and state in the working tree; the receiving session cleared 13 files of another session's uncommitted work via `git checkout -- <paths>`, which `worktree-guard` matched for the tree-wide spelling but not the scoped one, and filed a PR whose verification checkboxes described commands that never ran
- [[incident-2026-09-22-paper-portfolios-slot-gate-never-matched]] — the paper-portfolios cron's slot gate matched NY wall-clock time by exact-minute string equality against a cron that starts 30-90min late; all 38 recorded scheduled runs since 2026-09-15 resolved `run=skipped` and the workflow stayed green throughout, so arbitration has never executed a single run; gate fixed to a window match in PR #147, but `PAPER_CRON_SECRET` provisioning and the real account seed remain open blockers
- [[incident-2026-10-04-followed-tickers-never-produced-data]] — the followed-tickers benchmark had written zero production rows: secret prechecks failed on the default token, the track gate skipped the late cron while reporting green, and entry prices came from a 176-ticker table; fixed in the unblock PR, first cohort freeze still pending
- [[incident-2026-10-09-followed-tickers-empty-scorecard-and-judge]] — five days after the first cohort froze, the scoreboard held one observation and the judge had nothing real to grade: the evening observer found no close on any price rung, and council grounding hit a gcp3 endpoint that returns "not found" for every symbol; fixed with an Alpaca SIP daily-bar rung and a stored-card grounding fallback, gaps backfilled
- [[incident-2026-09-27-engine-nightly-set-e-exits]] — `engine-nightly.yml`'s Summarize step used a `[ -f "$f" ] && { block }` shell idiom that exits 1 under `set -e` when `run.log` doesn't exist, which happens on every dry run; caught during PR #189's own dry-run smoke test (bars fetched correctly, 5,480 rows, but the run showed `failure`) one day after the workflow was written, fixed same-day in PR #191; a same-day 730-day real backfill on the unfixed workflow completed successfully, showing the four optional-input `args=()` lines suspected of the same hazard were not actually a live bug on the real runner
- [[incident-2026-10-12-stripe-webhook-secret-placeholder]] — both Stripe webhook receivers (portal + gcp3 backend) failed closed with `500 webhook not configured` because `STRIPE_WEBHOOK_SECRET` was still a placeholder in both deployed environments, dropping every subscription event; reported as "Stripe is down" but Stripe's platform, key, prices, and account were all healthy — `/api/health` never checked this var and reported `stripe: ok` throughout; fixed in PR #270 by adding the missing check, mirroring the existing price-ID guard

The 2026-07-15 chain-of-thought leak remains documented as context inside [[decision-four-field-verdict-scaffold]] and [[entity-ai-council]] rather than as a standalone page (it predates this wiki). Promote it to `incident-2026-07-15-*.md` if a fuller post-mortem is warranted.

---

## Schema

- [[SCHEMA]] — conventions, page types, secret policy, PR-ingest workflow

## 2026-10-12 — Portal PR #271 CI alert assessment

- [[concept-mobile-web-parity]] and [[concept-sync-requirements]]: recovery alerts are operational infrastructure; historical feature headline and domain matrix stay unchanged. PR remains open, stacked on #265.
- [[entity-workflow-alert-lifecycle]]: exact workflow incidents, eligible recovery, optional push and remaining deployed checks.
- [[decision-outage-transition-push]]: push on new outage and actual recovery, with conservative recovery ordering.

## se1 scan evidence (2026-11-08)

- [[concept-se1-evidence-surfaces]]: evidence badge, provenance footer, scan pages, gap list, scan graph, and llms.txt; every finding carries its evidence level and source, and missing provenance fails closed.
- [[decision-se1-pure-logic-before-results-store]]: pure logic and catalog pages ship before the se1 results store; no live results are wired yet.
- [[concept-se1-bar-only-scan-batches]]: six bar-only batch modules carrying 36 S26 scans (PR #413); static test count only, no build or real-data run recorded.
- [[decision-dated-rows-adapter-declared-not-certified]]: dated-rows bridge to the shared scan kernel (PR #462); declared provenance is kept and never certified, mixed provenance fails closed, every result stays E0.
- [[concept-data-freshness-badge]]: data freshness rule and badge (cadence-based stale marker, fails closed); wired into followed-tickers only.
