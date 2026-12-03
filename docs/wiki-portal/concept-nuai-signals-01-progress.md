---
date: 2026-12-01
type: concept
tags: [nuai-signals-01, universe, phase-0, progress, blocked]
sources: [../nuai-signals-01-remaining-todo.md, ../nuai-signals-01-phase0-findings.md, ../../lib/shared/universe-graph-policy.ts, ../../app/scans/universe/page.tsx, ../../e2e/frontend/universe-graphs.spec.ts, PR#464]
---

# Concept: NUAI-SIGNALS-01 Progress

NUAI-SIGNALS-01 is the work to measure and then gate the full-universe signal
pipeline. Progress is tracked as weighted items in one to-do doc, not as a
phase checklist, because the full plan lives in another repo and is not
checked out here.

## The pattern

- **Weighted progress, with the basis written down.** The to-do doc lists each
  item with a weight and a state. Progress is the sum of earned weight over the
  total. At 2026-11-30 that is 5.0 of 9, or 56%. A percentage is only accepted
  with its basis beside it.
- **Offline first, then blocked.** Work that needs no database, provider call,
  or schema change is done first. When the offline items run out, the doc says
  so, and the progress number stops there rather than being pushed up.
- **Owner-blocked items are named, not worked around.** Each blocked item
  states the single action that unblocks it (quota restored, approval for an
  external sign-in, a migration confirmation, a product decision, a seed path).

## Where it appears

- Universe page run lineage: `runLineage` in `lib/shared/universe-graph-policy.ts`,
  shown on `app/scans/universe/page.tsx`. Unit-tested.
- R5 end-to-end spec for `/scans/universe` in `e2e/frontend/universe-graphs.spec.ts`.
  It is listed by Playwright but has not been run: its `frontend` project signs
  in to Clerk through `auth-setup`.
- Phase 0 measurement script `scripts/nuai-phase0-measure.mjs`. Its live run
  returns HTTP 402 from Neon (quota). The findings doc records the last attempt.
- PR #464 carries the offline work as a checkpoint.

## Open items (as of 2026-12-01)

| Item | State | What unblocks it |
|---|---|---|
| Phase 0 DB measurement | quota-blocked (402) | Neon quota restored by the owner |
| R5 E2E run | not run | Owner approval for the Clerk sign-in step |
| R3 partial-run aggregate | 0 | Owner-confirmed schema migration |
| Phase 3 daily aggregate | 0 | Same migration as R3 |
| R1 publication gate before LLM | 0 | Owner decision; the to-do recommends a pure function in `lib/shared/` |
| Universe seed CSV | unmeasured | Path to `seed/universe_symbols.csv`, or a clone of the signals-app repo |

## Contradictions / tensions

- The brief that started this run asked for 75%. The items that remain all
  wait on an owner action, so 75% is not reachable offline. The doc says so
  and does not inflate the number.
- Local commits are pushed and a PR is open, but the R5 spec and `next build`
  are not verified. A green unit run is not a green feature.

## See also

- [[concept-run-coverage-status]] — the coverage vocabulary the universe run
  lineage is built on.
- [[concept-cache-then-degrade]] — the fallback posture the Phase 0 measurement
  has to respect when the database is unavailable.
- [[concept-mobile-web-parity]] — parity pages are not refreshed by this
  ingest; see the log line for the reason.
