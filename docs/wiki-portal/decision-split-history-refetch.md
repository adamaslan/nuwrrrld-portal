---
date: 2026-12-30
type: decision
tags: [signals, bars, splits, alpaca, engine-bars]
sources: [../../scripts/engine-bars.mjs, ../../scripts/lib/splits.mjs, ../../docs/signals-page-backfill-and-cards-plan.md]
---

# Decision — Refetch a Ticker's Full History After It Splits

## Decision

`engine-bars` checks each nightly run for splits in the last 10 days. A ticker
with a split is refetched in full, so no stored bar stays on a pre-split price
basis. The check is a separate step: if it fails, the run logs a warning and
keeps its bars.

## Why

Incremental runs refetch only a 7-day overlap. Alpaca's split-adjusted bars
change for the whole history when a split happens, so older stored rows keep
the old price. The result was real: SOXX and ITA (3-for-1 on 2026-11-05) show
1-year returns of about −53% and −65%, when the split-adjusted figures are about
+40% and +4%. Those bad returns flowed into signals.

## Consequences

- Backfills (`--backfill-days`) already cover the full window and skip the check.
- A failed split check is retried on later runs, within the 10-day window.
- The hydration Cloud Run image has to be rebuilt to pick up `splits.mjs`.

## See also

- [[entity-signal-data-plane]] — where the bars and returns are used
- [[decision-engine-gate-on-skipped-hydration]] — the other rule about when the engine trusts stored bars
