# N03 — NWF4 news-weight promotion: evidence audit

**Audited:** 2026-10-21 · **Code state:** `origin/main` at `e2b7ba9` · **Mode:** read-only
(Neon `SELECT`s, `modal app list`, `gh pr list`, file reads). No weight, schema, deploy,
or paid-model change was made.

**Verdict: NOT ELIGIBLE.** No promotion gate is met. Most of the inputs the gate needs
don't exist yet: there are no labeled outcomes, no accuracy rows, no backfill, no holdout,
and no ΔIC. Also, the live nwf4 pipeline has written nothing since **2026-10-11 06:00Z**.
The news weight must stay at **0** (`status='shadow'`).

Source of the gates: TODO item N03 in `docs/nwf-consolidated-todo-2026-10-20.md`. That
item points to `docs/nwf4-backfill-and-confluence-roadmap.md` §1.3, which defers to
`docs/fin-api-and-4th-aws-modal-pipeline.md`: §8.3 (gate and state machine), §10 rollout
row N4, and §10.2.7/§10.2.10 (holdout). All three docs are **untracked** in the main
checkout (`git status` shows `??`), so the gate definitions themselves aren't under
version control. The thresholds below match the constants committed in
`deploy/aws-modal-news/news_core.py:611-616`.

---

## 1. Gate-by-gate result

The §8.3 gate covers horizon 5, the 250-session window, and the ensemble scorer.

| # | Gate | Required | Measured 2026-10-21 | Met? |
|---|---|---|---|---|
| 1 | Sessions | ≥ 120 | **2** final sessions in `news_ticker_scores` (2026-10-08, 2026-10-09). The evaluator's own count is `n_sessions_5d_250 = 0` | ❌ |
| 2 | Scored pairs | ≥ 5,000 | **496** non-null `news_score` rows in total (133 + 363); **0** labeled pairs (`n_pairs_5d_250 = 0`) | ❌ |
| 3 | Mean rank IC (5d) | ≥ 0.02 | `NULL`: there are 0 `news_score_outcomes` rows | ❌ |
| 4 | Non-overlapping IC t-stat (5d) | ≥ 2.0 | `NULL` | ❌ |
| 5 | ΔIC at the candidate weight (5d) | ≥ +0.005 | `NULL`. **Hard-coded to `None` in the evaluator** (§2) | ❌ |
| 6 | ΔIC at horizons 1 and 20 | ≥ 0 | `NULL`, also hard-coded | ❌ |
| 7 | Decile monotonicity (5d) | ≥ 0.6 | `NULL` | ❌ |
| 8 | Two consecutive passing weekly evals | 2 in a row | **0 passing evals.** 3 evaluator rows exist, all `gate_passed=false`. No eval has run since 2026-10-10 (none on Sat 10-17) | ❌ |
| 9 | Holdout results (backfill gate on **holdout only**, §10.2.7) | sealed N1 run + `docs/news-backfill-readout-<run_id>.md` with an "eligible" verdict | **No backfill.** No `news_backfill_runs`/`news_backfill_shards` tables, no `ingest_mode`/`backfill_run_id` columns, no readout doc, no fit/embargo/holdout split | ❌ |
| 10 | Live shadow (N2) must also pass the gate | even with backfill "eligible" | N2's own exit criterion (20 trading days with no missed `news_aggregate`) is unmet: only 3 aggregate runs, the last on 2026-10-09 | ❌ |
| 11 | Owner sign-off on the first non-zero weight | explicit, recorded | **None found.** No `override` or owner-decided row in `confluence_news_weights`, and no sign-off in the roadmap, consolidated TODO, session summary, or manual-setup TODO | ❌ |
| — | Prerequisite N3: wiring at weight 0 | `news-confluence.json` + TS/Python news term + `/api/pipeline/news-scores` | **Not on `main`.** `lib/shared/news-confluence.json` is absent, and nothing in `lib/ scripts/ app/` reads `news_vote`. The `ticker_cards` news columns exist (schema.sql:406-409, from PR #241) but are 0 / 2,016 filled | ❌ |

## 2. Exact evidence

### 2.1 `confluence_news_weights` (all rows)

| weight_version | effective_from (UTC) | status | weight | decided_by | key metrics |
|---|---|---|---|---|---|
| nw-2026-10-08-1 | 2026-10-08 22:31:15 | shadow | 0 | evaluator | gate_passed_last=false, n_sessions=0, n_pairs=0, all IC/ΔIC null |
| nw-2026-10-10-1 | 2026-10-10 14:00:12 | shadow | 0 | evaluator | same |
| nw-2026-10-10-2 | 2026-10-10 14:30:08 | shadow | 0 | evaluator | same |

The two 10-10 rows are the Saturday 10:00 and 10:30 ET slots (`_EVAL_SLOTS`,
`news_core.py`). The retry slot wrote a second decision row because the dedupe query
matched on the ET date. This doesn't count toward gate 8, because both rows failed.

### 2.2 Accuracy and outcome tables

- `news_accuracy`: **0 rows.**
- `news_score_outcomes`: **0 rows**, at every horizon.
- `pipeline_run_log` `news-label`: 5 runs, **0 ok**. The last one was at
  2026-10-09 23:30Z: `"no SPY SIP bars in daily_bars; nothing can be labeled"`.
- `pipeline_run_log` `news-accuracy-eval`: 3 runs, all `ok` with `accuracy_rows: 0,
  labeled_outcomes: 0`, and the note `"delta_ic is NULL: ticker_cards keeps no history,
  so the gate cannot pass yet"`.

### 2.3 Label inputs (bars)

- `daily_bars`: only `feed='iex'` exists, with 493,596 bars across 1,007 tickers
  from 2024-09-27 to **2026-10-13**. There are **no `sip` rows**, even though PR #280
  ("SIP feed…") merged on 2026-10-14. Hydration has failed since then (P01/#282).
- SPY: 16 IEX bars from 2026-09-22 to 2026-10-13. **There are 0 SIP bars**, so the
  §10.2.6 benchmark-coverage gate fails and B6/labeling can't run.

### 2.4 Pipeline liveness

| pipeline (`pipeline_run_log`) | runs | ok | last run (UTC) |
|---|---|---|---|
| news-ingest | 519 | 519 | 2026-10-11 06:00:25 |
| news-score | 161 | 161 | 2026-10-11 06:00:40 |
| news-corroborate | 15 | 15 | 2026-10-09 20:00:39 |
| news-aggregate | 3 | 3 | 2026-10-09 20:05:05 |
| news-label | 5 | 0 | 2026-10-09 23:30:08 |
| news-accuracy-eval | 3 | 3 | 2026-10-10 14:30:09 |

`news_articles` holds 558 articles (2026-10-08 → 2026-10-11 05:38Z), and each article
was scored by `lexicon_lm_v1`, `finbert_v1`, and `ensemble_v1`. `modal app list` still
shows app `nwf4` as **deployed** (created 2026-10-08 18:31 EDT), but **no nwf4 job has
logged a run in 10 days**. The cause isn't diagnosed here. That work belongs to N04
(operating gaps). Until the pipeline runs again, live shadow data can't accumulate
toward gates 1–8 at any rate.

## 3. Code findings that affect promotion

1. **The gate can't pass with the code on `main`, whatever the data.**
   `modal_app.py:_decide_weight` builds `GateInputs(..., None, None, None, ...)` for
   ΔIC at 5d, 1d, and 20d. `news_core.gate_passes` returns `False` when any input is
   `None`. ΔIC needs card history (`confluence_technical` and `news_vote` per card per
   session), and no code writes that history yet. Before N4 is possible, this must be
   replaced by a real ΔIC computation. That's N1 stage B7 plus N3.
2. **The evaluator doesn't use a holdout.** `_evaluate` computes metrics over every
   `news_score_outcomes` row for the scorer version, with no fit/embargo/holdout split.
   §10.2.7 requires backfill-based eligibility to come from holdout metrics only. That
   split belongs to the N1 backfill pipeline, which doesn't exist yet.
3. **Owner sign-off isn't enforced in code.** `news_core.next_weight_state` moves
   `shadow → active` with a non-zero weight as soon as `gate_now and gate_passed_last`
   holds, with no human approval step. The §10 rollout row and the roadmap §1.3 both say
   owner sign-off "is the actual gate". Today the evaluator would set the first non-zero
   weight automatically. Nothing reads that table yet, but N3 will add a reader. **The
   owner should decide before N3 merges.** One option is a sign-off check: promotion
   stays `shadow` (with `gate_passed` recorded) until an owner `override` row exists. The
   other is to accept automatic promotion explicitly. This is a judgment-tier change.
   N03 changes no code.
4. **In-progress N1/N3 work exists only as uncommitted edits** in the worktree
   `~/code/nuwrrrld-portal-nwf4-backfill` (branch `feat/nwf4-backfill-confluence`, 0
   commits ahead of `main`, 10 modified files including `lib/db/schema.sql` and both
   confluence engines). It has no PR and isn't evidence of any gate. It's listed so
   nobody re-starts N1/N3 without checking it.

## 4. Remaining gates, in order

Nothing in N03 can be closed until all of these hold. Each depends on the one above it.

1. **N04: restore nwf4 liveness.** Find out why every nwf4 job stopped after
   2026-10-11 06:00Z while the app still reads `deployed`. The 4.1 query below must show
   a run within the last trading day.
2. **P01 / N01-B1: SIP bars, including SPY,** for the full label window. `news-label`
   must report `ok` with `labeled > 0`.
3. **N01 (B0–B7): sealed backfill + readout** at
   `docs/news-backfill-readout-<run_id>.md` with holdout IC, t-stat, ΔIC at
   0.25/0.5/0.75/1.0, decile spread and monotonicity, a fit-vs-holdout comparison, and
   an **eligible / not eligible** verdict. The new tracking tables go through the DB
   migration approval path.
4. **N02/N3: weight-0 wiring with card history**, so ΔIC is computable. The drift and
   parity tests must pass unchanged. The `_decide_weight` ΔIC `None` placeholder must be
   replaced by the real value.
5. **Owner decision on the sign-off mechanism** (finding 3), made before any reader of
   `confluence_news_weights` ships.
6. **Two consecutive passing Saturday evals on live shadow data.** Both
   `confluence_news_weights` rows must have `metrics.gate_passed_last = true`. If the
   backfill readout says "not eligible", that means 120+ live sessions (about 6 months).
7. **Owner sign-off on the first non-zero weight**, recorded as its own row or as an
   explicit approval this file can cite. Only then is N03 done.

## 5. Re-check commands (read-only)

**5.1: Preflight.** Expect `DATABASE_URL=` printed once. The value isn't shown.

```bash
cd ~/code/nuwrrrld-portal
grep -oE '^DATABASE_URL=' .env.local
```

**5.2: Define a read-only query helper** for the current shell. It prints no secrets.

```bash
cd ~/code/nuwrrrld-portal
nq() { DATABASE_URL=$(awk -F= '$1=="DATABASE_URL"{sub(/^[^=]*=/,""); gsub(/^"|"$/,""); print; exit}' .env.local) node --input-type=module -e 'import { neon } from "@neondatabase/serverless"; const sql = neon(process.env.DATABASE_URL); console.table(await sql.query(process.argv[1]));' "$1"; }
```

**5.3: Weight decisions.** Promotion needs the latest two evaluator rows to read
`gate_passed_last = true`, plus an owner sign-off.

```bash
nq "select weight_version, effective_from, status, weight, decided_by, metrics->>'gate_passed_last' gate_passed, metrics->>'n_sessions_5d_250' sessions, metrics->>'n_pairs_5d_250' pairs, metrics->>'rank_ic_5d' ic, metrics->>'ic_tstat_5d' t, metrics->>'delta_ic' dic from confluence_news_weights order by effective_from desc limit 5"
```

**5.4: Gate metrics** at horizon 5, 250-session window, ensemble. Today this returns 0 rows.

```bash
nq "select computed_on, n_obs, rank_ic, ic_tstat, delta_ic, monotonicity from news_accuracy where horizon_days=5 and window_sessions=250 and slice_kind='all' order by computed_on desc limit 3"
```

**5.5: Liveness.** Each `last` should be within one trading day.

```bash
nq "select pipeline, count(*)::int n, max(run_at) last, sum(case when status='ok' then 1 else 0 end)::int ok from pipeline_run_log where pipeline like 'news%' group by 1 order by 1"
```

**5.6: Label inputs.** Expect a `sip` row, and SPY covering the label window.

```bash
nq "select feed, count(*)::int bars, count(distinct ticker)::int tickers, max(bar_date) last from daily_bars group by feed"
nq "select feed, count(*)::int, min(bar_date), max(bar_date) from daily_bars where ticker='SPY' group by feed"
```

**5.7: Holdout readout.** Expect at least one file whose verdict line says "eligible".

```bash
ls ~/code/nuwrrrld-portal/docs/news-backfill-readout-*.md 2>/dev/null || echo "no backfill readout yet"
```

**5.8: Modal app state.** Expect `nwf4 … deployed`. Deployed doesn't prove the app is
running jobs, so check 5.5 as well.

```bash
/opt/homebrew/Caskroom/miniforge/base/bin/modal app list
```

## 6. Judgment-tier recheck — 2026-10-21 17:25 UTC

The judgment tier independently repeated read-only aggregate checks against the
configured database. This resolves the report's preliminary evidence status:

- `news_ticker_scores`: 2,066 rows, 496 non-null scores, only 2 sessions
  (2026-10-08 and 2026-10-09).
- `news_score_outcomes`: 0 rows; `news_accuracy`: 0 rows.
- `confluence_news_weights`: 3 rows, all `shadow`, weight 0, and
  `gate_passed_last=false` with zero sessions/pairs.
- `daily_bars`: IEX only (493,596 rows across 1,007 tickers); no SIP feed was
  present. The latest recorded NWF4 job remained 2026-10-11 06:00 UTC.

The preliminary report's “496 non-null rows” was correct; the larger 2,066
count includes rows with null `news_score`. The live recheck confirms the
not-eligible decision. No rows or weights were changed.
