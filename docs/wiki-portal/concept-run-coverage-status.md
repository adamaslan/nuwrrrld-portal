---
date: 2026-09-22
type: concept
tags: [observability, pipelines, coverage, status]
sources: [../../lib/shared/run-status.ts, ../../lib/db/schema.sql, ../../lib/pipeline-run-log-db.ts, ../modal-pipeline-status.md, ../pain-points-100-2026-10-13.md, PR#155, PR#284, PR#470]
---

# Concept: Run Coverage Status

A pipeline run is not just crash-or-not — it can finish "successfully" while
having done far less than it was supposed to. `docs/modal-pipeline-status.md`
names the concrete case that motivated this: `hydrate-universe` carding
700 of 762 stocks exits with a green workflow, because nothing measured
*coverage*, only whether the process threw.

## The pattern

`lib/shared/run-status.ts`'s `computeRunStatus()` turns `{ expected, filled,
threw, hadFallback, hadEmpty }` into one of four states, checked in this order:

1. **`fail`** — the run threw, regardless of how much it filled before that.
2. **`fail`** — `filled / expected` is below `PARTIAL_COVERAGE_THRESHOLD` (0.95),
   even if nothing threw. A pipeline that quietly wrote 92% of its universe
   and returned 200 is a failure, not a success.
3. **`partial`** — filled some but not all, at or above the 0.95 ratio.
4. **`degraded`** — fully filled, but a `FREE_MODEL_CHAIN` fallback served at
   least one item, or an item came back `empty`. Model-quality signal, not a
   coverage gap — [[concept-free-tier-resilience]]'s Layer 6 already tracks
   this via `RunItem.fallback`, `run-status.ts` just folds it into one column.
5. **`ok`** — fully filled, no substitution.

`partial` and `fail` are meant to open/update the existing `pipeline-failure`
GitHub issue, the same way each workflow's `notify` job already does.
`degraded` does not page anyone — it shows up in the daily report instead.

The grounding-pack compiler had a separate false-green case: it skipped chunks
whose model extraction failed, preserved their prior rows, and still returned
success when some other chunks succeeded. That allowed its recovery job to
close an outage while extraction remained incomplete. The current change makes
any live extraction failure fail the workflow after retaining successful writes;
chunks deferred solely by the run's extraction budget continue to resume later
without turning each intentional increment into a failure.

## Where it appears

The `status` value is stored on [[entity-model-usage-log|`pipeline_run_log`]]'s
new `status` column (`host`/`status`/`coverage`, PR #155), alongside a
`coverage` jsonb blob (`{ expected, filled, missing, missingCount,
staleCount }`).

**Proposed slot 2 writer (PR #296, draft):** the standalone worker records one
run row on its target hydration branch and grades ticker-level coverage against
the existing 0.95 threshold, with explicitly unservable symbols handled under
the shared ceiling. This is not evidence of deployed behavior: the branch
credentials are still unprovisioned, and no scheduled run has been observed.

**Wired up 2026-09-22 (PR #158, Phase 4):** `hydrate-universe` is the first
real caller of `computeRunStatus()`, logging once per POST chunk with
`coverage` scoped to that chunk's own universe (`coverageForUniverseAndDate()`
in `ticker-cards-db.ts` — stocks and ETFs post separately, so a whole-universe
`expected` would misreport either lane). Verified against a live 2-symbol
run: `status: "fail"` at 2/762 filled, correctly below the 0.95 threshold.
See [[entity-ticker-universe-pipeline]] failure 16 for the full change.

`run-status.ts` is pure and dependency-free by the same rule as
[[concept-followed-tickers-tracking|universe-policy.ts]] and its siblings: no
`DATABASE_URL` import, so the status table's edge cases (exact threshold
ratio, `expected: 0`, throw-with-full-coverage) are unit-tested directly
rather than only reachable through a live pipeline run.

## Contradictions / tensions

> ⚠️ **October 13 audit snapshot:** the intended per-chunk status contract above
> did not match production observations. Of 329 hydration run-log rows in the
> prior 14 days, 300 were non-`ok`; each nightly run included six `fail`
> batches with zero failed symbols. The workflow still passed because it
> checked write counts rather than the run-log result. The audit also found
> writers that left `status` null. See
> `docs/pain-points-100-2026-10-13.md` items 52–54. PR #280 proposes fixes;
> this page does not treat them as deployed while that PR remains open.

- The classifier treats `expected: 0` as automatically `ok` (a pipeline with
  nothing to do can't be short of coverage). That's correct for a genuinely
  empty run, but it's indistinguishable from a caller passing the wrong
  `expected` value (e.g. a universe-count query that silently returned 0) —
  the same "ran, logged nothing" ambiguity already flagged under
  [[entity-model-usage-log]]'s Known failures, just moved one level up.
- One fixed `PARTIAL_COVERAGE_THRESHOLD` (0.95) applies uniformly across every
  pipeline, in tension with the fact that `hydrate-universe` (762 stocks,
  natural per-symbol vendor flakiness) and `paper-portfolios` (8 fixed
  accounts, no such flakiness expected) have very different tolerances for
  what "a few missing" should mean.
- The inverse false-red (PR #470, open): the hydrate workflow's "wrote no
  cards" gate failed a run in which every card was **already current**. The
  upsert's bar-date guard refused each row because a run earlier that evening
  had stored the same bar date, and the script never surfaced the server's
  `skipped` counter. "Nothing written" can mean *nothing needed* or *nothing
  worked*. Only the skipped count tells them apart, so the gate now downgrades
  to a notice only when `skipped > 0` and no post/calc failures occurred, and
  it fails closed when the field is absent.

## Open questions

- ❓ Now that `hydrate-universe` writes `status`, should the nulogdash
  pipelines tab (`/dashboard/nulogdash/pipelines`) surface it as a badge next
  to the existing outcome counts, or is a filter/column enough for v1?
- ❓ Does the fixed 0.95 threshold survive contact with real
  `hydrate-universe` data at full-universe scale — the only run tested so far
  is a manual 2-symbol smoke test, not a real nightly chunk sequence — or does
  it need a per-pipeline override?

## See also

- [[entity-model-usage-log]] — the table this status lands on
- [[concept-free-tier-resilience]] — `degraded`'s model-substitution half
- `docs/modal-pipeline-status.md` — Design 1, the source of the status table
