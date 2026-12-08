---
date: 2026-11-30
type: decision
tags: [se1, engine, provenance, kernel, fail-closed]
sources: [lib/engine/recipe-runner.mjs, lib/engine/recipe-runner.d.mts, lib/engine/tests/recipe-runner.mjs, __tests__/recipe-runner.test.ts, PR#462]
---

# Decision: the dated-rows adapter retains declared provenance and does not certify it

## Decision

The bridge from dated rows to the shared scan kernel (PR #462) accepts a snapshot only when its provenance is explicit, its session calendar is supplied independently, and every row matches the snapshot's source, feed, adjustment, and currency. It keeps the declared provenance on its output and marks it `declared_not_certified: true`. It does not claim the data is verified, and every batch result stays at evidence level `E0` with `live_market_verified: false`.

## Date

2026-11-30 (PR #462 merged 2026-11-30 UTC; opened 2026-11-29)

## Context

The se1 results store does not exist yet (see [[decision-se1-pure-logic-before-results-store]]). The kernel needs a bounded, provenance-bearing input shape before any real rows can reach it. The bridge is pure: no database, provider, clock, LLM, or scheduler imports.

## Alternatives considered

- **Derive the calendar from observed bar dates.** Rejected: a missing bar would shorten the calendar and hide a gap. The calendar must come from an independent session source.
- **Fill missing row metadata from an environment or default feed.** Rejected: mixed or unknown feeds would look like one clean source.
- **Silently skip rows dated after the cutoff.** Chosen only in part: future rows are ignored before their values or metadata are read, so the output cannot depend on them. A row with a bad symbol or mismatched provenance still throws.
- **Certify the provenance inside the bridge.** Rejected: the bridge cannot check where the rows came from. It can only check what it was told.

## Consequences

- A mixed-provenance or uncalendared snapshot fails closed with an error. It does not return partial results.
- A batch is capped at 20 explicit recipe IDs, with no arbitrary expressions or hidden fan-out. A recipe that is missing its warm-up returns a kernel `missing` result, never a success.
- Market-scope recipes need point-in-time memberships for every session date, and every member must be present in the panel.
- Real-data behavior is still unverified. The adapter's tests use synthetic snapshots only.

## Validated by

- `__tests__/recipe-runner.test.ts` and `lib/engine/tests/recipe-runner.mjs`: valid and invalid snapshots, future-row exclusion, sparse-input validation (fixed in the PR), and a shared-kernel run.
- Not validated: any run against production dated rows, or any use from a route or UI.

## See also

- [[decision-se1-pure-logic-before-results-store]]
- [[concept-scan-expansion-s26]]
- [[index]]
