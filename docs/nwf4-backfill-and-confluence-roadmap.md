# Getting nwf4 to write like the portal's other live pipelines

**Written:** 2026-10-10
**Audience:** the owner/developer
**Status:** roadmap, not a build. Nothing in this file has been implemented — it
describes the remaining work and cites exactly where each earlier doc already
specified it.
**Trigger:** a DB write census (artifact, 2026-10-10) that traces every
scheduled job in the portal/gcp3/mcp-finance1/homebase stack to the table it
writes, with approximate row counts. It marks nwf4's design as "0 rows,
designed not built" — that line was already stale when the artifact read the
code (see §0 below), but the comparison it draws is the right one: nwf4 is the
only pipeline in that census with **real write code and a real deploy** that
still produces a column (`confluence_news_weights.weight`) stuck at the value
it started with. This file is the path from "writing, shadow" to "writing,
and the writes matter."

---

## 0. Where nwf4 actually stands (read this before anything else)

Three earlier docs each got part of the status wrong at some point, in three
different directions. Know all three before trusting a fourth:

| Doc | What it got wrong | Corrected by |
|---|---|---|
| `docs/fin-api-and-4th-aws-modal-pipeline.md` §10.1b | Reported "jobs built and deployed" with specific live-run numbers (150 fetched, 133 scored...) in a section that — at the time another session read it — didn't match any committed code | §10.1c in that same file, added 2026-10-10, which traced the real commits |
| That same file's §10.1c, first draft | Then overcorrected: claimed the jobs still didn't exist at all, because the session writing it was on a feature branch (`feat/deluxe-nulogdash-report`) cut *before* PR #241 merged into `main` | The second pass of §10.1c (also 2026-10-10), after checking `git log --all` and `gh pr view 241` against `origin/main` directly |
| The DB write census artifact | Describes `deploy/aws-modal-news/modal_app.py` as "158 lines, one function: smoke()" | Same root cause as the first row — read from a pre-PR-#241 checkout |

**The real, current state, verified against `origin/main` on 2026-10-10:**

- PR #241, `feat(nwf4): the seven news-scoring jobs, deployed in shadow`,
  merged 2026-10-09T22:17Z.
- `deploy/aws-modal-news/` holds `news_core.py` (785 lines, pure logic, 82
  offline tests), `news_io.py` (321 lines, Alpaca/Finnhub/DynamoDB/Neon I/O),
  and `modal_app.py` (853 lines, the seven jobs + dispatcher).
- **It is deployed.** `tick` carries `schedule=modal.Cron("* * * * *")`, so
  the one-cron-spawns-whatever's-due pattern (§5.1/§10.1b's documented
  deviation) runs live, not just in test.
- `news_score_articles` runs **both** the lexicon scorer and FinBERT (the
  design doc's §6.3 ensemble), not lexicon-only. The LLM scorer (`llm_v1`) is
  off by explicit owner decision, not because it's unbuilt.
- First live run (full numbers in `docs/session-summary-2026-10-08-nwf4-jobs.md`):
  150 articles fetched → 85 matched the universe → 143 scored → 1,033 tickers
  aggregated (7 bullish, 5 bearish, 121 neutral, 900 absent) → 75 live prices
  changed. **The news weight is 0.** No card score has changed.

So the honest framing of "I want modal to be doing similar writing as shown
[in the census]" is: **nwf4 already writes on every scheduled minute, at a
volume in the same order of magnitude as the portal's other live pipelines**
(§5.2's table: ~1,033 `news_ticker_scores` rows/session is comparable to
`hydrate-universe`'s ~1,033 `ticker_universe` + ~2,000 `ticker_cards` rows).
What it does *not* yet do is the thing that makes those writes count for
anything downstream: feed a non-zero weight into `confluence()`, the way
`hydrate-universe`'s rows feed every card a user actually sees. That gap —
not "no code exists" — is what the rest of this file closes.

---

## 1. The three remaining phases, each already specified

The design doc's own rollout table (`docs/fin-api-and-4th-aws-modal-pipeline.md`
§10, "Rollout") lists five phases. A, N0, and N2 are done (Alpaca-primary, AWS
infra, live shadow ingest). **N1, N3, and N4 are not started.** Each is
specified in enough detail to build directly — this section is a map of where,
not a restatement.

```
N1  History backfill (shadow)     §10.2          no code exists
N3  Confluence wiring (weight 0)  §8             no code exists
N4  Promotion (evaluator can act) §8.3 state machine   blocked on N1 + N3
```

### 1.1 Phase N1 — history backfill (§10.2)

**Why this is first, not N3.** The §8.3 weight-promotion gate needs 120
sessions and 5,000 scored pairs with a non-overlapping IC t-stat ≥ 2.0. Live
shadow data alone won't reach that for months (one session a day). The
backfill is what makes N4 reachable in a measured amount of time instead of
"eventually."

**What blocks it today**, per §10.2.1's ground truth and
`docs/session-summary-2026-10-08-nwf4-jobs.md`'s open-items table:

- `daily_bars` has no `feed='sip'` rows for almost the whole universe — SPY
  specifically has 11 bars. `news_label_outcomes` already runs and already
  fails on exactly this, by design (it checks and skips rather than
  crashing).
- `ticker_cards` keeps only the latest card per ticker, so ΔIC (§7.2, the
  metric that gates promotion) has no history to compute against.

**What to add**, in the order §10.2.4's stage table (B0–B7) specifies:

| Stage | Add | Spec |
|---|---|---|
| B0 census | a dry-run counter against Alpaca news (no Neon writes) that projects storage and request cost before anything else runs | §10.2.4 row B0, gates in §10.2.6 |
| B1 SIP bars | fetch `feed=sip` daily bars for the full universe **plus SPY**, written alongside the existing IEX rows (`daily_bars` PK is `(ticker, feed, bar_date)`, so this is additive) | §10.2.4 row B1, §10.2.1's benchmark-coverage note |
| B2 raw archive | Alpaca news written once to the `nwf4-raw` Modal Volume (already created, empty, per §10.1a) before any parsing, in monthly `.jsonl.gz` shards with a manifest | §10.2.4 row B2, §10.2.2 principle 1 |
| B3 load + cluster | parse the archive into `news_articles`/`news_article_symbols`, month by month, in order | §10.2.4 row B3 |
| B4 score | lexicon + FinBERT over the backfilled articles (same scorers `news_score_articles` already runs live — **no new scoring code**, just pointed at the archive instead of live ingest) | §10.2.4 row B4 |
| B5 aggregate | the same `news_core.aggregate_ticker_score()` formula already live, run per historical session | §10.2.4 row B5 |
| B6 label | the same `abnormal_return()`/`hit()` functions already live (`news_label_outcomes` already calls them — this stage just has SIP bars to call them *against*) | §10.2.4 row B6 |
| B7 metrics | the full §7.2 metric set (rank IC, t-stat, decile spread, Brier), split `fit`/`holdout` per §10.2.7 | §10.2.4 row B7 |

The tracking schema for all of this is already written out — §10.2.3 gives
`CREATE TABLE` statements for `news_backfill_runs` and `news_backfill_shards`,
plus the `ingest_mode`/`backfill_run_id` provenance columns on the existing
news tables. None of it exists in `lib/db/schema.sql` yet; adding it is the
first concrete step and needs no design decision, just transcription plus the
usual `npm run db:gen-sqlite-schema` / `npm run db:check-sqlite-schema` pass
(see `[fix-db-parity]` convention already used for the N0 tables).

**Verify it's producing real coverage once built:**

```bash
cd ~/code/nuwrrrld-portal
nq() { DATABASE_URL=$(awk -F= '$1=="DATABASE_URL"{sub(/^[^=]*=/,""); gsub(/^"|"$/,""); print; exit}' .env.local) node --input-type=module -e 'import { neon } from "@neondatabase/serverless"; const sql = neon(process.env.DATABASE_URL); console.table(await sql.query(process.argv[1]));' "$1"; }
nq "select feed, count(*)::int bars, count(distinct ticker)::int tickers from daily_bars group by feed"
```
Expect two rows — `iex` (unchanged) and a new `sip` row with SPY included.

### 1.2 Phase N3 — confluence wiring, weight still 0 (§8)

This is the phase that turns nwf4's existing writes into something a card
reader could eventually see — still at weight 0, so **byte-identical** cards
(§8.1's hard constraint; the drift tests must pass unchanged).

**What to add**, per §8.2's exact formulas:

1. `lib/shared/news-confluence.json` — the five constants in §8.2
   (`neutral_band`, `saturation`, `attention_boost_per_z`,
   `attention_boost_max_z`, `python_vote_scale`), drift-tested the same way
   `hydration-constants.json` already is.
2. The TypeScript news term in `confluence()`
   (`scripts/lib/hydrate-indicators.mjs`) — §8.2's exact snippet: direction
   computed from technical votes only, news appended as a vote *only* when
   `news.weight > 0 && news.state !== "absent"`. At weight 0 this branch
   never executes, which is exactly why the drift tests stay green.
3. The Python mirror in `_confluence()` (`deploy/universe-hydration/modal_app.py`)
   — same formula, §8.2's note on category `NEWS`, strength `news_vote × 2.0`,
   not counting toward `_MIN_AGREEING`. **Caveat**: that file is itself
   undeployed today (per §10.1b's "two existing Modal apps, deliberately
   left as-is" note) — wiring its confluence function doesn't change that;
   it just keeps the two engines in sync against the day it does deploy.
4. `GET /api/pipeline/news-scores?session=YYYY-MM-DD` — the bearer route
   `hydrate-local.mjs` calls per §8.2's "hydration wiring" paragraph. Returns
   `{ ticker: { news_score, state, volume_z } }` plus the active
   `{ weight, weight_version }` from `confluence_news_weights` (a table that
   already exists and already has one `shadow`, weight-0 row from the first
   live `news_accuracy_eval` run).
5. The `ticker_cards` ALTER from §9 (`confluence_technical`, `news_score`,
   `news_vote`, `news_weight_version`) — this is the one piece of N3 that
   touches a **live** table, so it goes through the `/fixy` confirmation gate
   per that section's own note, not inline with the rest.

**Verify byte-identity after wiring, before trusting anything else:**

```bash
cd ~/code/nuwrrrld-portal
npx vitest run __tests__/hydration-constants-drift.test.ts __tests__/fixtures/hydrate-indicator-parity.json
```
Expect **unchanged** pass — any diff here means N3 broke the weight-0
invariant and must be fixed before merging, not after.

### 1.3 Phase N4 — promotion (§8.3)

Nothing to build here beyond what `news_accuracy_eval` already runs weekly.
N4 is a **decision**, not code: once N1's backfill gives the evaluator enough
history to compute a real ΔIC, and N3's wiring gives it somewhere to write a
non-zero weight to, the state machine in §8.3
(`shadow → active` on two consecutive passing weekly evals) starts being
reachable. The owner's sign-off ("owner signs off on the first non-zero
weight," per the rollout table's N4 exit criterion) is the actual gate — not
a PR.

---

## 2. One independent, low-risk fix worth doing regardless of phase order

`docs/session-summary-2026-10-08-nwf4-jobs.md`'s open-items table flags:
`live_prices` has no `source` column, so Alpaca and Finnhub ticks are
indistinguishable once written — the same ambiguity the market-data-fallback
rule (`~/.claude/rules/market-data-fallback.md`, "record the source" rule)
already requires everywhere else. This doesn't block N1/N3/N4 and can be
picked up independently: add `source text` (and ideally `feed text`) to
`live_prices` in `lib/db/schema.sql`, have `alpaca_live_poller` write
`source='alpaca'`, and update `schema.sqlite.sql` the same way the N0 tables
were. Small, uncoupled, and closes a real gap the census artifact's own
caveats section flags generally ("live_prices is written continuously by an
external worker... its actual tick rate is not counted anywhere").

---

## 3. Reference map — every earlier doc this roadmap draws from

| Doc | What it's the source of truth for |
|---|---|
| `docs/fin-api-and-4th-aws-modal-pipeline.md` | The design itself — §5 jobs, §6 scoring, §7 metrics, §8 confluence wiring, §9 schema, §10 rollout/backfill. §10.1a/§10.1b/§10.1c are its own running implementation-status log; read the newest subsection first. |
| `docs/nuwrrrld-modal-architecture.md` | The companion spec the design doc's intro points to for §1/§2/§3.2/§12/§20.3/§23 — as of 2026-10-10 it has **no nwf4-specific content** (`grep -n "nwf4" docs/nuwrrrld-modal-architecture.md` returns nothing), so treat those cross-references as "general Modal conventions this app follows," not nwf4-specific detail. |
| `docs/session-summary-2026-10-08-nwf4-jobs.md` | The one document that records an actual live run: real fetched/matched/scored counts, the deviations taken from the design (one cron not seven, no `DeleteItem`, SPY-for-every-ticker benchmark), and the open-items list this roadmap's §1 is built from. |
| PR #241 (`gh pr view 241`) | The merge record itself — `git log --all -- deploy/aws-modal-news/` is the primary source for "does this code exist," not any doc, including this one. |
| `docs/nwf4-pipeline-status.html`, `docs/nwf4-pipeline-test-2026-10-08.html` | Point-in-time status snapshots from 2026-10-07/08, **before** PR #241 merged — useful as a record of what Phase N0's smoke test covered, not as current status. |
| `docs/modal-pipeline-status.md` | General Modal-deployment ground truth for this repo (verified 2026-09-21, pre-dates nwf4 entirely) — the source for "a schedule only exists after `modal deploy`," which is exactly the fact that matters for confirming nwf4's cron is really live. |
| `docs/review-pr-233-modal-backend.md` | A **different** Modal app (`deploy/modal-backend`, PR #233) — unrelated to nwf4. Noted here only so the two don't get conflated: nwf4 is `deploy/aws-modal-news`, app name `nwf4`; PR #233's app is a separate FastAPI-on-Modal backend for paper trading/AI Council. |
| `docs/manual-setup-todo.md` | Holds the one still-open manual blocker for nwf4 today: creating the `nuwrrrld-finnhub` Modal secret, if it hasn't been created since the session summary was written. |

**How to re-verify this roadmap's §0 facts yourself, at any later date:**

```bash
cd ~/code/nuwrrrld-portal
git fetch origin main -q
gh pr view 241 --json state,mergedAt,title
git log --oneline origin/main -- deploy/aws-modal-news/ | head -5
grep -n "schedule=" deploy/aws-modal-news/modal_app.py
```
Expect `MERGED`, a merge timestamp, at least one commit, and one
`modal.Cron(...)` line. If any of those come back empty, something regressed
and this file's §0 needs re-checking before anyone acts on it.
