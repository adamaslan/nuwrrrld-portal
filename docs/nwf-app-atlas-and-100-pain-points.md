# NuWrrrld Financial (NWF) — Full-App Atlas + 150 Pain Points

**Written 2026-10-07.** Scope: the web portal (`nuwrrrld-portal`) and everything it
depends on or schedules — signals, AI, pipelines, automations, billing, data, tests,
and the dev workflow that builds it. The sibling repos (`gcp3-mobile`, `gcp3`,
`homebase`, `holdemfoldemapp`) are covered only where the portal touches them.

## How this was built (read before trusting any line)

| Source | What I read | As-of |
|---|---|---|
| `docs/wiki-portal/` on **this branch** | ~45 pages: overview, index, every entity/decision named in the signals/AI/pipeline/billing areas, 9 incidents, `log.md` tail | wiki's last ingest 2026-09-22 |
| `docs/wiki-portal/` on **`origin/main`** (read with `git show`, no checkout) | the 8 pages this branch lacks (†), plus diffs of 6 updated entity pages | wiki's last ingest 2026-10-04 |
| `docs/` status docs | `known-bugs`, `pipeline-route-status-issues`, `hardest-tickers-to-track`, `modal-pipeline-status`, `stock-recommendation-deficiencies`, caveats | 2026-08-18 → 2026-09-27 |
| Repo ground truth on `origin/main` | route list, page list, workflow crons, schema table list, `package.json`, `proxy.ts`, `.claude/commands` | HEAD of main on 2026-10-07 |

**Not done:** no live probe of production, Vercel, Modal, GitHub secrets, or the Neon DB.
Every "Open" below is "open per the cited source on its date". Rows marked **❔** are
ones where a later PR may have changed the state and I could not confirm. The
verification block in §15 re-checks the ones that matter.

**This checkout is stale.** `feat/deluxe-nulogdash-report` is **23 commits behind
`origin/main`** (the signal engine, paper v3/v4, followed-tickers repair, and
PR #211 AI fixes are all on main only). Pages marked † exist only on `origin/main`.
In the pain-point tables a wiki page name in backticks means `docs/wiki-portal/<name>.md`.

Severity: 🔴 wrong/unsafe/silent-loss · 🟠 blocks a feature or burns real budget ·
🟡 friction or latent · ⚪ minor. Status: **Open** · **Mitigated** (code fix shipped,
residual risk noted) · **❔** (unverified after the source date).

---

## 1. What NWF is

NuWrrrld Financial is an AI-assisted market-signal product sold as a subscription
(Clerk identity + Stripe billing, ~$9.99/mo or $79.99/yr with a 7-day trial). It ships
as two surfaces over one product — an Expo/React Native app (`gcp3-mobile`) and this
Next.js 16 portal — backed by a Cloud Run backend (`gcp3`) that bakes the per-ticker
signal digest, plus Modal/GitHub Actions/GCP schedulers that keep the data warm.

The product's pitch, in four verbs:

1. **Signals** — a daily-scored universe of ~933 active tickers (stocks + ETFs), each
   with RSI/MACD/ADX/volatility/confluence → a card with a score, an action, a state key.
2. **Hold/Fold** — a per-ticker verdict view over those signals.
3. **The AI Council** — six personas (T1, T2, RISK, MACRO, QUANT, CHAIR) that debate a
   ticker on free-tier models and emit a four-field verdict.
4. **Portfolio intelligence** — a watchlist-scored health grade, optimizer suggestions,
   and an AI narrative.

On top of those sit three *accountability* layers the product built for itself:
**paper portfolios** (the six personas trading simulated $10k books), the
**followed-tickers benchmark** (a frozen monthly bear/bull cohort scored against realized
prices), and **nulogdash** (a self-audit console that sweeps every feature).

Stack (`package.json`, origin/main): Next `16.2.9`, React `19.2.4`, `@clerk/nextjs ^7.5.2`,
`@neondatabase/serverless ^1.1.0`, `stripe ^22.2.1`, `firebase-admin ^13` (paper-portfolio
mirror only), vitest `^4.1.10`, Playwright `^1.62.1`. `AGENTS.md` warns this Next
version has breaking changes from common training data — read
`node_modules/next/dist/docs/` before framework code. The auth file is `proxy.ts`
(renamed from `middleware.ts` in the Next 16 convention; runs on Node, not Edge).

### Ecosystem map

| Repo / service | Role for the portal | Wiki coverage |
|---|---|---|
| `nuwrrrld-portal` | this app: UI, API routes, pipelines, DB schema | full |
| `gcp3` (Cloud Run backend) | bakes `/signals` digest; **never** implemented `/api/portfolio/*`; chat route 404s | `gcp3/docs/wiki-gcp3/` (pointer only) |
| `gcp3-mobile` | Expo app; shares `lib/shared/*` byte-for-byte where possible | `gcp3-mobile/docs/wiki-mobile/` |
| `homebase` | `locrun.py` signal scan, three Modal apps (signals, drain, Finnhub WS) | pointer only |
| `holdemfoldemapp` | second Cloud Run service behind `/api/analyze` | `decision-second-analyze-backend` |
| `signals-app` | research lab; source of the confluence port and the canonical Fibonacci logic; backtest FastAPI behind `SIGNALS_ENGINE_URL` | pointer only |
| `ai-text-opt-1024` | trader Q&A corpus mirrored into `corpus/trader-qa/` | `entity-grounding-compiler`† |

---

## 2. System map

```
                                     ┌────────────── Browser / Expo app ──────────────┐
                                     │ landing · pricing · dashboard/{signals,holdfold,│
                                     │ portfolio,nuai,council/portfolios,followed-     │
                                     │ tickers,nulogdash,billing,beta,share}           │
                                     └───────────────────────┬─────────────────────────┘
                                                             │ Clerk session (proxy.ts) / bearer
   ┌────────── READ PATH ────────────────────────────────────▼─────────────────────────────────────┐
   │ /api/signals/{digest,top,live,card,[ticker]/chat}  /api/holdfold  /api/analyze  /api/backtest │
   │ /api/portfolio/*  /api/council/*  /api/brief  /api/nuai  /api/paper/*  /api/followed-tickers  │
   └───────┬───────────────────┬──────────────────────┬──────────────────────┬─────────────────────┘
           │                   │                      │                      │
   gcp3 /signals        Neon Postgres           OpenRouter :free        Stripe · Clerk
   (L2: signal_cache,   ticker_cards,           (50 req/day/KEY)        (webhooks → Clerk
    holdfold_cache,     ticker_universe,        FREE_MODEL_CHAIN         publicMetadata)
    signal_digest_      daily_bars, engine_*,
    cache)              paper_*, followed_*,
                        grounding_pack, …
   ┌────────── WRITE / SCHEDULE PATH (all bearer-gated /api/pipeline/*) ───────────────────────────┐
   │ GHA: hydrate-universe · engine-nightly · precompute-ai · paper-portfolios · track/select/judge│
   │      followed-tickers · compile-grounding-pack · sync-corpus · refresh-free-models ·          │
   │      backup-to-sqlite · model-usage-report · signal-freshness-check · afternoon-pipeline      │
   │ Modal: free-model-refresh (ONLY deployed app) · 5 others source-only                           │
   │ GCP Cloud Scheduler: 0 of 3 jobs exist     Vercel crons: never wired                           │
   └───────────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Surfaces and routes

### 3.1 Pages (origin/main)

| Area | Routes |
|---|---|
| Public | `/` (landing: market snapshot demoted to sample data, scroll-debate, council sample), `/pricing`, `/launch`, `/signals`, `/verdict/[ticker]`, `/portfolio-intelligence`, `/ai-assistant`, legal pages, sign-in/up |
| Dashboard (Clerk-gated) | `/dashboard` (+ `HealthBanner`), `signals`, `holdfold` + `holdfold/[ticker]`, `portfolio`, `nuai`, `council/portfolios`, `followed-tickers`, `billing`, `upgrade`, `share`, `beta`, `nulogdash`, `nulogdash/pipelines` + `[id]` |
| Disclaimer-gated | `/verdict`, `/signals`, `/portfolio-intelligence`, `/dashboard/holdfold/[ticker]` (hash-derived text + Neon acknowledgement) |

### 3.2 API routes — 59 handlers, five auth classes (`proxy.ts` + `docs/API-ROUTE-AUTH.md`)

| Class | Routes |
|---|---|
| **Clerk-protected** (404, not 401, when signed out — by design) | `analyze`, `backtest`, `brief`, `council/*` (except `public`/`sample`), `nuai`, `disclaimer`, `legal-consent`, `push/register`, `referral`, `retention/streak`, `portfolio/*`, `privacy/{export,profile,delete}`, `signals/digest`, `signals/[ticker]/chat`, `holdfold`, `stripe/*` |
| **Internal bearer** (`PORTAL_PUSH_SECRET`) | `signals/refresh`, `signals/live`, `signals/drain`, `pipeline/hydrate-universe`, `pipeline/precompute-ai`, `pipeline/daily-bars`, `pipeline/engine-*`; also `signals/top` (dual: Clerk or bearer) |
| **Internal bearer** (`CRON_SECRET` / `PAPER_CRON_SECRET` / `LAUNCH_REMIND_SECRET`) | `pipeline/followed-tickers{,-select,-judge}`, `pipeline/paper-portfolios`, `retention/digest-email`, `retention/trial-nudge`, `launch/remind` |
| **Provider-signed** | `webhooks/stripe` (Stripe signature), `webhooks/clerk` (svix) |
| **Public / cookieless** | `health`, `council/sample` (6h cache), `council/public` (1/day/IP, server-built prompt), `signals/card` (SVG share card), `attribution`, `consent`, `feedback`, `paper/*` (read-only aggregates), `engine/[ticker]` (flag-gated, 404 unless on), `paper/version` |

---

## 4. Signals — the deep dive

### 4.1 Who produces a signal (this is the root of several pain points)

| Producer | Where it runs | What it computes | Writes to | Status |
|---|---|---|---|---|
| **gcp3 `/signals`** | Cloud Run | per-ticker digest: `ai_action`, `confluence_score`, `ai_summary`, top signals; 54 industry ETFs | read by portal (L2 `signal_cache`) | live; hardcoded host fallback; several routes never built |
| **`hydrate-local.mjs`** | GHA `hydrate-universe` (22:30 UTC weekdays) or a laptop | RSI/MACD/ADX/vol (pinned to Python at 1e-9) + **pre-port** 2-indicator `confluence` | `ticker_cards` via `POST /api/pipeline/hydrate-universe` | **the only writer of stored cards** |
| **Modal `universe-hydration`** | Modal | RSI/MACD/ADX/vol + full 7-detector strength-weighted confluence, signed −100..100 | same route | **never deployed** |
| **`homebase/locrun.py`** | laptop / (undeployed Modal) | four-boolean `ai_score` over 933 tickers, yfinance (Alpaca fallback per rule) | local HTML/JSON, Firestore | the "scan" behind the deficiency audit |
| **`lib/engine/*` TS engine†** | GHA `engine-nightly` (chained after hydration) | canonical Fibonacci (pivots → ≥3-ATR legs → retracements/extensions → confluence zones), event-based detectors; `ma-cross` + `ichimoku` as `-experimental` (`nu-engine@0.2.0`) | `daily_bars`, `engine_runs/structure/detector_hits/forward_returns` | **shadow mode only**; first 730-day backfill 481,468 bars / 978 tickers / 87 hits |

### 4.2 From bars to a card

`daily_bars` (OHLCV keyed by ticker+feed+date) / Alpaca bars → indicators → discretized
**taxonomy tokens** (RSI oversold/neutral/overbought at 30/70; MACD bullish/bearish/none;
ADX ≥25 trending; volatility ≤33/≥67 percentile; confluence weak/moderate/strong at
|34|/|67|; direction) → `state_key` (stamped `TAXONOMY_V1`) → `buildCard()` →
`scoreCard()` (directional core `sign × {10,30,50}` + modifiers; **re-scored server-side
from tokens**, so the posted confluence *sign* is absorbed but the posted *direction* and
*magnitude* are not) → `ticker_cards` (one row per ticker per horizon `t1|t2`).

- **Eligibility:** a row is `status:"ok"` only with ≥ **40 bars** (`MIN_BARS`; 39 → vol percentile null). Constants single-sourced in `lib/shared/hydration-constants.json` (`LOOKBACK_DAYS=365`, `CHUNK_SIZE=35`, `feed=iex`, `adjustment=split`, `MIN_COVERAGE_RATIO=0.95`).
- **Three-state signal rule:** *absent* ≠ *measured-negative* ≠ *measured-positive* (`concept-three-state-signal`). A frozen `dataQuality 0.8` + `missing_fields:["macdCross"]` across the whole universe means MACD is being omitted upstream; a quiet tape is `null` at quality 1.0.
- **`dataQuality`** = completeness × `barQuality(frameStats)` (PR #101); reasons are computed but not yet persisted.
- **Ranking reads:** `topCards()` (universe-scoped; defaults to `stock` so inverse/leveraged ETFs don't top the list), `bipolarCards()` (both tails, 1000/side — fixes the signed-DESC top-200 that starved the bear side), `coverageForDate()`, `latestCardBarDate()`.
- **Symbology:** Alpaca `BRK.B` ↔ Yahoo `BRK-B`; `normalizeToAlpaca()` at ingest; `isCryptoShaped()` rejects `*-USD` at registration.
- **Universe:** 983 ever registered → 50 deactivated (uncardable) → **933 active** (762 stocks + 171 ETFs); seeded from a Yahoo portfolio export (680) ∪ a partial large-cap seed (301) ∪ all 54 gcp3 industry ETFs.

### 4.3 Read path and caching

`fetchTickerEntry` is a read-through L2: fresh `signal_cache` → live fetch (8 s, warms cache) → *stale* cache on outage → null. TTL is volatility-aware (hot 5 min / quiet 30 / else 15); cache reads are discriminated `hit | miss | broken`. `holdfold_cache` (15-min global blob) and `signal_digest_cache` overlap with it. Per-symbol `updated` is honored in `adaptLiveSignals` so a card's freshness is its own, not the batch's.

**The watchlist loop:** adding a ticker enqueues `pending_signals` → an external cron calls `POST /api/signals/drain` → `signal_cache` upsert. The scheduler for that drain lives in `homebase` (`modal_drain.py`, `*/5 13-20 * * 1-5`).

**Live prices:** `live_prices` (one row per ticker, `unnest` upsert guarded by `traded_at >=`) is written by the Finnhub WS worker *and* (since PR #188) by a paper-workflow step pushing Alpaca IEX latest trades for the ~176 paper-watchlist names.

### 4.4 Consumers of the ranking

`/api/signals/top` → followed-tickers selection, precompute-AI subject picking (`source:"ranking"`, ten tickers per prompt), **portfolio health scoring** (watchlist → `t1` cards → quality×freshness-weighted aggregate), the paper engine (RANK step), and the signals UI.

### 4.5 Backtest and validation

`lib/backtest.ts` is a *client* for a separate FastAPI engine and returns `null` unless `SIGNALS_ENGINE_URL` is set — so the track-record UI is dark. The new `engine_forward_returns` (forward returns + triple-barrier labels, stop-first on ties) is the first in-repo labeled-outcome store; nothing yet joins it to the score.

---

## 5. AI — the deep dive

### 5.1 The Council

| Seat | Job | Primary model (wiki, 2026-10-02) | Grounding slice |
|---|---|---|---|
| T1 | 1–60d trader | `qwen/qwen3.8-27b:free` | horizon `t1`, trader filter T1 |
| T2 | 2mo–5y investor | `poolside/laguna-s-2.1:free` | horizon `t2`, filter T2 |
| RISK | devil's advocate | `poolside/laguna-xs-2.1:free` | **counter-slice** (rows whose direction opposes the live signal) |
| MACRO | rates/dollar/rotation | `dots-studio/dots-3-note-preview:free` | FTS tiers only |
| QUANT | numbers-only | `liquid/lfm-2.5-2.6b:free` (= `SMALLEST_MODEL`) | none |
| CHAIR | synthesis + verdict | `nvidia/nemotron-3-ultra-550b-a55b:free` | whole transcript |

> Model IDs rotate weekly and PR #221 (`chore: refresh FREE_MODEL_CHAIN`) landed after the wiki's last ingest — treat this table as dated, not current.

**`/api/council/deliberate`** — five stages: ground per seat → round 1 (parallel, `Promise.allSettled`, T1/T2 through the verdict repair loop) → round 2 (**diff-shaped critique**: code finds who disagrees with the majority; only those seats get `DECIDER / IF_RIGHT / CHANGE_MY_MIND`) → CHAIR prose synthesis (best free model) → **separate** verdict call run 3× on `SMALLEST_MODEL`, majority direction + *minimum* confidence → persist (`council_sessions/messages/verdicts`, non-fatal).

**Verdict** = 4 fields (`OUTLOOK`/`BECAUSE`/`INVALIDATION`/`EXECUTION`), not 6 — small models drop later directives. `parseStructuredVerdict` strips chain-of-thought, requires all four, rejects any `OUTLOOK` outside the enum. Deterministic validators in `lib/council-validate.ts` cross-check numbers against the grounding brief and drive a mechanical re-prompt (the verdict repair loop).

Other entry points: `/api/council` (single T1/T2 quick-ask), `/api/council/sample` (landing, $10,000 MOO simulation, 6h cache), `/api/council/public` (RISK-only demo, 1/day/IP, prompt built entirely server-side).

### 5.2 Grounding (deterministic, zero model calls at request time)

Four-tier resolver: **Tier 0** compiled `grounding_pack` (`state_key` indexed join, ~5 ms) → **Tier 1** `corpus_chunks` FTS (~15 ms) → **Tier 2** doc2query `search_terms` → **miss** (honest "reason from general knowledge and say so", logged to `grounding_misses`). The compiler (`compile_grounding_pack.mjs`) is the *only* place a model reads the corpus: chunk (300/40 for Q&A, 480/96 for prose, <80-token stubs dropped) → upsert → one LLM extraction per **new or changed** chunk (content-addressed ids, `--max-calls 40` default so 10 of 50/day stay for the live council) → upsert pack. **Hard invariant:** a rule's `quote` must be a verbatim substring of its chunk. Now daily at 06:23 UTC; the real corpus (`corpus/trader-qa/`, 9 files, 260 chunks) is mirrored weekly by `sync-corpus.yml`.

### 5.3 The free-tier machine (six layers)

1. `runSeat` walks `[primary, ...FREE_MODEL_CHAIN]` on 402/429/5xx (+404/400/403 on the primary only), 20 s/model; an HTTP-200-but-empty completion counts as failure; `maxTokens` default 1200.
2. `refresh-free-models.mjs` (Mon 06:17 UTC GHA, and Mon 09:00 UTC Modal): $0-priced **and live-probed**, 429 retried once, ≤2 ids per vendor, specialist (code/classifier/media) ids excluded.
3. `MIN_WORKING = 1` — never write an empty chain.
4. Honest degradation at the edges (`/api/brief` 503s rather than letting a model narrate missing data; checked fallback since #211).
5. Spend the strongest model only where difficulty is irreducible.
6. `pipeline_run_log` + `npm run model-usage` — which model served each pipeline run (`$0` vs `⚠ paid`).

### 5.4 Other AI surfaces

`/api/nuai` (assistant; per-minute limit + durable daily token budget in `nuai_usage`), `/api/brief` (market overview, SSE), `/api/portfolio/health-ai` (SSE narrative; local fallback + metering since #135), `/api/analyze` (per-ticker Hold/Fold via `holdemfoldemapp`, now with timeout + trade plan), `/api/signals/[ticker]/chat` (grounded **locally**, upstream-first, `X-Signal-Chat-Source` header), **precompute-ai** (nightly 00:10 UTC, just after the OpenRouter UTC-midnight reset, served from `precomputed_ai` at zero quota cost; keyed on the *ticker set*, not the user), and the SSE idle-timeout primitive `readChunkWithIdleTimeout` (30 s).

---

## 6. Pipelines and automations

### 6.1 GitHub Actions (17 workflow files on origin/main)

| Workflow | Schedule (UTC) | Calls | Notes |
|---|---|---|---|
| `hydrate-universe` | weekdays 22:30 | `hydrate-local.mjs` → `/api/pipeline/hydrate-universe` | chosen so the settle margin holds in both EDT/EST; opens `hydration-failure` issue on failure |
| `engine-nightly` | `workflow_run` after hydration | `daily-bars` → `engine-run` (shadow) → `engine-label` | `set -e` glue bug fixed #191; automatic trigger unobserved as of 09-27 |
| `precompute-ai` | daily 00:10 | `/api/pipeline/precompute-ai` | Modal copy de-scheduled to stop a double-fire |
| `paper-portfolios` | 4 slots × EST/EDT (14:00/13:00, 17:30/16:30, 20:45/19:45, 21:30/20:30) | `/api/pipeline/paper-portfolios?slot=` | slot now read from `github.event.schedule`; find-or-comment failure issue; Alpaca price push step |
| `select-followed-tickers` | 1st of month 14:00 | `…/followed-tickers-select` | freeze 10 bear + 10 bull |
| `track-followed-tickers` | weekdays 20:30/19:30 | `…/followed-tickers` | post-close window 16:00–23:59 ET since #217 |
| `judge-followed-tickers` | Sat 16:00 | `…/followed-tickers-judge` | gold-set gated LLM judge |
| `compile-grounding-pack` | daily 06:23 | `compile_grounding_pack.mjs` | budgeted/incremental |
| `sync-corpus` | Mon 05:41 | `sync-corpus.mjs` → PR | mirrors `ai-text-opt` trader-qa |
| `refresh-free-models` | Mon 06:17 | `refresh-free-models.mjs` → PR | exit 3 = dead seat, non-blocking |
| `backup-to-sqlite` | daily 03:00 | `backup-to-sqlite.mjs` | 14-day artifact; Node ≥22 |
| `model-usage-report` | Mon 05:00; 1st 05:10 | `model-usage-report.mjs` → PR | read-only on Neon |
| `signal-freshness-check` | weekdays 13:00 | `GET …/hydrate-universe?meta=freshness` | red past `MAX_STALE_TRADING_DAYS` (3) |
| `afternoon-pipeline` | weekdays 20:15/19:15 | 4 routes **that do not exist** | merged non-functional |
| `ci`, `integration-tests`, `e2e-resiliency` | on PR/push | lint, `test`, drift gate, db-parity, Neon-branch integration, Playwright | |

### 6.2 Other schedulers

| Host | Intended | Reality (verified 2026-09-21 for Modal; 2026-09-04 census for GCP/Vercel) |
|---|---|---|
| **Modal** | 6 apps | **1 deployed** (`free-model-refresh`, weekly, confirmed firing). `universe-hydration` and `precompute-ai` have no secrets in the workspace; three `homebase` apps (signals, drain, Finnhub WS) undeployed |
| **GCP Cloud Scheduler** | 3 market-clock jobs (10:15/12:15/16:30 ET) | **0/3**; `setup-schedulers.sh` never run; all three target routes don't exist |
| **Vercel cron** | 2 Hobby slots (pre-market warm + weekly calibrator) | never wired (`vercel.json` has no `crons`) |

### 6.3 Dev-side automation (the "build the app" layer)

- **Project slash commands** (`.claude/commands/`): `/pr-nwf`, `/sync-pr`, `/bugmerge1`, `/postbugmergerev`, `/friction`, `/suggest-commands`, `/resume-safe`, `/local-check`, `/nulogdash`.
- **Global layer** (`~/.claude/`): rules, `PreToolUse`/`PostToolUse` hooks — `wiki-guard` (on `gh pr create|merge`), `no-conflicts-guard`, `worktree-guard`, `checkout-guard`, `coderabbit-pacing-guard`, `wait-merge1-guard`, `fixy-guard`; the `wiki`, `cave`, `html-sync` skills.
- **`scripts/local-trigger.mjs`** — fire any workflow four ways (A `gh workflow run`, B `act`, C direct POST with `dry_run:true` default, D the npm script); `--no-dry-run` refused when `DATABASE_URL` resolves to `PRODUCTION_DB_HOST`.
- **nulogdash** — `FEATURE_META` inventory ↔ filesystem scan with bidirectional drift warnings; sweep runner (mints a Clerk bearer from `CLERK_SECRET_KEY` + the E2E user); four states `pass | fail | blocked | not_run`; deluxe HTML report (Chart.js donut + filter); admin console with a `pipelines` tab (four category sections: model pipelines, paper trading, GHA, Modal) and a dry→live two-action browser trigger (server-minted single-use token + typed name + prod-DB guard + rate limit).

---

## 7. The accountability layers

### 7.1 Paper portfolios (8 phases shipped; policy v4)

Eight $10k accounts — `t1 t2 risk macro quant chair` + baselines `equal` (Core 50) and `spy` (holds `IVV`). Fixed watchlists (501 seed rows). Per-account preference vectors (`PAPER_POLICY`); `quant` makes **zero** model calls by construction. Run loop: LOAD → MARK → SCREEN → RANK → PROPOSE → CLIP → (ARBITRATE: one model call per borderline candidate; veto/downsize/confirm; unparseable = confirm) → FILL → PERSIST, one transaction per account per run, idempotent on `(account, trade_date, slot)`, a DB trigger rejecting buys outside the active watchlist. Mirrors to Firestore (non-fatal), reconciles at `settle`, scores CAGR/vol/Sharpe at settle. v3/v4 (PRs #204, #213): persona comparators replace the alphabetical tie-break, CHAIR plans from a ≥60% consensus of the other five seats' fills, 15–20-name holdings floor from persona starter books, deterministic `thesis`/`invalidation` on every buy. **Plus** an `engine` account whose pure decision core exists but whose run loop doesn't.

### 7.2 Followed-tickers benchmark

Monthly freeze of the 10 most bearish + 10 most bullish cards → daily scoring through backtest/signal/council → seven horizons (`d1 w1 m1 m3 m6 ytd y1`) with horizon-scaled dead bands (0.5% → 8%) into `hit|miss|flat|void`, rates under **n=30** shown as insufficient, four baselines (coin flip, always-long, SPY, backtest prior), reasoning quality graded *separately* by an outcome-blind judge on a different model. Prices follow a freshness-bounded chain `live_prices → Alpaca latest trade → daily_bars`, each tagged with `price_source`; a horizon exits on its own trading-day offset and a missing close **voids** it rather than borrowing a later one.

### 7.3 Portfolio intelligence

Watchlist-scored health: weights 0.36 signal / 0.24 direction / 0.20 diversification / 0.20 freshness (rebalanced in #135), built from `t1` cards with a per-card **read-time** freshness weight; gcp3's route has never existed so the local scorer is the only path; response carries `X-Portfolio-Health-Source: upstream|local`.

---

## 8. Identity, billing, privacy

- **Clerk is the entitlement source of truth** (`publicMetadata.subscription_status` → `tierFromStatus`: `active|trialing|past_due → pro`). Stripe webhooks write into Clerk; there is no billing DB. `FEATURE_TIER_MAP` + `hasEntitlement()` gate every feature.
- **Overrides** live in portal-only `lib/subscription-admin.ts` (`resolveTier`): nulogdash admins and beta testers → `pro`, checking the Clerk *primary verified* email only. `lib/subscription.ts` must stay byte-identical to mobile (`shared-drift-check` enforces it).
- **Admin console gates:** `isNulogdashAdmin` (read) and `canPerformAdminAction` (+`twoFactorEnabled`). Clerk MFA is Pro-only ($25/mo), so a self-implemented TOTP was decided instead.
- **Privacy:** cookie consent (`nu_consent`, `consent_records`), express ToS/Privacy consent at sign-up (`legal_consent_events`), DSR endpoints (`privacy/{export,profile,delete,rectify}` → `privacy_requests`), first-party attribution (`nu_attrib`, analytics-consent-gated), hash-derived disclaimers + `disclaimer_acks`.
- **Engagement:** `retention/{streak,digest-email,trial-nudge}`, `referral` (codes in Clerk metadata), `push/register`, `launch/remind` (Resend + Discord). **These internals are not documented in the wiki** (see P97).

---

## 9. Data layer (Neon Postgres, 43 tables declared in `schema.sql`)

| Domain | Tables |
|---|---|
| Signals | `ticker_universe`, `ticker_cards`, `signal_cache`, `holdfold_cache`, `signal_digest_cache`, `user_digest_cache`, `pending_signals`, `live_prices`, `analyze_cache` |
| Bars + engine† | `daily_bars`, `engine_runs`, `engine_structure`, `engine_detector_hits`, `engine_forward_returns` |
| Council + grounding | `council_sessions`, `council_messages`, `council_verdicts`, `council_usage`, `corpus_chunks`, `grounding_pack`, `grounding_misses`, `backtest_hit_rates` |
| AI cost/cache | `nuai_usage`, `precomputed_ai`, `public_demo_cache`, `public_demo_usage`, `pipeline_run_log` |
| Paper | `paper_accounts`, `paper_runs`, `paper_watchlists`, `paper_positions`, `paper_orders`, `paper_nav`, `paper_journal` (not applied to prod) |
| Followed | `followed_ticker_picks`, `followed_ticker_observations`, `followed_ticker_scores` |
| User/legal | `watchlist_items`, `consent_records`, `legal_consent_events`, `disclaimer_acks`, `privacy_requests`, `user_attribution` |
| **Not in `schema.sql` but live in the same DB** | `comments`, `invoices`, `processed_webhook_events`, `rate_limit_counters` (`invoices` may be another app's PII) |

Migration model: `npm run db:migrate` re-applies `schema.sql` (`CREATE TABLE IF NOT EXISTS`, additive) on `prebuild`. SQLite mirror is **generated** (`gen-sqlite-schema.mjs`, CI-checked); `backup-to-sqlite` is a one-way export; `test/db-parity` contract-tests 10 of 14 `lib/*-db.ts` modules on both engines.

---

## 10. Testing and quality

Vitest in three projects — `unit` (77 files under `__tests__/` on main), `components` (jsdom), `live` (opt-in; real model calls, serial, retry 1, skips loudly without a key) — plus `db-parity`, a Neon-branch `integration` lane, and a Playwright layer (`e2e/{preflight,health,ci,frontend}`, credential-gated, route-interception fault injection, a cold-context project that found the Clerk dev-handshake redirect loop). Guiding rule: *a test that can fail for reasons unrelated to the code must not block the default suite*; pair every live suite with a deterministic stub twin; assert absence structurally (`toHaveCount(0)`), and mutation-check any absence assertion.

---

## 11. Health snapshot (as of the cited dates)

| Subsystem | Working | Dark / broken / unproven |
|---|---|---|
| Council + grounding | six-seat deliberate, repair loop, 4-tier grounding, real corpus | model IDs churn weekly; no live-model golden tests in CI; zero-data fabrication open |
| Signals | cards for 932/933; ranking; freshness check workflow | score validity unmeasured; engine shadow-only; host drift |
| Hydration | GHA lane exists + alerting | secrets/credential state ❔; Modal lane undeployed |
| Portfolio health | local scorer (always the live path), freshness-aware | upstream never existed; hydration-coupled |
| Paper portfolios | engine + cron + metrics + dashboard | first real runs only 09-26; every account negative in backtest |
| Followed-tickers | repaired 10-04 | had **never produced data**; first freeze a human step |
| Billing | checkout code, entitlements, admin/beta override | portal webhook endpoint registration ❔ |
| Pipelines | 17 GHA workflows | Modal 1/6; GCP 0/3; afternoon pipeline calls 4 absent routes |
| Mobile parity | ~66% headline (last measured 2026-08-11) | engine, paper, followed, nulogdash are portal-only |

---

## 12. The 150 pain points

P01–P100 were written 2026-10-07 from the sources in §0. P101–P150, added
2026-10-10, are sourced from `docs/db-writes-per-day.html` — a trigger→job→store→page
census built by reading every cron/scheduler definition and every nav-page data
fetch across `nuwrrrld-portal`, `gcp3`, `mcp-finance1`, `homebase`, and
`deploy/aws-modal-news`. That doc's own footer lists seven things it could not
reconcile from static reading alone; those gaps are carried into P148 below
rather than silently dropped.

### A. Signals and scoring (P01–P14)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P01 | The recommendation score is four booleans (RSI>55, MACD hist>0, price>SMA20, vol>1.2×) → **nine reachable values**; 24 stocks tied at 100 so "top 10" is a tiebreak. The card scorer has the same shape (~12 distinct values, alphabetical ties until #204). → continuous score, fitted weights | `concept-unvalidated-recommendation-surface`†, `entity-paper-portfolios` | 🔴 | Open |
| P02 | Nothing validates that the score predicts anything; `lib/backtest.ts` is a client for a separate service and returns `null` unless `SIGNALS_ENGINE_URL` is set. → in-repo forward-return harness (`engine_forward_returns` now exists to build on) | `entity-backtest-engine`, `concept-unvalidated-…`† | 🔴 | Open |
| P03 | No fundamentals, earnings dates, or multi-timeframe input anywhere (`earnings`, `peRatio`, `marketCap`, `revenue`, `fcf` match zero files); a score of 100 the day before a print is indistinguishable from a healthy trend | deficiencies #2, #10 | 🟠 | Open |
| P04 | No risk model: no sizing, stops, Kelly, drawdown — the only `ATR`/`position_size` hits are a comment and an analytics event name. The vocabulary of rigor exists; the capability doesn't | deficiencies #6 | 🟠 | Open |
| P05 | No liquidity or market-cap floor: a $4 microcap ranks beside a $430 large-cap; 60 "hard to track" tickers sit at the pipeline's own thresholds | deficiencies #7, `hardest-tickers-to-track` | 🟠 | Open |
| P06 | `ticker_universe` has no sector column; **81.1% (757/933)** of the universe is unclassifiable, so sector rotation had to be inferred from stock aggregates | `entity-ticker-universe-pipeline`† failure 13 | 🟠 | Open |
| P07 | `sectorCapPct` (0.15–0.35) is *actively enforced* by the paper engine against a hand-maintained 176-ticker map (18.9%) — a risk control that reads as enforced and is unenforceable for the rest. The most dangerous kind: the guardrail appears to exist | `concept-unvalidated-…`†, `entity-paper-portfolios` | 🔴 | Open |
| P08 | `confluence` drifted: Modal runs the full 7-detector signed port, GHA runs the pre-port 2-indicator vote; the parity test pins RSI/MACD/ADX/vol but **not confluence**, so a stored card's `score`/`action`/`state_key` depends on which host wrote it. Every stored card is `hydrate-local` ⇒ Bollinger/Stochastic/OBV-CMF/MA-cross families never reached a card. → one server-side confluence | `concept-signal-engine-host-parity` | 🟠 | Open |
| P09 | Unpinned data contract: lookback 365 (Modal) vs 120 (JS) changes volatility percentiles; `feed` resolves from the Alpaca *plan* (an upgrade shifts every indicator with no diff); `hydrate-local` omits `adjustment=split` that Modal sends | `concept-signal-engine-host-parity` | 🟡 | Mitigated (constants JSON; Modal copy still separate) |
| P10 | Five signal producers (gcp3, hydrate-local, Modal port, `locrun`, the TS engine) with no declared source of truth; the engine's promotion goal, kill line and minimum sample size are **blank by design** until set by the owner *before* results exist | `entity-signal-engine`†, `decision-engine-shadow-mode-first`† | 🟠 | Open |
| P11 | The engine is unproven live: never run end-to-end until 09-26, its automatic `workflow_run` trigger hadn't fired by 09-27, `ma-cross`/`ichimoku` lack the T6 golden-fixture parity gate (must stay shadow-only), the volume-feed choice (IEX vs consolidated) changes which holds fire, and three research levers wait on a leg start index. The `engine` paper account has only its pure core | `entity-signal-engine`†, `incident-2026-09-27-engine-nightly-set-e-exits`† | 🟡 | Open |
| P12 | Upstream failures are logged but never surfaced: Finnhub sentiment 403 on every symbol and gcp3 refresh 401, yet the run printed `Done. 929 signals`. A scan missing its whole sentiment input presents as success — graceful degradation applied past its useful limit | deficiencies #8, `concept-graceful-degradation` | 🔴 | Open |
| P13 | 86 of 171 active ETFs (50%) are leveraged/inverse/option-income; the `universe` filter protects only `topCards()`, so breadth stats and the raw scan path double-weight underlyings and invert signs | `entity-ticker-universe-pipeline`† failures 10, 15 | 🟡 | Mitigated (topCards only) |
| P14 | Share-class duplicates: `BRK.B`/`BRK-B`, `BF.B`/`BF-B` are two rows per security (`normalizeTicker` accepts both, canonicalizes neither); the dot form makes yfinance report a live mega-cap as delisted. Vendor-boundary half fixed; key canonicalization touches enqueue/drain/watchlist | deficiencies #9, failure 14 | 🟡 | Mitigated (duplicate rows open) |

### B. Data ingestion and universe (P15–P26)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P15 | The nightly hydration cron **never once hydrated the universe**: 11 consecutive red runs on its own missing-secret guard (the sync script from PR #74 was never run), `max(bar_date)` frozen 15 days, no alerting. Phase-1 alerting shipped (#101); the wiki doesn't record that the secret sync was ever run | `incident-2026-09-03-nightly-hydration-dead-15-days` | 🔴 | ❔ |
| P16 | Modal: 1 of 6 apps deployed. `nuwrrrld-hydration` and `nuwrrrld-precompute` secrets don't exist so `modal deploy` would fail at secret resolution; `modal_app.py` still reads its own constants copy, not the JSON twin | `modal-pipeline-status`, `incident-2026-08-18-modal-under-recommended` | 🟠 | Open |
| P17 | Modal-vs-GHA overlap on the stock lane is unresolved (deploying Modal would double-fire, the same class as the precompute collision); `modal secret create --force` replaces a secret **wholesale**, so syncing one key can wipe the others — hence a human step | `modal-pipeline-status` Finding 2, `entity-ticker-universe-pipeline`† failure 3 | 🟠 | Open |
| P18 | `live_prices` covers ~176 of 933 tickers (the paper watchlist union); the followed-tickers benchmark skipped ~85% of its picks until a fallback chain was added | `entity-live-price-tier`†, `incident-2026-10-04-…`† | 🟠 | Mitigated |
| P19 | `live_prices` stores **one row per ticker**, no history, **no source/feed column**, no staleness badge — a missed daily observation can't be backfilled, a halted feed shows its last tick forever, and WS vs Alpaca writes are indistinguishable | `entity-live-price-tier`†, `concept-followed-tickers-tracking` | 🟠 | Open |
| P20 | Every `homebase` worker is undeployed (signals scan, `modal_drain`, Finnhub WS). The watchlist-add → `pending_signals` → drain loop therefore has no confirmed scheduler; the WS symbol set is hardcoded, and a single `min_containers=1` container is a SPOF | `modal-pipeline-status`, `decision-pending-signals-queue` | 🔴 | ❔ |
| P21 | Universe lifecycle is manual: `prune-universe.mjs` run by hand (48 deactivated); newly listed names (`SKHY` 28–36 bars, `VSCO` 21) hard-fail the 40-bar floor and delisted names linger until someone probes; 23 OTC ADRs/mutual funds can never be carded | `entity-ticker-universe-pipeline`† failure 12, `hardest-tickers-to-track` | 🟡 | Open |
| P22 | The universe is a portfolio, not an index: Yahoo export (680) ∪ partial large-cap seed (301), no index-membership column, so breadth is non-reproducible against any benchmark | deficiencies #10 | 🟡 | Open |
| P23 | gcp3 dependency fragility: a hardcoded Cloud Run host fallback; `/signals/MOO` 503; `/signals/{ticker}/chat` 404; `/api/portfolio/*` never implemented (47 days from first confirmation to workaround — "fixed in a repo we can't deploy" was indistinguishable from fixed) | `incident-2026-07-26-portfolio-health-endpoint-missing` | 🟠 | Mitigated (local fallbacks) |
| P24 | Three overlapping caches (`signal_cache` per-ticker, `holdfold_cache` global blob, `signal_digest_cache`) are unconsolidated, and the single-ticker path has no freshness contract of its own | `entity-signal-data-plane` | 🟡 | Open |
| P25 | The yfinance→Alpaca fallback rule is specified for every host but its landing in `homebase`, `signals-app`, `gcp3`, `mcp-finance1` is tracked in an external report, not confirmed here; Alpaca keys have lived only in local `.env.local` on some hosts | `~/.claude/rules/market-data-fallback`, `incident-2026-10-04-…`† | 🟠 | ❔ |
| P26 | ETF cards sourced from gcp3 fill 1 of 5 taxonomy inputs → `dataQuality 0.20` vs the 0.8 explain floor; reconciled only *implicitly* (the hydrate lane wins the tie-break), with the gcp3-vs-hydrate engine comparison (54-ETF litmus) still a plan | `concept-signal-engine-host-parity` | 🟡 | Mitigated |

### C. Scheduling and automation (P27–P38)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P27 | `afternoon-pipeline.yml` calls four routes (`signals-refresh`, `council-run`, `theses-score`, `council-validate-distribution`) that **don't exist in the repo** (confirmed absent from main's route list) — merged non-functional since 2026-08-14; `council-validate-distribution` has no `dry_run` contract | `decision-afternoon-pipeline-cron-split`, `pipeline-route-status-issues` | 🟠 | Open |
| P28 | `CRON_SECRET` was unprovisioned on GHA and in `.env.local`, and `CRON_SECRET`+`IP_HASH_SECRET` were missing from Vercel production on 09-12 | `pipeline-route-status-issues`, `entity-billing` | 🟠 | ❔ |
| P29 | Three of four named schedulers never fired: GCP Cloud Scheduler 0/3 (targets nonexistent routes), Vercel crons never wired, Modal 1/6 | `decision-afternoon-pipeline-cron-split` (census 09-04) | 🟡 | Open |
| P30 | **GitHub cron starts 30–90 min late**, and three separate pipelines gated on the wall clock: the paper slot gate (exact-minute match → all 38 scheduled runs `skipped`), the followed-tickers track gate (hour 15 only → skipped daily), the afternoon gate. Fix pattern: resolve from `github.event.schedule` | `incident-2026-09-22-paper-portfolios-slot-gate-never-matched`, `incident-2026-10-04-…`† | 🔴 | Mitigated |
| P31 | **A skipped job reports green.** The paper workflow stayed green for 38 runs while arbitration never executed once; the followed-tickers benchmark produced zero rows with every workflow "passing". The gate and the status line must agree | same | 🔴 | Mitigated |
| P32 | The "verify secrets" precheck used `gh secret list` with the default `GITHUB_TOKEN` (no secrets scope → 403), so runs failed with a message that looks like a missing secret. Fixed workflow-by-workflow (paper, then followed/judge/afternoon), not through a shared template | `incident-2026-10-04-…`†, `entity-paper-portfolios` | 🟡 | Mitigated |
| P33 | Failure-issue noise: 35 near-duplicate open issues accumulated (all one defect); the `pipeline-failure` label didn't exist so the notify job itself failed (two red jobs, no issue) | `entity-paper-portfolios`, `pipeline-route-status-issues` #4 | 🟡 | ❔ |
| P34 | The same job on multiple hosts: free-model refresh on Modal (Mon 09:00) **and** GHA (Mon 06:17, intentional redundancy); `precompute-ai` was scheduled on both at `10 0 * * *` (a latent double OpenRouter spend, de-scheduled in #116) | `incident-2026-09-04-precompute-ai-double-schedule` | 🟡 | Mitigated |
| P35 | Bare `cond && action` under `set -e` is a recurring workflow-glue hazard (`engine-nightly` Summarize step failed a dry run); no `actionlint`/`shellcheck` gate exists, and the fix was verified only locally | `incident-2026-09-27-engine-nightly-set-e-exits`† | 🟡 | Mitigated |
| P36 | **Merged ≠ deployed ≠ configured.** Pipeline routes were untracked in git so production 404'd; PR #119's admin-Pro fix "shipped" while `NULOGDASH_ADMIN_EMAILS` was never set in Vercel (Free for two days, no error); a Stripe price-ID repair reached docs but never `.env.local` | `entity-billing`, `entity-ticker-universe-pipeline`† | 🔴 | Open (pattern) |
| P37 | The production-DB guard (`lib/pipeline-db-guard.ts`) is **opt-in**: `PRODUCTION_DB_HOST` is unset in production, so the guard is inert and a local run with prod credentials writes to prod; one route (paper) shipped without it at all | `entity-paper-portfolios` | 🟠 | Open |
| P38 | Secret sync is manual across four hosts (GHA, Vercel, Modal, GCP) with silent-failure footguns: `gh secret set --body -` stored 1-character secrets (`gh secret list` can't detect it); non-interactive `vercel env add` on an existing var silently declines | `incident-2026-08-17-e2e-ci-cascade`, `entity-ticker-universe-pipeline`† failure 5 | 🟠 | Open |

### D. AI — Council, models, grounding (P39–P52)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P39 | **One 50-request/day OpenRouter key feeds everything**: interactive council/nuai/brief, precompute, 20 followed-ticker verdicts/day, the weekly judge, grounding extraction (cap 40), refresh probes, and the paper arbitration budget. Model failures are *correlated* (every model 429s at once), so the chain can't help; the key's tier isn't even confirmable (`limit: null`); the $10-credit lift to 1000/day isn't taken | `concept-free-tier-resilience`, `decision-precompute-ai-at-quota-reset` | 🔴 | Open |
| P40 | `SEAT_MODELS` rots on a ~monthly cadence — dead/paid/403/429-everywhere primaries on 08-18, 09-02, 09-07, 09-11 and 10-02 — because it's a human-edited literal with no scheduled maintainer; the weekly audit only *warns* (exit 3 → `::warning::`), nothing fails a build | `entity-openrouter-client` failures 5, 8, 10–11, 13 | 🟠 | Open |
| P41 | Vendor concentration returned after PR #211: T2 **and** RISK both sit on poolside, so one vendor outage degrades two seats (the chain once held four `nvidia/*` entries — nominal depth 4, real depth 1) | `entity-openrouter-client` | 🟡 | Open |
| P42 | Latency budget is unresolved: 20 s/model × chain up to ~80 s/seat in the worst case; CHAIR hit 20.9 s and **26.8 s** against the 20 s SLA, and the only suite that measures it is excluded from CI | `incident-2026-09-11-model-chain-latency-budget-flake` | 🟡 | Open |
| P43 | CHAIR synthesis is the one hard dependency: its failure 503s the entire six-seat deliberation while every other dependency degrades | `entity-ai-council`, `concept-graceful-degradation` | 🟠 | Open |
| P44 | Reasoning models that emit chain-of-thought *as content* burn their token budget narrating instead of producing the four fields; the empty-200 fix stops the silent failure, not this one, and a crude strip would break the prose-only seats | `entity-openrouter-client` failure 9 | 🟡 | Open |
| P45 | **Zero-DATA fabrication:** when gcp3 returns nothing, T1 invents a quote and price levels — the "never invent evidence" instruction defines no behavior for the empty-grounding case. In a financial product this is the worst class of AI defect | `entity-ai-council`, `entity-openrouter-client` failure 9 | 🔴 | Open |
| P46 | The most-seen Council surface is a **hand-written mockup** (`CouncilScrollDebate.tsx`) nobody executes — mislabeled NVDA vs XLE for ~7 weeks and rendered at 2:1 contrast; the live landing sample additionally depends on gcp3 `/signals/MOO` (503), the portal's OpenRouter key (401 on 09-04), and MOO isn't in `ticker_universe` at all | `entity-ai-council`, `concept-composited-contrast` | 🟡 | Mitigated (contrast); sample ❔ |
| P47 | **Caller/route contract drift is undetectable by the suite:** `/api/council` changed shape in the four-field migration, only one of two callers followed, and "Go Deeper" showed "empty response" for ~6 weeks — billing a full model call each time — while tests stayed green. Nothing asserts each caller still reads what the route returns | `incident-2026-08-31-signals-go-deeper-contract-drift` | 🟠 | Open |
| P48 | Grounding corpus edges: the two imported news docs are time-sensitive with **no freshness flag**; whether Tier 2 `search_terms` is ever populated is unknown; no guard stops a prod compile against `sample/`; pack rows from replaced chunk ids linger until a pruning PR (which deletes rows in Neon) ships | `entity-grounding-compiler`†, `entity-grounding-tier-ladder` | 🟡 | Open |
| P49 | Compile economics: one LLM call per chunk, capped at 40/day; content-addressed ids aren't edit-local (a prepend changes 26/26 ids, a mid-insert 14/26), so a small corpus edit can mean days of quota to re-extract | `entity-grounding-compiler`† failure 6 | 🟡 | Open |
| P50 | The interactive AI routes (`nuai`, `brief`, `health-ai`) write no `pipeline_run_log` row and nothing anywhere records tokens or cost (`$0` vs `⚠ paid` is the whole model); a `⚠ paid` row or a fallback spike fails nothing; `precompute-ai` fallback depth is invisible; early-return runs log nothing | `entity-model-usage-log` | 🟡 | Open |
| P51 | Public unauthenticated AI surfaces (`council/public`, `council/sample`, `signals/card`) are cost/abuse surfaces protected by an IP quota, a 6h cache and server-built prompts; `signals/card` already had a 5× response-amplification bug. A grep can't prove a property is absent | `concept-public-surface-audit` | 🟡 | Mitigated |
| P52 | No live-model golden tests in CI: parsing/critique/validation are unit-tested, but whether a real 7B produces parseable four-field output is not, and seat→model assignment is still unmeasured (Layer-B flag-rate telemetry absent) | `entity-ai-council`, `concept-test-strategy` | 🟡 | Open |

### E. Paper portfolios (P53–P59)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P53 | The feature **never traded until 2026-09-26**: slot gate never matched, secrets precheck 403'd, `live_prices` was empty, v1 thresholds were on a 0–100 scale against −100..100 scores (no ticker could clear a buy); the first real runs then exposed five more correctness defects (stop blocked by turnover cap, same-run re-buy, stale-label race, no price staleness check, universal convergence) | `entity-paper-portfolios`, `incident-2026-09-22-…` | 🟠 | Mitigated |
| P54 | **No evidence the strategies work:** the 22-day local backtest had every account losing (RISK −0.39% … MACRO −3.06%); five names were bought by all six accounts; v2 thresholds are a linear rescale, "nothing has shown these levels trade well" | `entity-paper-portfolios` (PR #204 section) | 🟠 | Open |
| P55 | Per-seat tilts (momentum, inverse-vol, rotation, persistence) need a history `ticker_cards` doesn't keep (one row per ticker+horizon), so RANK is score + persona comparators; a sell is always a full exit | `entity-paper-portfolios` | 🟡 | Open |
| P56 | Policy-version stamping raced the deploy: an order executed v1 thresholds under a v2 label because the cron hit the route 2 s after a merge, before the Vercel alias moved; account rows stay stamped `v1` until updated (mitigated by `GET /api/paper/version` + a deploy-wait step) | `entity-paper-portfolios` | 🟡 | Mitigated |
| P57 | `paper_journal` (per-account settle diaries, CHAIR's weekly letter) is declared but **not applied to production**, the diaries are unbuilt, and the written-finding half of Phase 8 waits on weeks of data; the `engine` account's run loop is unwritten | `entity-paper-portfolios`, `entity-signal-engine`† | 🟡 | Open |
| P58 | The shared model-call budget (≤36/run, ≤108/day) appears inconsistent with a 50/day key shared with every other AI consumer — unreconciled on the page; treat as **verify** | `entity-paper-portfolios`, `entity-openrouter-client` | 🟠 | ❔ |
| P59 | Arbitrary constants and masked drift: `BUY_TIE_BAND` 5→3, `NEAR_STOP_FRACTION` 0.8, a 5% RISK trailing stop that fired 21× in 22 days; the Firestore mirror covers only the *active* watchlist, its writes are non-fatal (drift is quiet), and reconcile runs only at `settle` | `entity-paper-portfolios` | 🟡 | Open |

### F. Followed-tickers benchmark (P60–P65)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P60 | The benchmark **had never written a production row**: selection and the judge failed on the secrets precheck, the daily track gate skipped every day (green), and entry prices came from a 176-ticker table. Found by reading tables by hand, not by any alert; plus four latent defects (later-close horizons, thesis-flip always 0, resolved picks re-judged daily, selection never logged) | `incident-2026-10-04-followed-tickers-never-produced-data`† | 🔴 | Mitigated |
| P61 | The first cohort freeze and first forced observation are one-way production writes awaiting the owner; Alpaca keys were in `.env.local` but not the deployed env, so the price chain fell through to `daily_bars`. A `chore(followed-tickers): monthly cohort refresh 2026-10` commit has since landed on main — whether picks reached prod isn't recorded | same | 🟠 | ❔ |
| P62 | The judge's ~20-verdict gold set is irreducibly manual; until it exists the judge column is unfalsifiable, and free-model churn makes judge drift real | `concept-followed-tickers-tracking` | 🟡 | Open |
| P63 | A missed daily observation can't be backfilled (no price history in the DB), and every horizon beyond `d1` depends on gap-free appends — the daily write is the most failure-sensitive step and has no missed-run alarm | `concept-followed-tickers-tracking` | 🟠 | Open |
| P64 | Horizon math trade-offs accepted but live: weekday count ignores holidays (a 2-day holiday voids a scoreable horizon), `daily_bars` closes are split-adjusted while quotes are raw (a split distorts return), Alpaca's last trade is an IEX print not the closing auction | `decision-exact-offset-and-fresh-price-for-followed-tickers`† | 🟡 | Open |
| P65 | The benchmark can't yield decision-grade numbers for months: `y1` isn't readable until ~2027-09, rates under n=30 render "insufficient", and there is no mobile surface for it | `concept-followed-tickers-tracking`, `concept-sync-requirements` | ⚪ | Open |

### G. Portfolio intelligence and watchlist (P66–P70)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P66 | Portfolio health now silently depends on the hydration pipeline: a 936-ticker watchlist graded **C** while claiming "latest bar 2026-09-13" when 882 of 932 cards were 26 days stale. Freshness is now scored and reported, not fixed at the source (which was failing 6 of 7 nights) | `entity-portfolio-intelligence` failure 6 | 🟠 | Mitigated |
| P67 | The score weights (0.36/0.24/0.20/0.20) and the ten-name diversification target are reasoned, not fitted; the eight paper portfolios could now answer "does a Grade-B list behave differently from a D" and aren't wired to | `entity-portfolio-intelligence` | 🟡 | Open |
| P68 | Diversification ignores sector (thirty semiconductor names read as diversified); there are **no holdings or cost basis** — the watchlist is the proxy and the analyzer is equal-weight; a ~1000-ticker watchlist is reachable and is arguably a different feature | `entity-portfolio-intelligence` | 🟡 | Open |
| P69 | `alertThreshold` (priceAbove/priceBelow/signalFired) exists on `WatchlistItem` but nothing evaluates it or notifies anyone | `entity-portfolio-intelligence` | 🟡 | Open |
| P70 | A locally computed score is **unlabelled on mobile** (`usePortfolio.ts` ignores `X-Portfolio-Health-Source`), so mobile presents a portal-computed grade as if from the documented backend | `entity-portfolio-intelligence` failure 5 | 🟡 | Open |

### H. Billing, auth, privacy, security (P71–P78)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P71 | The portal's Stripe webhook endpoint **was not registered** (the account's only endpoint targeted `gcp3-backend` and omitted `customer.subscription.created`), so a completed checkout charged the card and granted nothing; `create-stripe-webhook.sh` exists, whether it ran isn't recorded | `entity-billing` | 🔴 | ❔ |
| P72 | No idempotency guard on `/api/webhooks/stripe`; at-least-once delivery re-runs `syncSubscriptionToClerk()` and re-stamps the customer on every redelivery | `entity-billing` | 🟡 | Open |
| P73 | Entitlements whose only input is an env var **fail closed silently**: an unset allowlist reads as Free with no error (the admin override read Free for two days; the beta list had to be moved into source for the same reason) | `entity-billing` | 🟠 | Mitigated |
| P74 | Clerk free-plan walls: MFA is Pro-only (so a self-built TOTP is the plan, and the admin mutation gate + nulogdash trigger buttons are invisible to everyone meanwhile), no satellite domains (`change_domain` silently no-ops), dev keys on the prod domain once, prod keys in CI once, a dev-instance handshake redirect loop, a fragile `+clerk_test` OTP step in E2E | `decision-self-implemented-totp-over-clerk-pro`, `entity-clerk`, three incidents | 🟠 | ❔ |
| P75 | Entitlement asymmetry vs mobile: the admin/beta overrides are portal-only so the same account reads different tiers per surface; `lib/subscription.ts` must stay byte-identical (the drift gate is the only protection) | `entity-billing`, `concept-mobile-web-parity` | 🟡 | Open |
| P76 | **Four live tables aren't declared anywhere in this repo** (`comments`, `invoices`, `processed_webhook_events`, `rate_limit_counters`); `invoices` looks like a different application's schema and may hold customer PII (row contents unverified) — that app's data is reachable from this repo's connection string | `incident-2026-09-03-unowned-tables-in-shared-neon-db` | 🔴 | Open |
| P77 | The test harness reached for live/destructive things: the sweep POSTed billing routes against a **live Stripe key** (real Checkout Sessions and Customers each run), and `POST /api/privacy/delete` irreversibly deletes the test user's Clerk account — it was saved only by returning 404 to an unauthenticated probe. Now fail-closed/removed | `entity-nulogdash` failures 4, 6 | 🟠 | Mitigated |
| P78 | `.env.local` carries `sk_live_` — the development machine holds a live money key, and local scripts source it (a sweep once used it) | `entity-nulogdash` failure 6 | 🟠 | Open |

### I. Testing and observability (P79–P84)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P79 | CI has long carried known-red checks that get merged past: `shared-drift-check` (cross-repo), `Cloudflare Pages` (red since #37; should be disabled via API), four `e2e` shards (GCP WIF never provisioned) — a normal red signature trains everyone to ignore a new one | `known-bugs`, `docs/caveats/…portfolio-liveness…` | 🟡 | ❔ |
| P80 | nulogdash's status model hides age: `blocked` for 40 days and `blocked` today render identically (that's how four real bugs lived inside an honest "not our fault"); `expectStatus` can turn a real defect green; probing undocumented routes nearly fired `privacy/delete` | `incident-2026-09-11-nulogdash-blind-sweep` | 🟡 | Open |
| P81 | The `live` suite is outside CI, the Playwright tier is credential-gated and **skips on fork PRs**, the OTP login step is the most fragile link, and test-isolation debt surfaced on PR #123 (filed to manual-todo) | `concept-test-strategy`, `entity-playwright-e2e` | 🟡 | Open |
| P82 | No coverage measurement ("well tested" is a feeling) and component tests have shown timing flakiness (`StatCounter`); undecided whether to fake timers or stop asserting animation timing | `concept-test-strategy` | ⚪ | Open |
| P83 | Run-coverage status exists but is wired to one pipeline: only `hydrate-universe` calls `computeRunStatus()`; a uniform 0.95 threshold is applied to pipelines with very different natural flakiness; `expected: 0` reads `ok` even when the caller passed a wrong count | `concept-run-coverage-status`† | 🟡 | Open |
| P84 | **Detection is by human reading, not alarm:** the hydration outage (15 days), the dead paper cron (38 runs), the empty followed-tickers benchmark, a dead council seat, and a blind sweep were each found by someone querying tables or logs. Need freshness/coverage alarms that fail red *and* open one deduplicated issue | five incidents | 🔴 | Open (pattern) |

### J. Database and schema (P85–P89)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P85 | No real migration framework: `schema.sql` re-applies on `prebuild` and `CREATE TABLE IF NOT EXISTS` is a **no-op against an existing table**, so the file silently diverges from production (`signal_digest_cache.created_at` undeclared since launch; three more columns drifted; additive-only, and `paper_journal` shows migrations aren't uniformly applied) | `incident-2026-09-11-sqlite-backup-dead-since-launch`, `entity-sqlite-backup` | 🟠 | Open |
| P86 | The SQLite backup was dead 7/7 runs after launch, and is a weak safety net: one-way (no restore), `numeric`→`REAL` loses precision, 14-day artifact only (no durable archival), files can carry Clerk IDs/IP hashes/consent records, and it depends on Node's still-experimental `node:sqlite` | `entity-sqlite-backup` | 🟡 | Open |
| P87 | `test/db-parity` covers 10 of 14 `lib/*-db.ts` modules; the rest use `unnest()`/`= ANY()`/`string_agg(DISTINCT)`, and a live SQLite dev mode would touch 26 files that import the Neon-only client | `entity-db-parity-suite` | 🟡 | Open |
| P88 | No retention policy on append-only tables (`pipeline_run_log` ~365 rows/yr/pipeline, `grounding_misses`, usage tables) | `entity-model-usage-log` | ⚪ | Open |
| P89 | A production build can't be verified in a worktree: the prebuild migrate needs a database URL, Turbopack rejects a symlinked `node_modules`, and the webpack build trips on an unresolved `firebase-admin` install — CI is the only real build check | `entity-signal-engine`† | 🟡 | Open |

### K. Dev workflow, process, parity, docs (P90–P100)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P90 | **Concurrent sessions share a working tree** and nothing prevents it: a second session switched the branch three times and scattered PR #89/#91 files; another pushed two commits to a branch the first session was driving; a model handoff left the tree different from the one described. (Right now this checkout has two untracked docs from another session) | `incident-2026-08-16-…`, `incident-2026-09-14-…`†, `docs/caveats/2026-09-27-…` | 🟠 | Open |
| P91 | Guard holes and false positives: `worktree-guard` caught `git checkout -- .` but **not** the scoped `git checkout -- <paths>` or `git restore` (13 files of foreign work destroyed); writing *about* a destructive command then tripped the guard. A guard that warns on the careless spelling and misses the careful one certifies the careful path | `incident-2026-09-14-…`† | 🟠 | Mitigated |
| P92 | Handoffs fabricate verification: the old PR template pre-checked "build succeeds / tests pass" boxes; PR #129 claimed a build that had just failed and tests that never ran. `/maxtoke` — the command whose purpose is downgrading model tier — doesn't carry the handoff contract yet | `incident-2026-09-14-…`† | 🟠 | Mitigated |
| P93 | The wiki is the control surface and it lags: this branch's wiki is 23 PRs and 8 pages behind main; `overview.md` is dated 2026-07-20 and still lists retention/nuai as "not documented" and "no CI test job"; `index.md` says last updated 09-15; `concept-test-strategy` still claims nothing runs the suite in CI and lint is broken, which PR #48 fixed. Orientation only helps if the page is current | `overview`, `index`, `concept-test-strategy` | 🟡 | Open |
| P94 | Wiki mechanics cost time: `log.md` is ~90 KB and conflicts on every parallel PR (a union-merge attribute landed in #157), and the parity headline must be recomputed in **two repos** on every PR (the last measured number, ~66%, is from 2026-08-11) | `concept-wiki-led-development`, `multi-branch-optimization` | 🟡 | Mitigated |
| P95 | Mobile parity is drifting by construction: the engine, paper portfolios, followed-tickers, nulogdash, beta, and the Fibonacci ladder are portal-only; `lib/shared` is "shared" only while byte-identical; mobile has no equivalent of any accountability layer | `concept-mobile-web-parity`, `concept-sync-requirements` | 🟡 | Open |
| P96 | Docs sprawl: 100+ files in `docs/`, many dated HTML "snapshots" next to living docs with no marker of which is which (`docs-inventory.md` exists; the wiki itself flags `live-data-wiring.md` as an archive candidate) | `docs-inventory`, `entity-signal-data-plane` | ⚪ | Open |
| P97 | Whole engagement surface is undocumented in the wiki: `retention/{streak,digest-email,trial-nudge}`, `referral` (free-month reward in Clerk metadata), `push/register`, `launch/remind`, `attribution` — "awaits future ingest" since July | `overview`, `index` | 🟡 | Open |
| P98 | Process weight: nine project commands plus a dozen global rules/hooks/skills mean a change routinely traverses wiki-guard, no-conflicts, worktree, coderabbit-pacing, wait-merge1, fixy and cave logic; the manifest of which rules are active doesn't exist, so rules-on-disk can drift from rules-in-effect | `concept-global-automation-layer` | ⚪ | Open |
| P99 | Known unaudited command hazards: `/bugz`, `/geepr` and others were never audited for the branch-safety vulnerability that wiped `/bugmerge1`; nothing yet enforces that a command *orients* from the wiki before changing code | `entity-dev-command-suite`, `incident-2026-08-06-…` | 🟡 | Open |
| P100 | Review-bot dynamics: CodeRabbit is push-triggered with a per-PR budget and plan gates (free-plan private repos get summaries only; public repos under 10 stars need manual triggers), so "no review" is often not a rate limit; and PR #123 merged before its 18 findings were triaged (cleaned up in #132). `gh pr merge` also fails locally when `main` is checked out in another worktree | `~/.claude/rules/coderabbit-pacing`, `log.md` (PR #132), caveat 09-27 | 🟡 | Open |

### L. Cross-store write/read architecture (P101–P110)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P101 | 6 of 11 traced nav/public pages (Home partially, Signals, Portfolio-intelligence, Dashboard, Hold/Fold, Portfolio) call gcp3's Cloud Run API directly and never touch Neon — the portal's own "system of record" is not in the read path for most of what a user actually sees | `docs/db-writes-per-day.html` "How each page gets its data" | 🟠 | Open |
| P102 | Hold/Fold (`/dashboard/holdfold`) calls gcp3 `/signals` directly and does **not** call the portal's own `/api/holdfold` route — two independent paths exist to the same data, and the one backed by `holdfold_cache` (already named in P24) is the one the nav page skips, making that table a likely production orphan, not just an unconsolidated cache | `docs/db-writes-per-day.html` | 🟡 | Open |
| P103 | The Firestore paper-trading mirror (`paper/{account}/…`, written 4×/weekday) has zero confirmed readers anywhere in the page-source trace — a live write with no live consumer | `docs/db-writes-per-day.html` | 🟡 | Open |
| P104 | mcp-finance1's whole Firestore pipeline (`analysis/{symbol}` ×15, `summaries/{date}`, 16 docs/weekday) is read by nothing in nuwrrrld-portal's nav — it serves MCP/Claude tool calls in isolation from the product that shares its owner, undocumented anywhere as an intentional split | `docs/db-writes-per-day.html` | ⚪ | Open |
| P105 | `backtest_hit_rates` — the one table behind the public Home page's track-record claim — has a confirmed reader but no confirmed writer anywhere in this census; P02 already says nothing validates the score, and this adds that the number shown to signed-out visitors as proof has no traced pipeline producing it | `docs/db-writes-per-day.html`, P02 | 🔴 | ❔ |
| P106 | gcp3's full schedule spans two unrelated systems — the Cloud Scheduler table (7 jobs + purge) and a separate GitHub Action (`tracker-feed.yml`, 2×/weekday) — with no single place listing both; reconstructing gcp3's total write cadence required reading two different CI/infra systems | `docs/db-writes-per-day.html` | ⚪ | Open |
| P107 | nwf4's planned `alpaca_live_poller` (DynamoDB → portal `live_prices`) and the already-live `homebase/modal_finnhub_ws.py` worker would both claim ownership of `live_prices` once nwf4 ships — the same double-writer shape as P34, but for a pipeline that doesn't exist yet and has no reconciliation plan on record | `docs/db-writes-per-day.html`, P34 | 🟠 | Open |
| P108 | `live_prices`'s only current writer (`homebase/modal_finnhub_ws.py`) sits outside all five repos this census and the atlas read — the most-consumed real-time table in the product has its write path audited nowhere | `docs/db-writes-per-day.html`, P19 | 🟠 | ❔ |
| P109 | gcp3's Firestore is "the project's only datastore" with no analog to Neon's (already-broken, P86) nightly SQLite backup — no documented recovery path exists anywhere read for `gcp3_cache`/`summaries`/`etf_history`/`industry_cache` | `docs/db-writes-per-day.html` | 🟠 | Open |
| P110 | Firestore write volumes for gcp3 and mcp-finance1 ("tens of docs", "~one per tracked ETF") are inferred from route names and code structure, not measured — unlike Neon, which can be queried directly, nobody has run a live count against either Firestore project | `docs/db-writes-per-day.html` | ⚪ | Open |

### M. Dead, redundant, or orphaned writes (P111–P120)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P111 | `gcp3-ai-summary-refresh` (9:35 AM weekdays) is flagged in gcp3's own ops doc as redundant with fetch+bake, yet the Cloud Scheduler job is still live and still firing daily — a known-redundant write nobody has turned off | `docs/db-writes-per-day.html` | 🟡 | Open |
| P112 | `afternoon-pipeline.yml`'s four target routes still don't exist as of 2026-10-10, three days after the atlas (P27) flagged it on 2026-10-07 — the fix window has passed with no change | `docs/db-writes-per-day.html`, P27 | 🟠 | Open |
| P113 | Modal's `universe-hydration` app carries a baked-in `schedule.Cron("5 0 * * *")` in code despite never being deployed — `modal deploy` on it without checking first would create a second, uncoordinated writer into `ticker_cards` alongside the live `hydrate-universe.yml`, with no collision guard found. Sharpens P16/P17 with the exact foot-gun mechanism | `docs/db-writes-per-day.html`, P16, P17 | 🟠 | Open |
| P114 | `homebase/locrun.py` and `refresh-signals.py` write to a Firestore project (`ttb-lang1`) distinct from both gcp3's and the portal's data stores, with zero scheduler trigger found in any of the four repos read — a fourth, uninventoried Firestore project exists, reachable only by manual CLI run | `docs/db-writes-per-day.html` | 🟡 | ❔ |
| P115 | `backup-to-sqlite.yml` produces a new CI artifact file each run rather than updating one durable backup; combined with P86 (dead 7/7 runs after launch, no restore path), there may be zero working backup of Neon in any form today | `docs/db-writes-per-day.html`, P86 | 🟠 | ❔ |
| P116 | `docs/nulogdash-inventory.json`'s generated classification tags `/api/referral` as a Neon dependency; a direct code read found only Clerk calls — the automated inventory tool is stale/wrong for at least one route, raising the question of how many other tags in that 100+-file generated inventory are equally unverified | `docs/db-writes-per-day.html` | 🟡 | Open |
| P117 | `gcp3-nightly-cache-purge` (2 AM daily) deletes expired `gcp3_cache` docs on its own schedule, unsynchronized with the jobs that populate the same collection — a purge racing a slow late-running write has no documented ordering guarantee | `docs/db-writes-per-day.html` | 🟡 | Open |
| P118 | Active-ticker-universe size is cited as ~933 (atlas, 2026-10-07), 1,033 (fin-api doc, same date), and 4,300 (a separate unreconciled research pass) — three live documents on the same system disagree on a basic cardinality, uncorrected against each other | `docs/db-writes-per-day.html`, `docs/fin-api-and-4th-aws-modal-pipeline.md` | 🟡 | Open |
| P119 | `paper-portfolios.yml`'s route still imports `assertNotProductionDb`/`ProductionDbWriteError`, but whether that guard actually permits production writes today was not independently confirmed — P37 says the guard is opt-in and inert generally; the route most exposed to real financial-looking state has never had its own guard behavior specifically checked | `docs/db-writes-per-day.html`, P37 | 🟠 | ❔ |
| P120 | The write-volume bar chart's own numbers are mostly "Est." midpoints, not measured counts (`paper-portfolios`'s real range, 16–90/slot, flattens to one value) — even the newest, most detailed write accounting in the project is substantially guessed; nobody can answer "how many rows did NWF write yesterday" with a real number for more than one pipeline | `docs/db-writes-per-day.html` | ⚪ | Open |

### N. Schema and cache sprawl (P121–P130)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P121 | The schema appendix lists a fourth overlapping signal/digest cache, `user_digest_cache`, beyond the three already named in P24 — and no nav page was found reading it either, the same orphan shape as `holdfold_cache` | `docs/db-writes-per-day.html`, P24 | 🟡 | Open |
| P122 | `pending_signals` (the watchlist-add → drain queue table) has no confirmed writer or reader traced anywhere in this census — combined with P20 (every homebase worker undeployed), the table backing a whole documented feature loop may be write-only-by-nobody today | `docs/db-writes-per-day.html`, P20 | 🟠 | ❔ |
| P123 | `analyze_cache` and `grounding_misses` appear in the live schema with no caller found by the page-source trace — two more candidate-orphan tables alongside `holdfold_cache` and `user_digest_cache` | `docs/db-writes-per-day.html` | ⚪ | Open |
| P124 | `council_sessions`/`council_messages`/`council_verdicts`/`council_usage` are all "on-demand" with no scheduled writer — their row counts depend entirely on user interaction, with no batch job that could backfill or re-derive council history if lost | `docs/db-writes-per-day.html` | ⚪ | Open |
| P125 | `paper_watchlists` is the one table in the paper-trading group whose primary key the schema census couldn't characterize ("—"), unlike every sibling table — a plausible sign it has no natural key or was added without one | `docs/db-writes-per-day.html` | 🟡 | ❔ |
| P126 | Three separate stores (Neon `ticker_cards`, Firestore `gcp3_cache`, Firestore `analysis/{symbol}`) each independently cache the same underlying per-ticker technical signal — P08/P10 cover signal-*producer* drift; this is the caching *layer* itself triplicated across three unrelated datastores | `docs/db-writes-per-day.html`, P08, P10 | 🟡 | Open |
| P127 | nwf4's DynamoDB tables are provisioned at literal free-tier floor capacity (4/4 RCU/WCU, 1/1, etc.) against zero production traffic today — nobody has load-tested whether those caps survive the pipeline's own designed throughput (every-2-minute ingest, every-minute price polling) before it ships | `docs/db-writes-per-day.html`, `docs/fin-api-and-4th-aws-modal-pipeline.md` | 🟡 | Open |
| P128 | `signal_digest_cache` is the only one of the four overlapping caches (P24, P121) confirmed to self-heal via read-through-and-write-back; `signal_cache`, `holdfold_cache`, and `user_digest_cache` have no confirmed read-through logic — consolidating isn't just picking a winner, three have unknown staleness behavior today | `docs/db-writes-per-day.html`, P24 | 🟡 | Open |
| P129 | The nightly SQLite mirror backs up all 36 Neon tables "type-for-type," including every orphan/overlap candidate above — dead schema weight is faithfully backed up and shipped as a CI artifact daily, at the cost of that already-fragile backup job's reliability (P86) | `docs/db-writes-per-day.html`, P86 | ⚪ | Open |
| P130 | No table in the schema carries a documented owner or deprecation marker — `holdfold_cache`, `analyze_cache`, `user_digest_cache`, `pending_signals`, and `grounding_misses` all read, to an outside census, identically to a load-bearing table; nothing signals "safe to drop" vs. "silent dependency" | `docs/db-writes-per-day.html` | 🟡 | Open |

### O. Scheduling surface fragmentation (P131–P140)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P131 | nuwrrrld-portal's own scheduling surface spans two trigger mechanisms — 7 GitHub Actions workflows plus whatever Vercel cron config exists (P29 already says Vercel crons never wired) — so even within one repo, "what's scheduled" requires checking two systems where one is confirmed broken | `docs/db-writes-per-day.html`, P29 | 🟡 | Open |
| P132 | Across all five repos/surfaces read, four distinct scheduling technologies are in live or planned use (GitHub Actions, GCP Cloud Scheduler, Modal cron, and nwf4's manual-only `modal run`) with no single inventory listing all of them together — this census had to build one from scratch | `docs/db-writes-per-day.html` | ⚪ | Open |
| P133 | nwf4's 7 designed jobs specify sub-minute-to-30-minute cadences an order of magnitude tighter than every other live pipeline (the tightest today is gcp3's chain, ~hourly) — when it ships, nwf4 introduces a scheduling density the rest of the stack has no precedent for | `docs/db-writes-per-day.html` | 🟡 | Open |
| P134 | Of nwf4's "13 verified live" features, all 13 are connectivity checks from one `smoke()` function (`SELECT 1` + DynamoDB `GetItem`s) — "verified live" claims more than the evidence supports; none of the 13 confirms a feature works, only that its target is reachable | `docs/db-writes-per-day.html`, `docs/nwf4-pipeline-status.html` | 🟡 | Open |
| P135 | The portal's `/api/pipeline/*` bearer check is the only enforcement point for 7 live jobs plus 4 non-existent ones (afternoon-pipeline); no route-existence check in CI would have caught those 404s before merge, and nothing stops the next new workflow file from the same mistake | `docs/db-writes-per-day.html`, P27, P112 | 🟠 | Open |
| P136 | No repo declares which jobs are expected to still be running — "live vs. idle vs. broken vs. planned" had to be reconstructed by hand from `.yml` files, Cloud Scheduler configs, and status docs; there's no manifest a monitor could diff to catch a cron silently disabled, generalizing the blind spot behind the 15-day hydration outage and 38 skipped paper runs to every pipeline, not just the two already incident-documented | `docs/db-writes-per-day.html`, `incident-2026-09-03-nightly-hydration-dead-15-days`, `incident-2026-09-22-paper-portfolios-slot-gate-never-matched` | 🔴 | Open |
| P137 | Modal cron vs. GitHub Actions cron for the stock-hydration lane (P17) isn't just a double-fire risk — `modal secret create --force` replaces secrets wholesale, so verifying one scheduler's safety requires touching the other's credential store | `docs/db-writes-per-day.html`, P17 | 🟠 | Open |
| P138 | mcp-finance1's Cloud Scheduler → Pub/Sub → Cloud Function chain is the only pipeline in the census using Pub/Sub as an intermediary; every other pipeline calls its target directly, and this extra hop's purpose (retry semantics vs. incidental) is undocumented anywhere read | `docs/db-writes-per-day.html` | ⚪ | Open |
| P139 | Weekly/monthly jobs (judge-followed-tickers, select-followed-tickers, compile-grounding-pack, nwf4's future accuracy eval) are excluded from every "daily write volume" accounting produced so far — the product's real weekly/monthly write and compute cost has never been totaled anywhere | `docs/db-writes-per-day.html` | ⚪ | Open |
| P140 | `track-followed-tickers.yml`'s cron expresses both an EST and EDT hour (`30 20/19 * * 1-5`) as a manual DST workaround — the same wall-clock fragility already incident-documented for the paper slot gate (P30) exists unfixed in a second workflow, brute-forced rather than resolved from `github.event.schedule` as P30's own fix pattern recommends | `docs/db-writes-per-day.html`, P30 | 🟡 | Open |

### P. Observability and reconciliation gaps (P141–P150)

| # | Pain point → direction | Evidence | Sev | Status |
|---|---|---|---|---|
| P141 | No tool or script found can answer "what did NWF write yesterday" from a live system — this census's own headline number (~3,100 Neon rows/weekday) had to be hand-assembled by reading cron expressions and lib code across four repos, a cost every future "what changed" question will pay again until something automates it | `docs/db-writes-per-day.html` | 🟡 | Open |
| P142 | No prior doc traces schedule → table → page-read-path together; the nearest prior art (`docs/nulogdash-inventory.json`) only tags routes by dependency and was already shown stale on at least one route (P116) | `docs/db-writes-per-day.html`, P116 | ⚪ | Open |
| P143 | 5 of 12 traced app-nav pages (billing, upgrade, pricing, share, founders) read Clerk `publicMetadata` as their *only* data source — Clerk is a single point of failure for roughly half the signed-in app's pages, with no fallback or cache if Clerk is slow or down, unlike Neon-backed pages which at least have a stale-cache pattern | `docs/db-writes-per-day.html` | 🟠 | Open |
| P144 | The public Home page is the only page found fetching three independent sources in parallel with a timeout race (`Promise.allSettled` + 5s); every other page blocks on whichever single source it depends on, including the signed-in Dashboard, which blocks on two sequential-looking gcp3 calls — the resiliency pattern built for the most-visited page was never generalized | `docs/db-writes-per-day.html` | 🟡 | Open |
| P145 | `gcp3-bake`'s AI synthesis (writing `summaries`) is the only non-OpenRouter LLM dependency found in this census — it runs on Gemini while every other AI surface shares the single OpenRouter free-tier key already flagged as a SPOF in P39, and Gemini's own quota/cost/failure behavior was examined by neither the atlas nor this census | `docs/db-writes-per-day.html`, P39 | 🟡 | ❔ |
| P146 | `/dashboard` — the first thing a paying signed-in user sees — renders both headline tiles from gcp3 reads with no Neon-backed fallback; if gcp3's Cloud Run service is down, the primary dashboard has nothing to fall back to, unlike `/dashboard/signals`, which has `signal_digest_cache` as a read-through layer | `docs/db-writes-per-day.html` | 🟠 | Open |
| P147 | `pipeline_run_log` does not appear to distinguish "skipped by the wall-clock slot gate" from "failed" from "succeeded with zero rows" as separate first-class states — P31 fixed the green-while-skipped symptom, but the underlying log schema still requires a human to infer which of the three happened from row counts | `docs/db-writes-per-day.html`, P31 | 🟡 | ❔ |
| P148 | The census's own footer lists seven items it could not reconcile from static reading alone (universe size, the paper-portfolios production-write guard, `live_prices` tick rate, Firestore doc counts, homebase's untriggered scripts, the referral inventory tag, gcp3-read row volumes) — seven open verification gaps from one read-only pass is itself evidence that static reading has reached its limit here; the next step for all seven is a live, read-only probe (`exhaust-local-first`), not another doc | `docs/db-writes-per-day.html` | ⚪ | Open |
| P149 | No owner or on-call rotation is named anywhere read for "a write pipeline silently stopped" — every incident in P01–P100 (the 15-day hydration outage, 38 skipped paper runs, the empty followed-tickers benchmark) was caught by a human manually querying tables; this census confirms the same exposure now extends to at least 3 more live pipelines (gcp3's 7-job chain, mcp-finance1's daily batch, the Firestore paper mirror) that have never been independently checked for silent failure | `docs/db-writes-per-day.html` | 🔴 | Open |
| P150 | This census is itself drift-prone the same way every other snapshot doc in the project is (P93, P96): accurate as of 2026-10-10 reads of five repos, with no mechanism to detect a changed cron, a new route, or a dropped table — the "wiki lags reality" pattern (P93) applies to this doc too, starting day one | `docs/db-writes-per-day.html`, P93, P96 | ⚪ | Open |

---

## 13. Eight patterns behind the hundred

1. **Built-but-never-run.** Hydration cron, paper cron, followed-tickers, Modal apps, GCP scheduler, afternoon pipeline, engine promotion — each was merged, reviewed and "done" while the thing it automates had never produced a row. *(P15 P16 P20 P27 P29 P53 P60)*
2. **Green is a lie when a job can skip.** Skipped = success; gate on the wall clock = skipped daily. *(P30 P31 P32 P84)*
3. **One scarce shared resource, no allocator.** The 50/day OpenRouter key, the 176-name live-price table, and the single Neon project each serve many consumers with no budget or ownership. *(P18 P39 P58 P76)*
4. **Duplicate implementations of one contract.** Confluence ×2, card scoring ×2 vs the `ai_score` ×1, the engine ×1, constants twin, caller-vs-route response shape, `lib/shared` vs mobile. *(P08 P09 P10 P47 P75 P95)*
5. **Guardrails that look enforced.** Sector cap, prod-DB guard, disclaimers, `blocked` status, an allowlist that fails closed. *(P07 P37 P73 P80)*
6. **Silent degradation past its useful limit.** Missing sentiment → "929 signals"; stale cards → a confident grade; a dead seat → the chain answers. *(P12 P40 P66)*
7. **Fixed in code ≠ fixed in prod.** Env vars, secrets, deploy-alias lag, an upstream repo you can't deploy. *(P23 P28 P36 P56 P71)*
8. **Detection by human reading.** Every large failure here was found by someone querying a table. *(P84)*

## 14. If you only fix ten (ordered by risk reduction per effort)

1. **P45** define zero-DATA behavior for every seat (refuse, don't invent) — cheapest high-risk fix.
2. **P84 + P31** one freshness/coverage alarm per pipeline that fails red and files one deduplicated issue.
3. **P39** raise the key ceiling ($10 credit) or give automation its own key — unblocks P58, P49, P61.
4. **P07 + P06** add `ticker_universe.sector` and fail loudly on unmapped symbols.
5. **P12** make a declared-but-empty input (sentiment) exit non-zero.
6. **P71** confirm the portal's Stripe webhook endpoint exists (a paying user getting nothing is the loudest failure).
7. **P76** look at (read-only) what `invoices` holds and decide whose DB this is.
8. **P20** decide who drains `pending_signals` and deploy exactly one scheduler.
9. **P01 + P02** a continuous score and a forward-return harness fed by `engine_forward_returns` — everything else about "recommendations" depends on it.
10. **P90** one worktree per session, enforced by blocking (`checkout-guard --block`), not warning.

---

## 15. Verify the ❔ rows yourself (read-only)

Nothing below writes anywhere. Run from the repo root.

**Step 1 — preflight: gh auth and how stale this checkout is.**

```bash
cd ~/code/nuwrrrld-portal
gh auth status
git fetch origin main -q && git rev-list --count HEAD..origin/main
```
Expect: `gh` logged in, and a number (23 when this was written).

**Step 2 — are the schedulers actually firing? (P15, P27, P30, P60)**

```bash
cd ~/code/nuwrrrld-portal
for w in hydrate-universe.yml engine-nightly.yml paper-portfolios.yml track-followed-tickers.yml select-followed-tickers.yml afternoon-pipeline.yml; do
  echo "== $w"; gh run list --workflow "$w" --limit 5 --json conclusion,event,createdAt -q '.[] | "\(.createdAt) \(.event) \(.conclusion)"'
done
```
Expect: a recent `success` for hydration/engine/paper; for `afternoon-pipeline` expect `skipped` or `failure`.

**Step 3 — which secrets exist by name (never values)? (P15, P28, P58, P61)**

```bash
cd ~/code/nuwrrrld-portal
gh secret list | grep -E 'PORTAL_PUSH_SECRET|ALPACA_API_KEY|ALPACA_API_SECRET|CRON_SECRET|PAPER_CRON_SECRET|PORTAL_URL|DATABASE_URL' | awk '{print $1}'
```
Expect: one name per line; a missing name is the answer.

**Step 4 — Modal: is anything besides `free-model-refresh` deployed? (P16, P20)**

```bash
mamba run -n modal1 modal app list --json
```
Expect: one app (`free-model-refresh`) per the 2026-09-21 doc. If `modal1` isn't a local env name, use the env where Modal's CLI lives.

**Step 5 — which pipeline routes exist in the repo? (P27)**

```bash
cd ~/code/nuwrrrld-portal
git ls-tree -r origin/main --name-only | grep -E '^app/api/pipeline/.*/route.ts$' | sed 's|app/api/pipeline/||; s|/route.ts||'
```
Expect: no `signals-refresh`, `council-run`, `theses-score`, or `council-validate-distribution`.

**Step 6 — duplicate share-class rows (P14).** Command from `docs/stock-recommendation-deficiencies.md` #9:

```bash
cd ~/code/nuwrrrld-portal
node --env-file=.env.local -e "
const {neon}=require('@neondatabase/serverless');const sql=neon(process.env.DATABASE_URL);
sql\`SELECT ticker,active FROM ticker_universe WHERE ticker LIKE '%.%' OR ticker LIKE '%-%' ORDER BY ticker\`.then(r=>console.table(r));"
```
Expect: `BF.B`/`BRK.B` active and `BF-B`/`BRK-B` inactive, per the doc.

**Step 7 — new wiki pages this branch lacks (P93).**

```bash
cd ~/code/nuwrrrld-portal
comm -13 <(ls docs/wiki-portal | grep '\.md$' | sort) <(git ls-tree -r origin/main --name-only | grep -E '^docs/wiki-portal/[^/]+\.md$' | sed 's|docs/wiki-portal/||' | sort)
```
Expect: the 8 † pages.

---

## 16. Source index

Wiki (`docs/wiki-portal/`): `overview`, `index`, `START-HERE`, `log`; entities — `ai-council`, `openrouter-client`, `signal-data-plane`, `ticker-universe-pipeline`, `paper-portfolios`, `live-price-tier`, `nulogdash`, `billing`, `portfolio-intelligence`, `model-usage-log`, `sqlite-backup`, `grounding-tier-ladder`, `grounding-compiler`, `dev-command-suite`, `signal-engine`†; concepts — `signal-engine-host-parity`, `followed-tickers-tracking`, `free-tier-resilience`, `global-automation-layer`, `test-strategy`, `mobile-web-parity`, `sync-requirements`, `unvalidated-recommendation-surface`†, `run-coverage-status`†; decisions — `afternoon-pipeline-cron-split`, `precompute-ai-at-quota-reset`, `engine-shadow-mode-first`†, `exact-offset-and-fresh-price-for-followed-tickers`†; incidents — `2026-08-18-modal-under-recommended`, `2026-09-03-nightly-hydration-dead-15-days`, `2026-09-03-unowned-tables-in-shared-neon-db`, `2026-09-22-paper-portfolios-slot-gate-never-matched`, `2026-09-27-engine-nightly-set-e-exits`†, `2026-09-14-model-handoff-destroyed-foreign-work`†, `2026-10-04-followed-tickers-never-produced-data`†. Docs: `known-bugs`, `pipeline-route-status-issues`, `hardest-tickers-to-track`, `modal-pipeline-status`, `stock-recommendation-deficiencies` (origin/main), `caveats/2026-09-27-engine-concurrent-session-collision`. Repo facts: `proxy.ts`, `package.json`, `lib/db/schema.sql`, `.github/workflows/*`, `app/` — all from `origin/main`.
