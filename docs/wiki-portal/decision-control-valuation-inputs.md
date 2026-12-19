---
date: 2026-12-12
type: decision
tags: [paper-trading, controls, valuation]
sources: [PR#514, ../../lib/paper-engine.ts, ../../__tests__/paper-control-engine.test.ts]
---

# Decision: Require actual held prices for control valuation

## Decision

Invested equal-weight and IVV controls require a positive finite price for every holding before writing NAV. A missing or invalid mark skips the slot without a run record, allowing a later refresh to retry. Valid stale prices remain usable with existing stale-price metadata.

## Date

2026-12-12; proposed in PR #514, not deployed.

## Context

The engine used purchase cost when a held price was absent and accepted invalid numeric marks. That could manufacture benchmark returns consumed by [[entity-paper-portfolios]] and [[decision-paper-arena-settle-metrics]]. Cash-only inception remains explicitly authorized separately.

## Alternatives considered

Substituting cost makes a data gap look like investment performance. Persisting a skipped run would prevent a corrected-price retry of the same slot.

## Consequences

Incomplete control data produces a gap rather than a fabricated NAV. Existing historical rows are unchanged. The trading seats and the current price-freshness policy are unchanged.

## Validated by

The control engine test had ten expected failures before the fix and all 21 tests passed afterward. It covers both controls, invalid marks, fractional holdings, residual cash, and prior-close returns using supplied fixtures and mocked I/O. No live price or production execution evidence is claimed. Full-suite and typecheck failures in other paths remain unresolved; independent review remains required.

## See also

- [[concept-mobile-web-parity]]
- [[concept-sync-requirements]]
