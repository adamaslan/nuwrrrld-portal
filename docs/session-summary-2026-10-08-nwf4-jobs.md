# Session summary: building the nwf4 news jobs (2026-10-08)

Written for: the repo owner, as a record of what changed, what was verified, and what is still open.

## Goal

The pipeline-four test report showed the plumbing worked but none of the seven jobs existed. This session built all seven, ran each against live data, deployed them, and opened PR #241.

**The news weight stays 0.** No card score changes.

## Decisions you made up front

| Decision | Your answer |
|---|---|
| Neon migration (7 `news_*` tables plus 4 nullable `ticker_cards` columns) | Yes, both |
| Writes and deploy | Write to DynamoDB and Neon, run `modal deploy`, keep weight at 0 |
| Scorers | FinBERT plus lexicon; LLM scorer off |
| Git and PR shape | New worktree, 3 PRs, Finnhub allowed |
| Finnhub Modal secret (asked later) | Yes, create `nuwrrrld-finnhub` |
| Permission allowlist | Yes, add read-only rules |

The first round of questions missed the Finnhub secret. It was asked about afterwards.

## What was built

All code is in `deploy/aws-modal-news/`.

- `news_core.py`: pure logic only. Story clustering, lexicon scorer, ensemble, aggregation, labeling, metrics, the weight state machine and `due_jobs()`. 82 offline tests in `tests/test_news_core.py`.
- `news_io.py`: Alpaca (shared rate budget), Finnhub, DynamoDB stores, Neon helpers.
- `modal_app.py`: the seven jobs, a dispatcher, and two entrypoints (`::main` for the smoke check, `::run --job ...` for one job).
- `lib/db/schema.sql` plus the regenerated SQLite schema and generator rule.
- Wiki: new `entity-nwf4-news-pipeline.md`, a note in `entity-live-price-tier.md`, an index entry, and a central log line.

## Live results

| Job | Result |
|---|---|
| `news_ingest` | 150 fetched, 85 matched the 1,033-ticker universe; second run caught up |
| `news_score_articles` | 143 articles scored (lexicon, FinBERT, ensemble) |
| `news_corroborate` | 20 tickers checked, 4 articles corroborated |
| `news_aggregate` | 2026-10-08: 1,033 rows, 133 scored (7 bullish, 5 bearish, 121 neutral), 900 absent |
| `alpaca_live_poller` | 250-name live set, 75 changed prices written to Neon and DynamoDB |
| `news_label_outcomes` | Fails on purpose: no SIP bars for SPY in `daily_bars` |
| `news_accuracy_eval` | Ran with no outcomes; wrote a `shadow`, weight 0 row |

Neon before and after the migration: 2,016 cards both times, 0 with news values. A scheduled run spawned by the dispatcher appeared in `pipeline_run_log`.

## Problems found and fixed on the way

1. **No `DeleteItem` for the scoped IAM user.** The first ingest run did its work and then failed releasing its lock. Locks are now released by setting `expires_at` to 0. IAM was not widened.
2. **Missing out-of-order guard on `live_prices`.** The poller could have overwritten a newer Finnhub tick with an older IEX trade. Added `WHERE EXCLUDED.traded_at >= live_prices.traded_at`, and stored trade size as `volume`.
3. **Modal CLI needs `::main`.** With two entrypoints, a bare `modal run` fails. The docstring is fixed.
4. **Async warning on the Volume commit.** The model step now runs in a worker thread.

## Deliberate deviations from the design

- One dispatcher cron (`tick`) instead of seven, because Modal's Starter plan limits cron schedules.
- One PR with three commits instead of three PRs, because the jobs share one file.
- `nwf_seen` is written after the Neon commit, so a failed commit never loses an article.
- Corroboration ranks tickers by distinct stories in 24 hours, not `volume_z`.
- SPY is the benchmark for every ticker; no sector-ETF map exists in the repo.
- The lexicon is a curated subset of Loughran-McDonald.
- The scorer-weight re-fit is recorded as a proposal only.

## Open items

| Item | Why it matters |
|---|---|
| No SIP daily bars for SPY or the universe | Labeling cannot run, so no accuracy number can exist |
| No card history in `ticker_cards` | The change-in-IC check is NULL, so the weight gate cannot pass |
| Gate also needs 120 sessions | Weight stays `shadow` for months at the earliest |
| `live_prices` has no `source` column | Alpaca and Finnhub prices are indistinguishable once written |
| LLM scorer not implemented | Disabled by decision |
| Phase N1 backfill entrypoints | Not part of this work |
| Scheduled runs unverified over a full market day | The 16:05 aggregate, 19:00 labeler and Saturday evaluator have not fired yet |
| PR #241 CI pending, not merged | Worktree `../nuwrrrld-portal-nwf4-jobs` stays until it merges |
| 7 wiki-lint errors | All in two older pages, not in this PR |

## Housekeeping

- `.claude/settings.json` gained 7 read-only rules (a few `modal` and `aws dynamodb` reads plus the orient script). The file was already uncommitted in the main checkout, so these edits are uncommitted there.
- The design doc `docs/fin-api-and-4th-aws-modal-pipeline.md` is not in the PR because it holds account identifiers. Its status section (new §10.1b) was updated in the local copy.
- Mobile-web parity wiki pages were not updated, because no user-facing surface changed.

## Useful commands

```bash
# Read-only reachability check
export PATH=/opt/homebrew/Caskroom/miniforge/base/bin:$PATH
modal run deploy/aws-modal-news/modal_app.py::main
```

```bash
# Run one job by hand (from the worktree)
cd ~/code/nuwrrrld-portal-nwf4-jobs
export PATH=/opt/homebrew/Caskroom/miniforge/base/bin:$PATH
modal run deploy/aws-modal-news/modal_app.py::run --job news_aggregate --session 2026-10-08
```

```bash
# Offline tests
cd ~/code/nuwrrrld-portal-nwf4-jobs/deploy/aws-modal-news
export PATH=/opt/homebrew/Caskroom/miniforge/base/bin:$PATH
python -m pytest tests -q -p no:cacheprovider
```

```bash
# PR status
gh pr checks 241
```
