# Followed Tickers — Ethos and Timeline

**Written:** 2026-10-09
**Scope:** `nuwrrrld-portal`, the Followed Tickers dashboard (`/dashboard/followed-tickers`)
and the pipelines behind it. For the mechanics (horizons, scoring formulas, data
model) see [tickers-followed.md](tickers-followed.md). This file covers why the
feature exists and how it got to where it is.

---

## Ethos

### 1. A call that can't be wrong in public isn't a call
Once a month the app freezes its 10 strongest bearish and 10 strongest bullish
signals. Freezing is the point. A rolling watchlist re-picks every day, so a bad
call drops off the ranking before anyone can score it. A frozen cohort has to
stay wrong in public.

### 2. Judge the app by its own strongest convictions
The cohort isn't a random sample. It's the calls the product feels most sure
about. If those don't beat the baselines, the weaker calls won't either. If
they do, there's something worth building on.

### 3. Outcome and reasoning are separate questions
- **Did the price move the way the call said?** Plain arithmetic against
  realized prices, with no model involved.
- **Was the stated reasoning grounded and falsifiable?** Graded by an LLM judge
  that never sees the outcome.

A right call for an ungrounded reason and a wrong call with sound reasoning are
different failures. One blended score hides both.

### 4. Never publish a number that isn't earned
- A hit rate over fewer than 30 resolved picks isn't shown as a rate. The page
  shows counts instead.
- A horizon exits on its own trading-day offset. If that day's close is missing,
  the horizon is voided, never scored against a later price.
- A price must be fresh and must record its source (`live_prices`,
  `alpaca_iex`, `alpaca_daily_bar`, `daily_bars`). Mixed sources are never
  indistinguishable.
- The judge is itself checked. If it disagrees with a checked-in gold set more
  than 20% of the time, the run publishes nothing.

### 5. Empty is a bug, not a state
The feature's worst failures were silent: green workflows over empty tables. A
quiet day must still leave a row, a skipped job must not report success, and a
grade of "no data" must be traced to its cause rather than averaged in.

### 6. Show the seams
Data added after the fact (backfilled closes, backfilled verdicts) is tagged as
such. A reader should always be able to tell what was captured on the day and
what was reconstructed.

### 7. Free-tier and cheap by design
Council and judge calls run on the free model chain, off-market where possible,
so the benchmark never competes with interactive traffic. The cost of that
choice is flakiness, so coverage is allowed to be partial, but it is never
faked.

---

## Timeline

| Date | Event |
|---|---|
| 2026-08-30 | **Idea lands** (PR #85). Monthly bear/bull cohort plus daily tracking, as CI workflows shipped ahead of their routes. [Details](#2026-08-30--the-idea-lands-pr-85) |
| 2026-08-31 | **Benchmark design** (PR #87): the cohort becomes an eval, with horizons, baselines, and a separate LLM judge. [Details](#2026-08-31--the-benchmark-design-pr-87) |
| 2026-08-31 | **Harness built** (PR #90): 3-table schema, scoring math, judge rubric with gold-set gate, three pipeline routes. |
| 2026-08-31 | **Dashboard** (PR #92): Cohort, Scoreboard and Judge tabs, including the hit-vs-judge quadrant. |
| 2026-09-07 | **Council seats fixed** (PR #115): dead and paid models replaced, per-run model-usage log added. |
| 2026-10-04 | **Found dead** (PR #217): the pipeline had never written a production row. Secret prechecks failed on the default token, the track gate skipped the late cron while reporting green, and entry prices came from a 176-ticker table. Fixed, and horizons now exit on their own offset. |
| 2026-10-04 | **First cohort frozen**: 20 picks (10 bull, 10 bear). |
| 2026-10-05 | **First observation recorded**; first and only `d1` score for one pick. |
| 2026-10-07 | **504s stopped** (PR #226): concurrency and a time budget bound the daily run. |
| 2026-10-08 | Track runs succeed daily, yet record `close: null` for every pick. |
| 2026-10-09 | **Empty tabs diagnosed** (PR #245). The evening observer found no close on any price rung. Council grounding hit a gcp3 endpoint that returns "not found" for every symbol. Fixed with an Alpaca daily-bar rung and a stored-card fallback. 79 missing observations backfilled; all 20 picks scored at `d1`; 16 graded by the judge. |

## The first two days in detail

### 2026-08-30 — The idea lands (PR #85)

**The question it answered:** what does the app actually believe most strongly
right now, and does it turn out to be right? The product already had three
analysis features: backtest hit-rates, the live signal, and the AI council. Nothing
tracked them against each other over time on a fixed set of names.

**What shipped**
- A self-selecting list of 20 tickers, the 10 strongest bearish and 10 strongest
  bullish calls from the ranked signal universe, refreshed monthly.
- `select-followed-tickers.yml`, monthly (1st, ~10 AM ET): rank
  `/api/signals/top`, take the top 10 by strength per side, freeze them as the
  month's cohort, and archive the prior month.
- `track-followed-tickers.yml`, weekdays 3:30 PM ET after the afternoon
  pipeline: run the 20 through backtest, live signal and council, append the
  day's readings, and warn if the whole council cohort comes back neutral.
- `docs/tickers-followed.md`, a human-readable face for the cohort, and the first
  wiki concept page.

**Design choices made on day one**
- **Freeze, don't re-rank.** The cohort doesn't change mid-month even if the
  ranking shifts. A ticker may be dropped only if delisted or halted, with the
  reason noted inline.
- **Reuse the existing cron pattern.** Both workflows copied the afternoon
  pipeline's discipline: a market-hours gate, a `dry_run` input, secret checks,
  a concurrency guard, and a failure issue. The daily job's EST/EDT cron pair is
  gated on New York wall-clock time, which pre-empted two bugs that decision
  record had already documented.
- **Orchestration shipped ahead of its routes.** The workflows landed before
  `/api/pipeline/followed-tickers-select` and `/api/pipeline/followed-tickers`
  existed, so the schedule and contract could be reviewed on their own. A
  follow-up PR was to add the routes.

**The cost of that last choice:** for several weeks the workflows ran against
routes that didn't exist or didn't work. That is part of why the 10-04
incident found the pipeline had never written a row.

### 2026-08-31 — The benchmark design (PR #87)

A day later the doc was rewritten to treat the cohort as a benchmark instead of
a watchlist. This PR is documentation only, and it holds the reasoning the
rest of the harness was built on.

**1. Each pick is a prediction with a timestamp.** At selection a pick is stamped
with `entry_price`, `direction`, `strength`, `signal_category` and the council's
stated `invalidation` level. That is the shape of a benchmark item.

**2. Seven horizons, resolved independently** against the same frozen entry.

| Key | Resolves at | Why it exists |
|---|---|---|
| `d1` | next close | Noise floor; only meaningful in aggregate |
| `w1` | +5 trading days | The swing horizon the engine is tuned for; the headline number early on |
| `m1` | +21 | The window a pick was the reigning pick |
| `m3` / `m6` | +63 / +126 | Survives an earnings cycle, then regime change |
| `ytd` | Dec 31 close | Comparable to how benchmarks publish; re-stated daily until year end |
| `y1` | +252 | Long-run number; not readable until about 2027-09 |

**3. Outcome scoring is arithmetic.** The signed return in the called direction
is bucketed as hit, miss, flat or void using a dead-band that grows with the
horizon: 0.5% for `d1`, 1% for `w1`, up to 8% for `y1`. A fixed band would make
long horizons look more accurate than they are. Flats are reported, never
dropped. The headline rate is hits over hits plus misses.

**4. Secondary measures.** Mean directional return, `days_held` (how long the
thesis survived before the live signal flipped), and calibration by stated
confidence.

**5. A separate LLM judge.** Graded weekly over a sample, not daily, because the
free tier can't afford 20 extra grounded calls a day. Two layers:
- Deterministic validators run first. Every number in the verdict must appear
  in the brief (within 1%), and entry, stop and target must be ordered
  correctly for the call's direction. An LLM is worse at that than a regex.
- The judge then scores five criteria from 0 to 2: grounding, falsifiability,
  internal consistency, specificity, and calibration language.

**6. Judge integrity rules.** Outcome-blind (it never sees the realized price).
A different model than the one that wrote the verdict. Rubric integers, not a
holistic score. Controlled for position and length bias. Anchored by a gold set
of about 20 hand-scored verdicts, where agreement under 80% discards the run.
Any judge or rubric change starts a new versioned series.

**7. Never blend the two scores.** Outcome and judge score form a quadrant. The
dangerous cell is a hit with a low judge score: right for no articulable
reason. A blended metric would promote exactly that cell.

**8. Integrity rules and baselines.** Freeze before observation, no survivorship
pruning, denominators always visible (no rate under n=30), no cherry-picking a
horizon, and an append-only scoreboard. Every rate is shown beside four
baselines: coin flip, always-long, buy-and-hold SPY, and the backtest prior for
the firing category. The bear side gets its own row, because bear calls in a
rising market fail for reasons unrelated to signal quality.

**What PR #87 left unbuilt:** all of it. The schema, scoring math, judge,
routes and dashboard came in the next three PRs the same day. Some of the
design promised more than was built: the baselines and the confidence-
calibration view in particular were specified here and are not yet on the page.

## What's still open

- Stale or junk judge grades (written before the grounding fix) need clearing so the next judge run regrades them.
- Four picks have no verdict yet; the free model chain often returns empty answers.
- The gcp3 `/signals` outage also affects interactive Nu AI council grounding.
- Hit rates stay hidden until 30 or more picks resolve per horizon, which a single 20-pick cohort won't reach. They appear as cohorts accumulate.
- Next real milestones: `w1` resolves after the 2026-10-09 close, `m1` around 2026-11-03, and the second cohort freezes 2026-11-01.

## Related

- [tickers-followed.md](tickers-followed.md): the mechanics
- [wiki-portal/concept-followed-tickers-tracking.md](wiki-portal/concept-followed-tickers-tracking.md)
- [wiki-portal/incident-2026-10-04-followed-tickers-never-produced-data.md](wiki-portal/incident-2026-10-04-followed-tickers-never-produced-data.md)
- [wiki-portal/incident-2026-10-09-followed-tickers-empty-scorecard-and-judge.md](wiki-portal/incident-2026-10-09-followed-tickers-empty-scorecard-and-judge.md)
