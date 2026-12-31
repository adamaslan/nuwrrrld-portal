---
date: 2026-12-30
type: decision
tags: [signals, summary, ai, grounding]
sources: [../../lib/shared/signal-summary.ts, ../../lib/shared/signal-standouts.ts, ../../app/dashboard/signals/SignalStandouts.tsx]
---

# Decision — Signal Card Summaries Come From Rules, Not a Model

## Decision

The closed signal card's summary and the "Today's standouts" picks are computed
by code from the signal payload. No model writes them. Every number quoted is a
field of the payload, and a sentence is dropped when its input is missing.

## Why

- Model text can state a number that is not in the facts. The plan's bar is
  zero such numbers, and a rule cannot break it.
- Summaries have to show on every card, including with the model switched off.
  A template always does.
- Picks are reproducible: the same digest gives the same charts, which makes the
  panel easy to test.

## Consequences

- Wording is plainer than model text would be. That is the cost.
- A later AI sentence would sit on top of this one and go through the same
  guard, not replace it.
- Graph 2 ranks by raw 1-day move, not volatility-normalised, until daily closes
  reach the page.

## See also

- [[entity-signal-data-plane]] — the card and its data
- [[decision-split-history-refetch]] — the bars these figures come from
