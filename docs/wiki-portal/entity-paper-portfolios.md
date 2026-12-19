---
date: 2026-09-13
type: entity
tags: [council, paper-trading, simulation, schema, policy, seed, engine]
sources: [../council-paper-portfolios.md, ../../lib/db/schema.sql, ../../lib/shared/paper-policy.ts, ../../lib/paper-db.ts, ../../scripts/seed-paper-portfolios.mjs, ../../lib/paper-engine.ts, ../../lib/shared/paper-engine-core.ts, ../../lib/shared/paper-sectors.ts, ../../lib/shared/paper-core-books.ts, ../paper-trading-v3.md, ../r02-safe-data-backup-audit-2026-10-21.md, PR#124, PR#127, PR#204]
---

# Entity: Council Paper Portfolios

Eight simulated $10,000 paper-trading accounts — one per council seat (T1, T2,
RISK, MACRO, QUANT, CHAIR) plus two baselines (`equal`, `spy`) — that turn the
[[entity-ai-council]]'s six personas from text-only verdicts into falsifiable
strategies with a real, comparable P&L. Full design in
[`docs/council-paper-portfolios.md`](../council-paper-portfolios.md); this page
tracks what's actually built against that 8-phase plan.

## What it is

### Control accounting evidence — PR #515

The synthetic 2026-12-11 worksheet in `../paper-control-inception.md` verifies
Core 50 and IVV inception shares, residual cash, slippage, and later settle
returns through mocked engine writes. Equal weights apply at inception only;
subsequent marks must not generate rebalancing orders. Live funding and real
PostgreSQL persistence remain unverified.

The design document's prior split-rebasing claim was incorrect: the engine
keeps quantities fixed and does not credit distributions. These are price-only
controls, with unresolved corporate-action distortions, not total-return
benchmarks. This portal-only verification changes no mobile contract; see
[[concept-mobile-web-parity]] and [[concept-sync-requirements]].

- **Eight accounts**, `paper_accounts.account`: `t1|t2|risk|macro|quant|chair|equal|spy`
  (lowercase — distinct from [[entity-openrouter-client]]'s uppercase
  `CouncilSeat`; `lib/shared/paper-policy.ts`'s `ACCOUNT_SEAT` maps between
  them). `spy` actually holds `IVV` (`SPY` itself isn't a registered
  `ticker_universe` symbol).
- **Fixed watchlists** (`paper_watchlists`): a shared Core 50 plus
  25 persona-specific extras per seat, chosen once in the design doc's §2.1 —
  never derived at runtime, so two accounts seeded a week apart stay
  comparable.
- **Persona starter books + holdings floor** (policy v4,
  `lib/shared/paper-core-books.ts`): each trading seat holds at least 15–20
  names (`minHoldings`) chosen from its own watchlist to express its mandate —
  T1 high-beta catalysts, T2 compounders, RISK low-vol defensives, MACRO
  sector/rates/metals ETFs plus bellwethers, QUANT top-scored cards (no
  curated list, by design), CHAIR a seat-weighted sample of the others.
  Replaces the never-bought shared Core 50 seed for the six seats; `equal`
  still holds the Core 50.
- **Preference vectors** (`lib/shared/paper-policy.ts`'s `PAPER_POLICY`): buy/
  sell thresholds, position/sector caps, cash floor, turnover cap, stop rule,
  min holding period, model-call ceiling — one row per trading account,
  mechanical rather than left to the model. `quant`'s `maxModelCallsPerRun` is
  `0` by construction — it is the deterministic control inside the council.
- **The watchlist-membership trigger** (`paper_orders_watchlist_guard_trg`) —
  the first `BEFORE INSERT` trigger this schema has ever had. A buy against a
  ticker outside an account's active watchlist is a bug, not a policy
  decision, and is rejected at the DB level (a `CHECK` constraint can't reach
  another table). Sells are always permitted, so a forced exit on a
  deactivated name still goes through.
- **Idempotent runs** (`paper_runs`, unique on `(account, trade_date, slot)`):
  the correctness property the whole system depends on — a retried cron or a
  manual rerun of an already-run slot must return the existing row, never
  produce a second set of fills.

## Build status (against the design doc's 8 phases)

| Phase | What | Status |
|---|---|---|
| 1 | Schema (6 tables + trigger) + `lib/shared/paper-policy.ts` + `lib/paper-db.ts` | **Shipped** — PR #124 |
| 2 | `scripts/seed-paper-portfolios.mjs` | **Shipped** — PR #127, only actually run against production for real on 2026-09-22 (8 accounts, 501 watchlist rows) — see PR #147's companion wiki incident page (rebase note: same-day PR, merge order matters here) |
| 3 | Deterministic engine + `/api/pipeline/paper-portfolios` | **Shipped** — PR #128 |
| 4 | GitHub Actions cron (4 New York slots) | **Shipped** — PR #137 introduced the schedule; PR #147 repaired its slot window; PR #293 replaces paired UTC entries with one local-time schedule per slot. `PAPER_CRON_SECRET` provisioning and the real account seed remain open, so end-to-end scheduled execution is still unverified. See [[incident-2026-09-22-paper-portfolios-slot-gate-never-matched]]. |
| 5 | Arbitration layer (model veto/downsize/confirm) | **Shipped** — PR #138 |
| 6 | Firestore mirror + reconciliation | **Shipped** — PR #138 |
| 7 | `/api/paper/*` + `/dashboard/council/portfolios` | **Shipped** — this PR (`feat/paper-portfolios-phase-7-api-dashboard`, cut independently from `origin/main`) |
| 8 | Metrics | **Shipped** — PR #140. The written-finding half is unstarted by design — it needs weeks of real run data. |

## Where used

- `lib/db/schema.sql` — `paper_accounts`, `paper_runs`, `paper_watchlists`,
  `paper_positions`, `paper_orders`, `paper_nav`, and
  `paper_orders_watchlist_guard_trg`.
- `scripts/gen-sqlite-schema.mjs` — a new `DROP_STATEMENT_PATTERNS` entry
  strips the trigger/function for [[entity-sqlite-backup]]'s mirror, since
  SQLite has no PL/pgSQL and the read-only backup path never needs the guard.
- `__tests__/db-parity/lib-db-modules.test.ts` — `paper-db` block, covered by
  [[entity-db-parity-suite]] (no `unnest()`/`ANY()` idioms, so it's fully
  covered rather than joining that suite's excluded-modules list).
- `scripts/seed-paper-portfolios.mjs` — seeds the 8 accounts and 501 watchlist
  rows from §2.1's Core 50 + per-account extras, transcribed verbatim; writes
  a manifest per run under `docs/watchlist-seeds/paper/` (same reversibility
  contract as `scripts/seed-watchlist-universe.mjs`). Guarded behind `main()`
  (same idiom as `scripts/seed-signals-universe.mjs`) so its constants are
  unit-testable without the seeder running as a side effect.
- `lib/paper-engine.ts` (Phase 3) — the run-loop orchestrator: LOAD/MARK/
  SCREEN/PERSIST, one `sql.transaction([...])` per account per run.
- `lib/shared/paper-engine-core.ts` (Phase 3) — pure RANK/PROPOSE/CLIP/FILL,
  no I/O, unit-tested directly (`__tests__/paper-engine-core.test.ts`).
- `lib/shared/paper-sectors.ts` (Phase 3) — ticker→sector map the CLIP step's
  sector cap reads, plus the mega/large-cap set the FILL step's slippage tier
  reads. Best-effort, not verbatim — see its module doc.
- `app/api/pipeline/paper-portfolios/route.ts` (Phase 3, extended Phases 4-5)
  — the cron entry point, bearer-authed on its own `PAPER_CRON_SECRET`; now
  also enforces `lib/pipeline-db-guard.ts`'s prod-DB guard (guardrail #2 —
  Phase 3 shipped without it) and computes the shared ≤36/run, ≤108/day
  model-call budget via `lib/paper-db.ts`'s new `getModelCallsToday`.
- `.github/workflows/paper-portfolios.yml` (Phase 4) — three uncommon-minute
  New York timezone cron entries per trading slot (ten entries in all, plus
  settle). A trading slot runs from its nominal start until the next slot begins,
  so a late queue still trades and is marked `late=true` (see
  [[decision-paper-slots-run-until-next-slot]]). Originally an exact-minute
  match that never fired (PR #147, see
  [[incident-2026-09-22-paper-portfolios-slot-gate-never-matched]]); the gate
  resolves the slot from the cron that fired, not from the wall clock, rather
  than a fixed hour (unlike `track-followed-tickers.yml`'s single-slot gate),
  `workflow_dispatch` inputs for a forced `slot`/`account`, a non-fatal
  "zero orders across all 8 accounts" sanity check on non-`settle` slots.
- `lib/paper-arbitration.ts` (Phase 5) — the model side of ARBITRATE: one
  `runSeat()` call per flagged candidate, `ARBITRATION_SYSTEM`'s constrained
  single-line-JSON output (veto/downsize/confirm), unparseable = CONFIRM-none.
- `lib/shared/paper-engine-core.ts`'s `selectArbitrationCandidates` /
  `applyArbitrationResults` (Phase 5) — pure selection (buys within 5 score
  points of the buy threshold, `score_exit` sells ≥80% of the way to their
  stop) and application, deliberately run *after* `planRun`'s CLIP rather than
  between PROPOSE and CLIP as §4.2 numbers the steps — see the module's own
  doc comment for why that preserves guardrail #5 by construction.
- `lib/firestore-admin.ts` / `lib/paper-firestore-mirror.ts` /
  `lib/paper-reconcile.ts` (Phase 6) — the first Firestore client this repo
  has needed (`firebase-admin`, new dependency). Lazily initialized from
  `FIRESTORE_SERVICE_ACCOUNT_JSON`; every write is non-fatal per guardrail #7.
  `lib/paper-engine.ts` calls the mirror after every run's Neon transaction
  commits and the reconcile check only at `settle`.
- `lib/shared/paper-metrics-core.ts` / `lib/paper-metrics.ts` (Phase 8) — §7's
  scoring: CAGR/vol/Sharpe match `docs/moo-council-run/sim_moo.py`'s `lump()`
  exactly. `lib/paper-engine.ts` calls it at `settle`, writing
  `paper_runs.detail.metrics`, non-fatal.
- `app/api/paper/{accounts,[account],[account]/nav,[account]/orders,[account]/watchlist}`
  (Phase 7) — public GETs, in-memory TTL cache (5-30 min depending on how
  often the underlying data changes), no Clerk gate — read-only aggregate
  data about simulated accounts, not user data (§6).
- `lib/shared/paper-view.ts` (Phase 7) — pure view-model builders shared
  between the API routes and `app/dashboard/council/portfolios/page.tsx`'s
  server render, matching `lib/shared/followed-tickers-view.ts`'s split.
- `app/dashboard/council/portfolios/` (Phase 7) — Clerk-gated (`pro_signals`)
  leaderboard + per-account drilldown, a hand-rolled inline SVG NAV
  sparkline, `<DisclaimerFooter surface="paper" />`.

## Known failures

> As of 2026-10-30 the leaderboard and arena hide Day, Sharpe and vs SPY figures behind the `paper_benchmark_metrics` flag ([[decision-dark-launch-flags]]) because the benchmark controls never invested. Trading and settle metrics keep running; the arena rank still uses Sharpe and vs SPY internally.

None yet observed against live data — the deterministic engine (Phase 3) has
only run against unit tests of its pure core, never a real Neon branch with
seeded accounts (Phase 2's seed script hasn't actually been run for real; see
`docs/manual-setup-todo.md`'s 2026-09-13 entry). The first real failure
surface opens once a seeded environment + `PAPER_CRON_SECRET` exist and Phase
4's cron starts firing.

## Known gaps found during implementation (not in the design doc)

- **The local pipeline write guard is not a complete safety proof.** The R02
  metadata audit found `nwf-core` and `nwf-hydration` both descend from
  production `main`, with no sanitization evidence; the existing guard is
  opt-in and compares exact host strings. No live-run configuration was
  inspected. Do not treat either branch as a safe paper-engine target until
  the owner confirms data handling and the judgment tier verifies the guard
  setup. See [R02 audit](../r02-safe-data-backup-audit-2026-10-21.md).

- **`sectorCapPct` is enforced against a sector map covering 18.9% of the
  universe** (found 2026-09-15, PR #143). `lib/shared/paper-policy.ts` sets the
  cap per account (0.15–0.35) and `lib/shared/paper-engine-core.ts:178` enforces
  it — but the only sector source is `lib/shared/paper-sectors.ts`, a
  hand-maintained literal for 176 tickers, and `ticker_universe` has no sector
  column ([[entity-ticker-universe-pipeline]] failure 13). Inside the seeded
  Core 50 + extras the cap works as designed; the moment an account holds
  anything outside that list there is no sector to cap against. The page header
  already concedes the map is "not a guaranteed exact match" for the design
  doc's aggregate counts. See
  [[concept-unvalidated-recommendation-surface]].

- The design doc claimed `scripts/gen-sqlite-schema.mjs` needs **no** changes
  for the new tables. True for the six plain tables, false for the trigger —
  its `DROP_STATEMENT_PATTERNS` only knew how to strip one specific existing
  function. Fixed in PR #124.
- `uuid PRIMARY KEY DEFAULT gen_random_uuid()` columns (`paper_orders.id`,
  `paper_runs.id`) lose their DB-side default on the SQLite mirror — the app
  must supply the id itself, same as [[entity-db-parity-suite]] already
  documents for `pipeline_run_log`. `lib/paper-db.ts`'s `insertOrder`/
  `insertRun` do this via `crypto.randomUUID()`.
- The design doc's account-id type was ambiguous between the schema's
  lowercase `account` column and `CouncilSeat`'s uppercase values; caught by
  `tsc`, not by review — `PaperAccount` is now explicitly the lowercase
  schema values, with `ACCOUNT_SEAT` as the explicit mapping.
- The design doc's own watchlist-row arithmetic didn't sum: it claimed 526
  total rows (§5, §6), but 6 seats × 75 names + `equal`'s 50 + `spy`'s 1 =
  **501**. Caught by the seed script's dry-run output, not by review — fixed
  in the doc and in Phase 1's `schema.sql` comment, PR #127.
- **Phase 3:** `ticker_cards.numerics` — which §4.3's fill model implies would
  carry a reference close price — is always written as an empty `{}` by
  `upsertCards` (`lib/ticker-cards-db.ts`). The engine uses `live_prices` as
  the reference price instead (already the freshest live quote in this repo);
  a ticker with no `live_prices` row simply cannot be traded that slot rather
  than falling back to a stale or fabricated price.
- **Phase 3:** the design doc's per-seat tilt functions (momentum, inverse-vol,
  sector-rotation bonus, state persistence) need historical data
  `ticker_cards` doesn't store (one row per ticker+horizon, not a series).
  Deferred rather than invented — RANK is raw `score DESC` for every account
  in this phase; see `docs/paper-portfolios-remaining-todo.md`'s Phase 3
  section for the full list of stated simplifications.
- **Phase 3:** the run route had no prod-DB guard at all — `lib/pipeline-db-guard.ts`
  exists for exactly this and every other pipeline route uses it, but Phase 3
  shipped without it. Fixed in Phase 5's PR rather than a separate patch,
  since it touched the same route anyway.
- **Phase 5:** §4.2 numbers ARBITRATE (step 6) between PROPOSE (5) and CLIP
  (7); this build applies it *after* CLIP instead. A veto/downsize can only
  shrink an already-CLIP-satisfying order list, never require re-checking a
  cap, so the guardrail (#5, "the model never invents a ticker or a size") is
  preserved without needing to re-run CLIP — see
  `lib/shared/paper-engine-core.ts`'s module doc for the full argument. "Near
  its stop" and "genuinely tied" (§4.2 step 6's own wording) are also
  undefined by the design doc — this build picked 5 card-score points and 80%
  of the way from basis to stop, respectively; both are named constants
  (`BUY_TIE_BAND`, `NEAR_STOP_FRACTION`) rather than derived.
- **Phase 6:** only the *active* watchlist mirrors to Firestore — §5.1's
  layout implies deactivated rows (`active: false`, `drop_reason`) should
  also be visible there, but this build only ever reads/writes the active
  set. Deferred, not dropped.
- **Phase 8:** `spy`/`equal`'s total return for the active-return comparison
  is read from their own latest NAV point, not necessarily the *same* settle
  run — `PAPER_ACCOUNTS` runs the six trading accounts first, so their settle
  metrics would otherwise block on rows that don't exist yet within the same
  route call. One run's staleness on a comparison-only figure, judged
  acceptable against reordering the whole loop.
- **Phase 7:** which entitlement tier gates `/dashboard/council/portfolios`
  was undefined by the design doc (§6 lists the route but not its gate).
  Resolved as `pro_signals`, matching `followed-tickers`' own choice for a
  comparable surface — a decision made and recorded, not left ambiguous.
- **Phase 7:** `lib/shared/paper-view.ts`'s `AccountMetrics` type is a
  locally-owned duck-type of Phase 8's `paper_runs.detail.metrics` shape,
  not imported from `lib/shared/paper-metrics-core.ts` — this phase's branch
  was written with no hard dependency on Phase 8's code existing, so the two
  branches can merge in either order without one blocking the other.
- **Two stale status headers found and fixed while touching this doc**, not
  introduced by Phase 7: `docs/paper-portfolios-remaining-todo.md`'s and
  `docs/council-paper-portfolios.md`'s own status lines still said Phase 3
  was "done on this branch" / "in progress" after PR #128 had already merged
  it — the merge didn't update either header. Both now reflect actual state.

## Scheduled-run blockers found 2026-09-26 (and what the fix PR changes)

Read-only checks against production showed the feature had never traded: every
paper table empty. Two of three independent blockers are addressed in code:

- **Secrets pre-check.** The workflow's "verify secrets" step listed Actions
  secrets with the default token, which has no secrets scope, so every trading
  run failed before calling the route. It now checks the env values the run
  step receives. Four sibling workflows (`afternoon-pipeline`,
  `judge-followed-tickers`, `select-followed-tickers`, `track-followed-tickers`)
  carry the same defect and are unfixed.
- **No reference prices.** The engine fills only at a `live_prices` row and the
  Finnhub WebSocket writer is not running. A runner step now pushes Alpaca IEX
  latest trades for the active watchlist union to
  [[entity-live-price-tier]]'s POST route before each slot. It is
  non-fatal, so a vendor outage degrades to "no trade", not a failed run. A
  dry run priced all 176 watchlist names.
- **Threshold scale (policy v2).** v1 thresholds read as a 0-100 scale while
  card scores span -100..100, so no ticker could clear a buy threshold. v2
  re-expresses every buy/sell threshold through x -> 2x - 100 (for example T1
  buy 70 -> 40, QUANT sell 50 -> 0). The map is a linear rescale, not a tuned
  policy; nothing has yet shown these levels trade well. Existing
  `paper_accounts` rows stay stamped `v1` until updated, and runs stamp the
  account row's version, so a run under v2 code would be labelled v1 until the
  rows are re-stamped.
- **Checked, not a blocker:** the production-DB guard is opt-in and
  `PRODUCTION_DB_HOST` is unset in production, so the route is not rejected.
  The Actions secrets the workflow needs already exist.


## Open questions

> 2026-10-10: the workflow has a `dry_run` input (gate, slot, secrets and deploy check; no `live_prices` write, no POST), because the route has none. Its gate also consults the NYSE calendar through `.github/actions/market-gate`, so weekday holidays are skipped. The run POST retries only connect errors and 429/502/503, never a timeout, since a timed-out slot may already have traded. See [[concept-gha-cloud-parity]].


Carried from the design doc's §11: reset cadence (leaning never); whether RISK
needs shorts to be a fair test of its mandate. **CHAIR's book question is now
resolved** — see the PR #204 section below: it reads a weighted consensus of
the other five seats' own fills for the slot, not a fresh card pass.
**New with policy v4 (D5):** is RISK's 5% trailing stop too tight for a
20-name defensive book? It fired 21 times in the 22-day backtest. Measure 8%
with `scripts/paper-backtest.ts` before changing the policy.

## PR #204 (2026-09-29) — engine correctness, personas, CHAIR consensus, real backtest

The first real scheduled run (PR #188, 2026-09-26) surfaced five concrete
defects that only show up once the engine actually trades, none visible from
reading the code alone: a stop-loss blocked by the turnover cap on any account
whose max position weight exceeds its turnover cap (T2's 8% vs 3%); a
stopped-out position immediately re-bought in the same run because the sell
loop's `positionsByTicker.delete()` made the buy loop see it as unheld; a
policy-version label that could read the account row's stamp instead of the
code that actually ran (the trade_date=2026-09-28 order executed v1 thresholds
under a v2 label — the route was hit 2026-09-29 UTC, 2 seconds after a merge
finished, before the Vercel alias had moved);
`live_prices` read with no staleness check at all; and every trading account
converging on the same handful of names because ties broke alphabetically
against a card distribution with only ~12 distinct score values.

All five are fixed in `lib/shared/paper-engine-core.ts`/`lib/paper-engine.ts`.
The alphabetical tie-break is replaced by `lib/shared/paper-persona.ts` (new)
— per-seat comparators reading the card's own tokens (MACD/RSI/ADX/vol/sector
breadth/data quality) instead of the ticker's spelling — plus a deterministic
hash fallback seeded by `trade_date` rather than a fixed default. **CHAIR's
open design question is answered here too**: `planChairConsensus()` (new, same
module) makes CHAIR plan from the other five seats' committed orders for the
exact slot (`getSeatOrdersForSlot()`, new in `lib/paper-db.ts`) at a ≥60%
agreement threshold, rather than running its own threshold against the same
cards everyone else reads — which is what the design doc's §2/§11 "consensus
of the five" always meant and what the build had never actually implemented.

Measured before landing: raising thresholds alone does not diverge the six
books' picks (`scripts/paper-sim.ts --policy=v3` still returned 6/6 on the
same name) — the persona tie-break is what changes that, and `BUY_TIE_BAND`
itself was narrowed 5→3 because a 5-wide band could straddle an entire score
cluster and flag every buy inside it as a "tie", not just a genuine one.

**`.github/workflows/paper-portfolios.yml`** now resolves the slot from
`github.event.schedule` (which cron actually fired) instead of the NY
wall-clock time at whatever moment GHA got around to starting the job — the
old window-match gate mislabeled 6 of 8 runs as `settle` on 2026-09-28 alone.
A new `GET /api/paper/version` route plus a deploy-wait step closes the exact
gap that caused that mislabeled order. Failure issues now
find-or-comment on an existing open issue instead of opening a new one every
time — 35 open near-duplicates had accumulated by 2026-09-29, all the same
pre-#188 defect.

Every buy now writes a deterministic `thesis`/`invalidation` onto
`paper_positions` (previously `NULL` on every row since the columns were
added) and the arbitration model call now requires and stores a one-line
`why` alongside its veto/downsize/confirm. `lib/db/schema.sql` gained
`paper_journal` (additive, **not applied to production** by this PR) for a
later PR to automate per-account settle diaries and CHAIR's weekly letter
against.

**A real backtest, local only:** `scripts/paper-backtest.ts` (new) recomputes
a card for each of 22 real trading days from real historical Alpaca bars using
the same indicator functions and scorer production uses, then replays the
fixed planner day by day into a local SQLite file — never Neon. Run for real
2026-08-28→2026-09-29: every account lost money over that window (RISK
smallest at -0.39%, MACRO largest at -3.06%), and five names (TMO, SO, LIN,
GE, COP) were still bought by all six accounts at some point — the persona
work reduces but does not eliminate cross-account convergence, since most of
that overlap turned out to be independent mandates agreeing on a real name on
a real day, not the single-frozen-snapshot alphabetical accident that started
this investigation. Full numbers in `docs/paper-trading-v3.md` §7.6.

**Explicitly not done in this PR** — production writes needing a separate,
explicit decision: applying the `paper_journal` migration to production;
seeding the six trading accounts' books (all 8 production accounts are still
effectively 100% cash — `equal`/`spy` hold nothing, so there is still no
benchmark); bumping `paper_accounts.policy_version` to v3 in production
(every account will read `policy_version_mismatch: true` in its run detail
after this deploys, by design, until that happens); backfilling the local
backtest's simulated history into production (`paper_runs`/`paper_orders` are
append-only ground truth, and mixing in simulated dates would corrupt what
the dashboard treats as real).

## Policy v4 — holdings floor and persona starter books (2026-09-29)

**Why:** production on 2026-09-29 held 0–4 names per trading account, and all
six held UNH — each "book" was a single bet, and the six personas differed in
position size only. The shared Core 50 seed that was meant to prevent this was
never bought, and would have given all six seats the same names anyway.

**What changed:** `PaperPolicy` gained `minHoldings` (t1 16, t2 20, risk 20,
macro 15, quant 15, chair 18) and `coreWeight`. A new planner pass,
`fillHoldingsFloor` (`lib/shared/paper-engine-core.ts`), runs after sells and
before score-driven buys in both `planRun` and `planChairConsensus`, buying
starter-book names at `coreWeight` with order reason `core_fill` until the
floor is met. The pass:

- never buys a bearish card (score < 0);
- tries the starter book first and only then the rest of the watchlist;
- is exempt from the turnover cap but not from the cash floor, the sector caps
  or `minPositionWeight`;
- skips names stopped out in the last 7 days
  (`getRecentlyStoppedTickers`, `lib/paper-db.ts`).

`core_fill` orders are excluded from CHAIR's consensus votes. RISK's sell
threshold moved from 10 to 0, because 784 of 978 live cards score exactly 0 and
"exit below 10" meant RISK sold every neutral defensive name it exists to own.
No schema change: `paper_orders.reason` is free text.

**Measured (local only):** `scripts/paper-sim.ts --neon` against production
state forecasts every seat reaching its floor at the next trading slot with no
name bought by more than 3 of 6 seats (the §8 health bar; the same slot under
v3 was 6/6 on UNH). The 22-day real-Alpaca backtest held every seat at or above
its floor on every day. Returns got more dispersed, not better: CHAIR +0.67%
(the only seat above IVV's -0.69%), T1 -0.79%, RISK -3.78% (21 trailing-stop
exits: whipsaw on a 20-name defensive book, open question D5), MACRO -4.08%,
T2 -4.58%, QUANT -4.64%. v3's small losses came mostly from sitting in cash.
The first backtest, run without the stop cooldown, showed RISK re-buying 15
names within 5 days of their stop firing, which is why the cooldown exists.

**Not done:** nothing was written to production. The floor takes effect on the
first trading slot after the v4 deploy; `equal`/`spy` still need the one-time
seed run (paper-trading-v3.md §6 Step 4).

## Engine account — decision core (PR #189, 2026-09-26)

A seventh, non-council account is designed to trade the signal engine's hits
([[entity-signal-engine]]). Only its **pure decision core** exists so far
(`lib/shared/paper-engine-events.ts`): long-only entries from default Fibonacci
hits on the latest engine bar date that have no order yet; position size from a
fixed risk fraction of NAV over the distance to the stop, capped per name, with a
cash floor, a sector cap and a per-run new-position limit; exits on stop, target,
a time limit, or the ticker leaving the watchlist. No model calls. The schema
gained the columns it needs (stop, target, exit-by, and a link from positions and
orders back to the hit that caused them). The I/O half — the run loop, the store
changes, the seed script and account registration — is not written, and the
existing production-database guard for paper runs applies to it unchanged.

## See also

- [`docs/council-paper-portfolios.md`](../council-paper-portfolios.md) — the full design doc
- [[entity-ai-council]] — the six-seat deliberation system this simulates
- [[entity-openrouter-client]] — `runSeat()`, reused as-is for Phase 5's arbitration calls
- [[entity-db-parity-suite]] — the SQLite/Neon contract-test harness this feature's `lib/paper-db.ts` is covered by
- [[entity-sqlite-backup]] — the mirror `gen-sqlite-schema.mjs`'s new trigger-drop pattern keeps valid

## Mirror visibility (2026-10-05)

The Firestore mirror and settle-slot reconcile were found never to have written: the service-account secret is absent on every host, so the `paper/*` collections do not exist. Run detail now records a `not_configured` mirror state in `mirror_error` instead of leaving it blank, so a missing credential no longer looks like a healthy run. Provisioning is tracked in the manual setup todo.

## Arena comparison page (2026-10-11)

A second read-only surface, `/dashboard/council/portfolios/arena`, sits beside the leaderboard and answers "which account is best, and why did it trade?" across all eight accounts at once. It is deliberately a separate route and file set so it does not contend with leaderboard edits.

- **Judging.** Only the six trading accounts are contestants; `equal` and `spy` are yardsticks that appear in the table but are never ranked. Each contestant's rank is the mean of its rank on five metrics (total return, Sharpe, max drawdown, hit rate, active return vs SPY), so one lucky metric cannot win. The column leader in each metric is badged, but only when there is more than one contestant.
- **Metrics source (2026-10-13).** The arena reads validated metrics from each account's latest settle run. Accounts with missing or malformed stored metrics fall back to batched NAV and order reads, then `computeAccountMetrics`; a computation failure degrades only that account's score to "—". Stored metrics are a settle-time snapshot and can lag the latest NAV, which is still read separately for current values. Active return against the control accounts can lag further because accounts settle in sequence. See [[decision-paper-arena-settle-metrics]].
- **Why they traded.** The merged trade feed carries each fill's engine reason with a plain-English gloss, card score, deciding actor (rule or model) and, while still held, the position thesis. A per-account breakdown totals count and realized P&L by reason, which shows whether an account's losses come from stops or from score exits.
- **Pure/IO split.** All ranking, curve rebasing and gloss logic lives in `lib/shared/paper-arena-view.ts` (DB-free, unit-tested); `lib/paper-arena.ts` is the only I/O. The public cached route is `/api/paper/arena`; the page keeps the leaderboard's pro-signals gate.
- **Known limits.** The trade feed is capped at the newest 200 across accounts and 100 orders per account. The curve chart reads settle marks only, so intraday moves are not shown. The batched query reduction is covered by focused tests, but has not been timed against production Neon.
- **Surface parity.** Web-only; there is no mobile equivalent, so this is a one-surface feature in the parity matrix.
- **Control status honesty (2026-12-11).** The status console (`lib/paper-status-db.ts`) used to pass the stored `total_return` of a cash-only `equal` or `spy` through as a real 0%. A control with no open positions has never been invested, so its return now reads as unknown while NAV still shows the genuine cash. Trading accounts keep their true 0%. Rule and anchor: `docs/paper-control-inception.md`.
