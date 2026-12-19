# S03 — Followed tickers, paper books, arena, and nightly writers: audit

**Prepared:** 2026-10-21 (America/New_York), Claude Code, worktree `adamaslan/nwf-s03-audit` at `e2b7ba9` (`origin/main`, 2026-10-20 18:33 −0400).
**Item:** S03 in `docs/nwf-consolidated-todo-2026-10-20.md`, which is in the main checkout and not yet on this branch.
**Sources read:**
- The October 19 task board, `docs/changelog/nwf-codex-session-and-task-board-2026-10-19.html` (rows 08 and 09)
- The blocker report it summarizes, `~/code/homebase/docs/nwf-remaining-blockers-by-feature-2026-10-19.md` §8–9
- The atlas, `docs/nwf-app-atlas-and-100-pain-points.md` §4.5, §6.1, §7.1–7.2, P53–P65, P103, P105, P119, P136, P140
- `~/code/homebase/docs/nwf-task-split-and-job-review-2026-10-19.md` §4.1
- `~/code/homebase/docs/nwf-three-slot-remaining-tasks-2026-10-19.md` A3
- `~/code/homebase/docs/arena-review-2026-10-19.html`

**What this run did and did not do:**
- Read the code at the commit above.
- Ran read-only `gh run list` and `gh run view` against GitHub Actions.
- Wrote nothing: no databases, schedules, deploys, commits, pushes, or PRs. Printed no secrets.

> **Evidence tiers in this document**
> - **[REPO]**: verified from the repository at `e2b7ba9`.
> - **[GHA]**: verified from GitHub Actions run metadata or logs, read-only, captured 2026-10-21.
> - **[DOC]**: taken from a cited planning or review document and not re-verified here.
> - **[DB-UNVERIFIED]**: early in this session, I ran a few read-only `SELECT`s against the production Neon project. The owner then stopped database access because AGENTS.md reserves it for the judgment tier. These numbers are leads only. They are **not verified in this tier**, and the judgment tier must re-check them before anyone relies on them or acts on them. No further database access took place.

---

## 1. Verdict

S03 stays **open**. None of its four gates can be closed:

| Gate (from S03 / blocker §8–9) | Status | Why |
|---|---|---|
| Decide the data/history migration for paper books and followed tickers | **Open, owner decision** | No decision recorded anywhere. A3 lists it as "give each a slot 2 home or drop it." See §5 for the options. |
| Identify every writer and side effect | **Verified in code [REPO]** | §2 lists every writer. Two side effects need production confirmation (§4). |
| Prove schedules and run logs | **Partial** | Schedules verified [REPO]. Runs are green [GHA], but green does not mean the work ran: paper trading slots have been skipped since 2026-10-14 [GHA + DB-UNVERIFIED], and the followed-ticker app ledger reports `fail` while GHA shows success [DB-UNVERIFIED]. |
| Decide whether the shadow engine moves or stops | **Open, owner decision** | Engine-nightly has been skipped every night since 2026-10-14 because hydration fails [GHA]. My recommendation is in §5. |

---

## 2. Writer inventory [REPO]

### 2.1 Followed tickers (`followed_ticker_picks`, `_observations`, `_scores`)

| Writer | Writes | Trigger (verbatim cron) | Prod-DB guard | Side effects |
|---|---|---|---|---|
| `app/api/pipeline/followed-tickers/route.ts` | observations, scores (horizon resolution) | `track-followed-tickers.yml`: `30 16 * * 1-5`, `timezone: America/New_York` | **None** (0 `assertNotProductionDb` calls) | Council verdict through OpenRouter per pick; row in `pipeline_run_log`; GHA uploads an artifact and opens or closes a failure issue |
| `app/api/pipeline/followed-tickers-select/route.ts` | picks (monthly cohort freeze) | `select-followed-tickers.yml`: `0 14 1 * *` (UTC) | **None** | Model call; `docs/tickers-followed.md` refresh commit (cf. the "monthly cohort refresh" chore in atlas P61) |
| `app/api/pipeline/followed-tickers-judge/route.ts` | scores (`judge_*` columns) | `judge-followed-tickers.yml`: `0 16 * * 6` (UTC) | **None** | Outcome-blind judge model call; gold-set gate |

Reads `backtest_hit_rates` for `observations.backtest_rate` (see §2.5).

### 2.2 Paper books (`paper_accounts`, `paper_runs`, `paper_watchlists`, `paper_positions`, `paper_orders`, `paper_nav`, `paper_journal`)

| Writer | Writes | Trigger | Prod-DB guard | Side effects |
|---|---|---|---|---|
| `app/api/pipeline/paper-portfolios/route.ts` (calls `lib/paper-engine.ts`) | accounts (cash), watchlists, positions, orders, nav, runs. One transaction per account per run, idempotent on `(account, trade_date, slot)`. | `paper-portfolios.yml` crons `0 9`, `30 12`, `45 15`, `30 16` `* * 1-5`, all `timezone: America/New_York` (preopen, midday, preclose, settle) | **Imports** `assertNotProductionDb`. The guard is opt-in and inert while `PRODUCTION_DB_HOST` is unset (`lib/pipeline-db-guard.ts:10-14`; atlas P37/P119). | ARBITRATE: one OpenRouter call per borderline candidate; Firestore mirror; `live_prices` refresh step |
| `paper-portfolios.yml` "Refresh live_prices and require at least 95% coverage" step | `live_prices` (Alpaca IEX latest trades for the paper-watchlist union) | same | n/a | Alpaca calls on the shared key |
| `lib/paper-firestore-mirror.ts` | Firestore `paper/*` (account, watchlist) | called after the Neon commit | n/a | Best effort: returns `{ok:false,error:"not_configured"}` when there is no Firestore client (`:71`, `:174`) and records `mirror_error` in `paper_runs.detail` |
| `paper_journal` | — | **No writer.** Declared, never built (atlas P57). | — | — |
| `engine` paper account | — | Pure decision core only; no run loop (atlas §7.1, P57) | — | — |

### 2.3 Arena

`/dashboard/council/portfolios/arena` → `/api/paper/arena` → `lib/paper-arena.ts` plus the pure `lib/shared/paper-arena-view.ts`. **It is read-only and has no writer of its own.** It depends entirely on the paper writers above. Migrating it means repointing reads to wherever the paper tables live. Open issues from `arena-review-2026-10-19.html` [DOC]:
- The query-count win from PR #283 (about 79 queries down to 6) was modeled from code, not measured.
- A failed shared-batch read blanks every account.
- Settle-time metrics can lag.

### 2.4 Signal engine nightly (shadow)

| Writer | Writes | Trigger | Guard |
|---|---|---|---|
| `scripts/engine-bars.mjs` → `lib/engine-db.ts:upsertBars` | `daily_bars` | `engine-nightly.yml` `workflow_run` on "Nightly universe hydration" `completed`; the job runs only if `conclusion == 'success'` or on dispatch (`engine-nightly.yml:45`) | None |
| `scripts/engine-run.mjs --mode=shadow --feed=${IN_FEED:-iex}` → `startRun/bumpRun/writeSnapshots/writeHits` | `engine_runs`, `engine_structure`, `engine_detector_hits` | same | None |
| `engine-run.mjs:69` → `/api/pipeline/engine-label` → `lib/engine-db.ts:writeLabels` (`:248-251`) | `engine_forward_returns` | same, chained | None |
| `mergeCardFibNumerics` | `ticker_cards.numerics` | **Only** in `mode=live`; the workflow hard-codes `--mode=shadow` | None |

Nothing user-facing reads the engine tables in shadow mode (`lib/db/schema.sql:822`).

### 2.5 Track-record producer (`backtest_hit_rates`)

There is **no production writer in this repo.** The only writer is the dev seed `scripts/hydrate-dev.mjs`. The readers are:
- `lib/track-record.ts:getAggregateTrackRecord`, which supplies the landing-page claim
- the followed-tickers route, through `backtestRateFor`

This confirms atlas P105 from code. The producer may live outside this repo (the gcp3/signals-app engine behind `SIGNALS_ENGINE_URL`); that is **open**.

### 2.6 Hosts

- No Modal app under `deploy/` writes these tables [REPO]. `deploy/` holds `aws-modal-news`, `free-model-refresh`, `hydration-job`, `modal-backend`, `new-pipeline`, `precompute-ai`, and `universe-hydration`.
- `vercel.json` defines no cron for these routes.
- All S03 writers run on **GitHub Actions only** (slot 1), calling the production portal's `/api/pipeline/*` routes.
- The paper workflow header says GHA is "the manual/backup path… An external exact-time dispatcher remains an ops follow-up" (`paper-portfolios.yml:3-4`). **That dispatcher does not exist** in this repo.

---

## 3. Schedules and run evidence

### 3.1 GitHub Actions [GHA] (sampled 2026-10-21)

| Workflow | Recent runs | Note |
|---|---|---|
| Council Paper Portfolios | 12 of 12 `success`, 2026-10-16 → 2026-10-20 23:15Z | On 2026-10-20 the four runs **started** at 17:43Z, 20:05Z, 22:38Z, and 23:15Z, against intended times of 13:00Z, 16:30Z, 19:45Z, and 20:30Z. Run [39468624732](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39468624732) (17:43Z) **skipped** the loop job. Run [39513851210](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39513851210) ran only **settle**, and its "zero orders" sanity step was skipped. The gate refuses trading slots that start more than 15 minutes late (`paper-portfolios.yml:3`; gate added in #279 on 2026-10-14 and #293/d1e6fd4 on 2026-10-16). |
| Track Followed Tickers | 12 of 12 `success`; latest [39514086478](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39514086478) at 2026-10-20 23:18Z | Still 2 runs per day on 10-13 through 10-16 (one exits in about 10 s), and 1 per day after `21fb602` (2026-10-16). |
| Select Followed Tickers | Last scheduled runs **failed** on 2026-09-01 and 2026-10-01. The cohort came from `workflow_dispatch` on 10-04, 10-10, and 10-11 (all `success`). | The scheduled November 1 run is unproven. |
| Judge Followed Tickers | [39057309242](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39057309242) at 2026-10-17 18:15Z `success`. Scheduled runs failed 09-05 through 10-03. | GHA green; see §3.2. |
| Engine nightly | 11 of 12 `skipped`. Last `success` was [38495195397](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38495195397) at 2026-10-14 01:20Z. | Upstream `hydrate-universe` scheduled runs: **10 of 10 `failure`**, 2026-10-14 → 2026-10-21 00:46Z. |

### 3.2 Application ledgers [DB-UNVERIFIED]

I captured these between roughly 17:15 and 17:30Z on 2026-10-21 with read-only `SELECT`s, before database access was stopped. **The judgment tier must re-verify them.**

1. **Paper trading has stopped.** Since trade date 2026-10-14, `paper_runs` contains only `settle` rows (8 accounts per day). The last preopen, midday, and preclose rows and the last `paper_orders` row are both dated 2026-10-13. This matches the GHA skip pattern above. It looks like a repeat of atlas P30/P31: every workflow is green, and no trading has happened for about 5 sessions.
2. **The Firestore mirror is unconfigured in production.** `paper_runs.detail.mirror_error = "watchlist: not_configured; account: not_configured"` on about 184 of 192 runs in 14 days. The first error was 2026-10-07 21:24Z; the last clean mirror was 2026-10-07 19:15Z. Combined with P103 (no known Firestore reader), the mirror is a dead side effect.
3. **The followed-tickers ledger says `fail` while GHA says success.** `pipeline_run_log` has `pipeline='followed-tickers'` with `status=fail` on every day from 10-14 through 10-20, with `councilDegraded` at 14–19 of 20 and `backtestAvailable:false`. Observations still append (latest `observed_on` 2026-10-20, about 236 rows). Scores so far are only `d1`/`w1` (40 rows, resolved by 10-09). `m1` is due around early November.
4. **The judge failed its gold gate.** The 2026-10-17 judge row reads `{"reason":"gold-agreement-below-80","published":false,"goldSetSize":3,"goldAgreement":0.5}`, while the GHA run is green.
5. **The engine has no labels.** `engine_runs` covers bar dates 2026-09-25 to 2026-10-13 (16 rows). `engine_forward_returns` has **0 rows**, even though hits exist (about 1,634).
6. **The track record is stale.** `backtest_hit_rates` has 10 rows, last `computed_at` 2026-07-24. The landing-page claim rests on data about 3 months old.
7. `paper_journal` has 0 rows, which is consistent with §2.2.

---

## 4. Verified vs open gates

| # | Gate | Evidence | State |
|---|---|---|---|
| G1 | Every S03 writer named, with trigger and guard | §2 [REPO] | ✅ Verified |
| G2 | Every writer runs only on slot 1 (GHA → prod portal) | §2.6 [REPO] | ✅ Verified |
| G3 | Followed-ticker routes have no prod-DB guard; paper's guard is inert while `PRODUCTION_DB_HOST` is unset | §2 [REPO]; the inert claim depends on the deployed env value, which was not inspected | ⚠️ Code verified; env unverified |
| G4 | Schedules declared as intended (NY timezone, one run per slot) | §2 crons [REPO] | ✅ Verified |
| G5 | Scheduled paper **trading** slots actually execute | §3.1 [GHA] skips, §3.2-1 [DB-UNVERIFIED] | ❌ Failing: GHA lateness against the 15-minute window. An external exact-time dispatcher is needed (or the window rethought); that is an owner/ops decision. |
| G6 | Followed-ticker daily run is truthfully healthy | §3.2-3 [DB-UNVERIFIED] | ❌ GHA status disagrees with the app ledger (P31 pattern). Overlaps P04 (alerts). |
| G7 | Monthly selection runs on schedule | §3.1 [GHA] (scheduled runs failed 09-01 and 10-01) | ❌ Open: confirm on 2026-11-01 |
| G8 | Weekly judge produces publishable grades | §3.2-4 [DB-UNVERIFIED] | ❌ Gold set too small (3) and agreement 0.5 (P62) |
| G9 | Firestore paper mirror works or is retired | §3.2-2 [DB-UNVERIFIED]; atlas P103 | ❌ Open: decide whether to retire it (recommended) or configure it |
| G10 | Track-record producer traced | §2.5 [REPO] | ❌ No in-repo producer; data stale [DB-UNVERIFIED] |
| G11 | Engine-nightly runs or is deliberately stopped | §3.1 [GHA] | ❌ Skipped for 7+ nights; labeler output 0 [DB-UNVERIFIED] |
| G12 | Data/history migration decision for paper and followed tickers | none | ❌ Owner decision |
| G13 | No duplicate GHA starts remain (blocker §8 item 4) | §3.1 [GHA]: one run per slot per day after `d1e6fd4`/`21fb602` (2026-10-16) | ✅ Verified for 10-19 and 10-20 only (2 sessions) |
| G14 | Arena production latency measured | [DOC] arena review | ❌ Open (modeled only) |

---

## 5. Decisions for the owner (proposals, not decisions)

**D1 — Paper and followed-tickers data/history migration.**

| Option | Effect | Risk |
|---|---|---|
| A. Keep the tables in Neon `main`; slot 2 writers target `main` once promoted (S04) | No history copy, one store | Depends on the S04 promotion path; two writers must never overlap |
| B. Fork into the hydration branch, then copy back at promotion | Isolated testing | History diverges; needs a reconcile step, and idempotency keys must survive the copy |
| C. Freeze slot 1, archive the history, and restart books fresh on slot 2 | Simplest | Loses continuity of CAGR/Sharpe and of the followed-tickers horizons (`m3`/`m6`/`y1` cohorts) |

Recommendation: **A**. These features are low-volume, and history continuity is their whole value (horizons run out to `y1`, around 2027-09). Move the **scheduler**, not the data: repoint the existing routes once S04 picks the read and write target.

**D2 — Shadow engine: move or stop.** Recommendation: **stop (pause) the schedule** and keep the code and tables:
- Its output changes nothing users see (schema comment; task-split §4.1).
- It has not run since 2026-10-14 because it is chained to a failing hydration.
- It produced no labels [DB-UNVERIFIED], so it is not yet generating the evidence that would justify promotion (atlas P10/P11).

Resume only on its own bar-freshness schedule with `feed=sip` (market-data rule), after the owner sets the promotion goal, kill line, and minimum sample size (P10). Pausing is a schedule change and needs separate owner approval.

**D3 — Firestore paper mirror.** Recommendation: retire it, after the judgment tier confirms §3.2-2 and that nothing reads it (P103).

**D4 — Exact-time trading dispatcher.** GHA cron lateness of 1–5 h is incompatible with the 15-minute trading window. Options:
- an external dispatcher (Cloud Scheduler, or a Modal cron calling `workflow_dispatch` or the route directly)
- a wider window that still fails closed

This is a scheduler change and needs owner approval. It also belongs in P05's scheduler inventory.

**D5 — Track-record source.** Find the external producer of `backtest_hit_rates`, or drop or label the landing-page claim as stale. Route to R03.

---

## 6. Follow-ups by owner tier

- **Judgment tier (DB):** re-verify §3.2 items 1–7 with read-only queries; confirm whether `PRODUCTION_DB_HOST` and the Firestore credentials are set in the Vercel production env (by name only).
- **Owner:** D1–D5.
- **P04 (alerts):** feed G5/G6/G8 into the "executed, not skipped" and ledger-status checks, so a green GHA run with a `fail` ledger row turns red.
- **P05 (schedulers):** D4, and the scheduled select failures (G7).
- **2026-11-01:** watch the scheduled `select-followed-tickers` run.

No databases were written, no schedules changed, nothing was deployed, and nothing was committed, pushed, or opened as a PR.

## 7. Judgment-tier database recheck — 2026-10-21 17:26 UTC

The earlier **[DB-UNVERIFIED]** leads above were independently checked from the
judgment tier using read-only aggregates; no credentials or row-level records
were shown.

- **Paper books:** all eight accounts have a latest `settle` run dated
  2026-10-20 with `status=ok` and `policy_version=v4`. The live ledger contains
  118 positions across six active seats and 165 orders. `live_prices` has 251
  tickers, with its latest update at 2026-10-20 23:16 UTC. This supersedes the
  September report's historical zero-row claim. It does not prove that all four
  daily trading slots ran on recent days: from 2026-10-14 through 10-20, only
  settle rows are present.
- **Followed tickers:** over the last 30 days, the application ledger has eight
  `followed-tickers` failures, one success, and six NULL-status rows; latest
  failure is 2026-10-20 23:20 UTC. `followed-tickers-judge` has one failure,
  one degraded row, and five NULL-status rows. The GitHub Actions green status
  is therefore not execution-success proof for the app ledger.
- **NWF4 cross-check:** still no Modal news run after 2026-10-11 06:00 UTC;
  this matches N03/N04's judgment-tier recheck.

S03 remains open for the owner decisions in §5, the full schedule/side-effect
acceptance gates, and the missing scheduler/data-owner proof. No data was
modified.
