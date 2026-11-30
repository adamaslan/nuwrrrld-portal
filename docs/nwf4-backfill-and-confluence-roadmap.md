# Getting nwf4 to write like the portal's other live pipelines

**Written:** 2026-10-10. **Updated 2026-10-11** after N1/N3 were actually built.
**Audience:** the owner/developer
**Status:** N1 (backfill) and N3 (confluence wiring) are now **built, tested,
not yet run/deployed**. See §4 (new) for exactly what exists, what was
verified, and what's still blocked. §1-§3 below are kept as written on
2026-10-10 — they were the plan, and §4 is the as-built reality, so a reader
can see where they diverge (they mostly don't).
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

---

## 4. As-built (2026-10-11): N1 and N3, on branch `feat/nwf4-backfill-confluence`

Built in its own worktree (`../nuwrrrld-portal-nwf4-backfill`) off `origin/main`,
per the branch-isolation rule — the plan in §1-§3 didn't change; this records
what actually landed and what's still open before it ships.

### 4.1 N3 — confluence wiring (weight still 0)

All five pieces from §1.2:

1. `lib/shared/news-confluence.json` — the five constants verbatim.
2. `lib/shared/news-vote.mjs` — the §8.2 `news_vote` formula, plus the
   three-state `isNeutralNewsScore` helper. Smoke-tested by hand (weight=0 →
   0, null score → 0, a real weight/z/score triple → a bounded [-1,1] value).
3. **`confluence()` in `scripts/lib/hydrate-indicators.mjs`** — took a 4th,
   optional `newsVote` argument. **A real bug was caught and fixed during
   this work, not after**: the first draft computed `direction` from the vote
   array *after* news was pushed into it, which let an all-neutral technical
   read plus a strong news vote manufacture a non-neutral-looking magnitude
   under a "neutral" label — a direct violation of §8.1's "news can't create
   a direction on its own." Fixed by locking `techNet`/`direction` before
   news is ever added to the array (matching this file's own doc comment,
   which now explains why the ordering matters). 26/26 tests pass in
   `__tests__/hydrate-indicators.test.ts`, 6 of them new, including the exact
   regression case above.
4. **`_confluence()` in `deploy/universe-hydration/modal_app.py`** — the
   Python mirror, with the identical bug and identical fix: direction is
   locked from `raw`/`bull_count`/`bear_count` (technical votes only) before
   `news_vote` is folded into magnitude. Verified by hand (no pytest file
   exists for this app) with a stubbed `modal` module — 7 cases: zero
   technical votes + strong news stays `(0.0, 'neutral')`; weight=0 and
   `state='absent'` are byte-identical to omitting the argument entirely;
   agreeing news raises magnitude without exceeding 100; disagreeing news
   lowers magnitude but never below 0 or past the locked direction. **This
   engine is still undeployed** (§10.1b's own note) — the fix exists for
   parity with the live JS engine per §8.1, not because anything calls it in
   production.
5. **`GET /api/pipeline/news-scores`** — new route, `PORTAL_PUSH_SECRET`
   auth (same secret `hydrate-universe` already uses, since the same script
   calls both). Reads the latest `news_ticker_scores` row per ticker for a
   session plus the latest `confluence_news_weights` row. Fails loud
   (503/500), per §8.2's explicit "a news outage never blocks cards, but it
   has to be a decision the caller makes, not something hidden."
6. **`scripts/hydrate-local.mjs`** — one `fetchNewsScores(barDate)` call per
   run (not per ticker), logged, with the §8.2 fallback baked in (any
   failure → `{weight: 0, scores: {}}` + a WARNING, never a thrown error).
   `rowFor()` now computes the technical-only score first (stored as
   `confluenceTechnical`), then the news vote, then calls `confluence()` with
   both — so the row it POSTs carries all four new columns.
7. **The ingest route and `lib/ticker-cards-db.ts`** — `HydrateRow` and
   `StoredCard` both gained the 4 optional fields; `upsertCards`' INSERT/
   UPDATE now writes `confluence_technical`/`news_score`/`news_vote`/
   `news_weight_version`. `rowToStored` reads them back.
8. **The `ticker_cards` ALTER itself was already live** — turned out to be
   part of PR #241, not something this work needed to add. §1.2 step 5 above
   (written 2026-10-10) was already stale by the time this was built;
   corrected here rather than silently left wrong.

**Verification, this session:**
- `npx vitest run __tests__/hydrate-indicators.test.ts` — 26/26 pass (20 pre-existing + 6 new).
- `npx vitest run` (the full suite) — 1180 passed, 2 failed (both in
  `__tests__/live/council-verdict.live.test.ts`, which hits a real LLM API —
  pre-existing flakiness, unrelated to this change; confirmed by re-reading
  the failure, not just the count), 20 skipped.
- `npx tsc --noEmit -p tsconfig.json` before and after: **identical** error
  set (29 pre-existing, none in the touched files).
- **Not yet verified**: an actual `node scripts/hydrate-local.mjs` run
  against a real session with a real `news_ticker_scores` row, because
  Modal's billing block (§4.3) stopped nwf4's live jobs from producing any
  for this session to read. The wiring is exercised down to "the route
  returns the right shape" by construction, not by an end-to-end run.

### 4.2 N1 — history backfill (B0-B7 built, not run)

New files, all in `deploy/aws-modal-news/`:

- `backfill_core.py` — pure logic: `month_shards()`, `shard_bounds()`,
  `checksum()`, `assign_splits()` (§10.2.7's 60%/20-session-embargo/40%),
  `project_census()` + `go_no_go()` (§10.2.6's three gates, failing closed
  when storage headroom was never measured). 19 tests, all passing.
- `backfill.py` — B0-B7 as Modal functions on the same `app` `modal_app.py`
  defines (imported at the bottom of that file so `modal deploy` picks up
  both). **Reuses the live jobs directly rather than reimplementing them**:
  B4 calls `news_score_articles` in a loop (that function already finds any
  unscored article regardless of how it got ingested); B5 calls
  `news_aggregate(session=d, force=True)` once per historical trading
  session (that function already accepts an arbitrary session + a force
  flag). B6 and B7 are genuinely new — the live jobs don't assign or slice by
  `split`, which is a backfill-only concept — but both still call the shared
  `news_core.label_outcome()` / `compute_slice_metrics()` pure functions the
  live jobs use.
- Schema: `news_backfill_runs`, `news_backfill_shards` (§10.2.3's tracking
  tables), plus the provenance columns (`ingest_mode`, `backfill_run_id`,
  `max_article_created_at`, `warmup`, `split`, `bar_feed`, `exit_bar_date`)
  on `news_articles`/`news_ticker_scores`/`news_score_outcomes`. All
  additive with safe defaults (`ingest_mode` defaults `'live'`); regenerated
  `schema.sqlite.sql` and `db:check-sqlite-schema` passes.
- **`daily_bars` already existed** with the `feed` column B1 needs (PK
  `(ticker, feed, bar_date)`) — found while adding the backfill schema, not
  something this work had to create. §0's claim that this table might not
  exist in the repo was itself wrong; it was a search-tool miss in an earlier
  session, not a real gap.
- `news_io.py` gained `fetch_daily_bars()` (B1) and `fetch_news_window()`
  (B0/B2 — paginates with a client-side `end` cutoff and a hard `max_pages`
  stop, since Alpaca's news endpoint doesn't reliably honor a server-side
  `end` on this account's plan).

**Verification, this session:**
- `python3 -m pytest tests/` — 104/104 pass (85 pre-existing `news_core`
  tests + 19 new `backfill_core` tests).
- `python3 -m py_compile` on every touched/new `.py` file — clean.
- **A second real bug was caught here, in TypeScript, by this same work**:
  the §10.2.3 schema addition put `news_articles.ingest_mode`/
  `news_ticker_scores.*`/`news_score_outcomes.*` only in `ALTER TABLE ADD
  COLUMN IF NOT EXISTS` statements — the pattern the design doc itself
  specifies. SQLite has no `ADD COLUMN IF NOT EXISTS` syntax at all, and
  (unlike the `ticker_cards` precedent this repo already had) these three
  tables' `CREATE TABLE` statements didn't also declare the columns, so
  `npx vitest run` failed `__tests__/db-parity/lib-db-modules.test.ts` with
  `near "EXISTS": syntax error` loading `schema.sqlite.sql`. Fixed by adding
  the columns to the three `CREATE TABLE` statements (matching the
  `ticker_cards` pattern exactly) and extending
  `scripts/gen-sqlite-schema.mjs`'s `DROP_STATEMENT_PATTERNS` with 8 new
  regexes so the now-redundant Postgres-migration ALTERs are stripped for
  SQLite, same as the existing `ticker_cards` ones. `npx vitest run
  --exclude "**/live/**"` afterward: **1145 passed, 0 failed, 20 skipped**
  — confirmed clean, not just the one fixed test.
- A fake-`modal`-module import test confirmed `backfill.py`'s functions
  register on the same `app` object `modal_app.py` defines, and that the
  circular import (`backfill.py` imports `news_aggregate`/
  `news_score_articles` back from `modal_app`, which imports `backfill` at
  its own end) actually resolves rather than deadlocking.
- **Not run against live Alpaca/Neon** — see §4.3.

### 4.3 Blocked: Modal workspace has exceeded its spend limit

The agreed plan for this session was to also kick off a live, read-only B0
census. `modal app list` confirmed `nwf4` is genuinely deployed (state
`deployed`, matching §10.1b's claim), and `modal run
deploy/aws-modal-news/modal_app.py::app.run_stage --stage start ...` correctly
listed every new function (`backfill_start` through `backfill_metrics`) —
proof the wiring is structurally sound. The actual invocation failed with:

```
Error: Workspace ac-JfpcZhUHczQNAL8exVXHyN has exceeded its spend limit
```

This is an account-level billing block, not a code or auth problem — nothing
in this session can fix it. Per the local-first fallback, Alpaca's own `/v2/clock`
was confirmed reachable directly from the laptop with the same
`ALPACA_API_KEY`/`ALPACA_API_SECRET` (`200`, `is_open: false`), so the vendor
side is fine; AWS/DynamoDB credentials are scoped to the Modal secret only
(not present in `.env.local` by design — see the "purpose-scoped secrets"
convention in `modal_app.py`'s own docstring), so a full local replica of B0
wasn't attempted rather than built a parallel, less-faithful path.

**To actually run anything in this pipeline, the spend limit needs raising
first** (Modal dashboard → workspace → billing). Once it is:

```bash
cd ~/code/nuwrrrld-portal-nwf4-backfill
export PATH=/opt/homebrew/Caskroom/miniforge/base/bin:$PATH
WS=$(date -v-7d +%Y-%m-%d); WE=$(date +%Y-%m-%d)
modal run deploy/aws-modal-news/modal_app.py::app.run_stage --stage start --window-start "$WS" --window-end "$WE"
```
Expect a JSON object with a `run_id`. Then:
```bash
RUN_ID=<the run_id from above>
modal run deploy/aws-modal-news/modal_app.py::app.run_stage --stage B0 --run-id "$RUN_ID" --window-start "$WS" --window-end "$WE"
```
Expect a JSON object with `"go": true` (a 7-day window is tiny; it should
clear both gates easily) — if `"go": false`, read `"reasons"` before touching
B1/B2.

### 4.4 What's still not done after this session

- Nothing has run against live Alpaca/Neon from this branch (§4.3).
- `node scripts/hydrate-local.mjs` has not been run end-to-end with a real
  news-scores response.
- The full 2-year B0 census (the real one, not the 7-day validation window
  above) has not run.
- B2 (raw archive) was written to read/write gzip JSONL against the
  `nwf4-raw` Modal Volume, but a Volume only exists inside a Modal
  container — this cannot be smoke-tested locally the way the pure logic
  and the live-job-reuse stages could be. First real exercise of this code
  path will be its first live `modal run`.
- Event/source weight re-fitting (§7.3 step 2) stays a documented
  non-goal of B7 here, same as the live `news_accuracy_eval`'s own
  "proposal only" scope note — B7 computes and stores the fit/holdout
  metrics; it does not re-fit `EVENT_TAXONOMY`/source weights.
- `/fixy`-gated items: none this session — no new ALTER touched a table
  that didn't already have a safe, additive, default-backed column pattern
  already in use elsewhere in this same migration family.
