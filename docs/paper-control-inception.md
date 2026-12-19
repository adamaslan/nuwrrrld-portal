# Cash controls: explicit fixed-book inception

## Hand calculation: 2026-12-11 inception

Source task: homebase PR #191, ledger item “Fix NWF equal-weight and IVV
control portfolios.” Both controls are **buy and hold**: the allocation date
below is their one-time inception, not a recurring rebalance. The existing
inception implementation already budgets for slippage; this verification adds
independent numerical expectations rather than changing that mandate.

This is a deterministic synthetic fixture, **not historical market prices or
evidence that a production account was funded**. At noon Eastern on Friday
2026-12-11, each pristine account has $10,000. The first 25 tickers in the
frozen Core 50 list have reference price $100; the remaining 25 have $200.
IVV has reference price $500. All these securities receive 5 bps buy slippage.

For each allocation, `fill = reference × 1.0005` and
`quantity = floor((allocation / fill) × 1,000,000) / 1,000,000`.
Keep the remainder in cash; mark holdings at the reference quote, not fill.

| Book / group | Allocation per name | Fill | Shares per name | Total spend |
| --- | ---: | ---: | ---: | ---: |
| equal, first 25 | $200 | $100.05 | 1.999000 | $4,999.998750 |
| equal, last 25 | $200 | $200.10 | 0.999500 | $4,999.998750 |
| spy, IVV only | $10,000 | $500.25 | 19.990004 | $9,999.999501 |

For equal, holdings value is `25 × 1.999 × 100 + 25 × 0.9995 × 200 =
$9,995`; cash is $0.002500; NAV is **$9,995.002500**; total return is
**−0.049975%**. For IVV, holdings value is `19.990004 × 500 = $9,995.002`;
cash is $0.000499; NAV is **$9,995.002499**; total return is
**−0.04997501%**. First invested day return is unknown because there is no
previous invested settle. Fractional truncation leaves tiny residual cash.

For a subsequent synthetic 2026-12-14 settle, load those quantities and cash
unchanged and assume the previous invested close equals the inception NAV.
Mark the two Core 50 groups at $110 and $190, and IVV at $550:

- equal: `25 × 1.999 × 110 + 25 × 0.9995 × 190 + 0.0025 =`
  **$10,244.877500**; total return **2.448775%**.
- IVV: `19.990004 × 550 + 0.000499 =` **$10,994.502699**;
  total return **9.94502699%**.
- Day return is `(new NAV − previous invested NAV) / previous invested NAV`.
  Neither account buys or rebalances at this settle; equal weights can drift.

`__tests__/paper-control-engine.test.ts` verifies the actual engine's proposed
position and NAV writes against these numbers with DB, data, and model I/O
mocked. It checks share quantities, residual cash, inception and later returns,
and the absence of later orders. It does not prove PostgreSQL persistence or
live market data correctness.

### Dividends and splits

The engine marks fixed quantities with `live_prices` quotes (falling back to
average cost when absent). It does not credit cash dividends or reinvest
distributions, including IVV distributions. Returns are therefore price-only
and omission bias varies with each portfolio's distributions.

It also has no corporate-action ingestion or split adjustment to quantities,
average costs, or high-water marks. For example, a 2-for-1 split requires
doubling shares and halving cost basis; merely halving a quote on unchanged
shares produces a false 50% holding loss. The old design document's claim
that split rebasing was implemented was incorrect and is corrected here.
Do not infer splits from price jumps or describe these results as total return.
Corporate-action reconciliation and live inception verification remain open;
no production funding or historical repair is authorized by this fixture.

## Diagnosis

Nov 10 production arena and IVV account reads show cash $10,000, NAV $10,000, zero positions/orders and no invested performance. `seed-paper-portfolios.mjs` creates accounts/watchlists only. The old engine marks equal/spy but never buys either book, as already documented in paper-trading-v3 F1/D1. The zero is real cash behavior, not evidence of an invested benchmark's return.

Read-only sources:
- https://financial.nuwrrrld.com/api/paper/arena
- https://financial.nuwrrrld.com/api/paper/spy

## Fix

Cash-only controls display Awaiting first investment - cash only. NAV remains the genuine $10,000; return/comparison/metrics are unknown, not misleading 0. A real invested 0% stays 0. The status console decides this from current open positions, so a control that was invested and later fully liquidated would also read as unknown. Cash-only control marks are excluded from their curves and future metric calculations. No historical control prices or returns are invented.

Initialization is explicitly OFF for every ordinary cron/workflow. Only an approved targeted invocation of the existing authenticated pipeline with `initialize_control=true`, a single `account=equal` or `account=spy`, and a current nonsettle slot enables it. Existing PAPER_CRON_SECRET and production-DB guard are unchanged. No new secret/env/admin/migration needed. Deployment/merge alone must not buy anything. This code is not approval to invoke it.

Before inception, require an active account, pristine starting cash, no positions/orders, exactly the frozen Core50 or IVV watchlist and complete positive fresh prices. Invalid, over-30-minute-old or over-5-minute-future prices deny the entire plan. No partial book. Uses 6-decimal fractional shares and ordinary slippage inside the $10,000 cash budget. Controls never enter model arbitration, never rebalance and never refill historical/partial books. Fixed Core50 is tested against the canonical seed list.

An account-scoped transaction advisory lock plus guarded run INSERT rechecks no orders/positions and pristine matching cash. Each buy references that new run, so a competing cross-slot inception that loses the guard aborts atomically through FK; same-slot idempotency retains existing behavior. Mocked SQL tests inspect the lock/guard/order construction, but a real PostgreSQL concurrency run has NOT been performed.

After inception, value genuine holdings at current marks. Day return uses the previous invested settle close, not NAV at the start of the same slot. First invested day has unknown day return, with honest slippage included in total return. Existing cash-only settle history stays append-only and is excluded from control metrics. A stored settle snapshot remains a settle snapshot until recomputed by the normal engine.

## Activation remains separately gated

No portfolio mutation, hydration, model/data call, deployment, migration, reseed or account admin change was executed. The two books require owner-authorized actual inception at current prices. Do not backdate to the September seed date. Wait for a new current slot if one already has an idempotency run; do not delete run history to force a retry. Verify current prices/watchlists/cash/history again before the approved invocation, then read orders,positions,NAV and run provenance afterward.

Independent different-family review must check the exact final SQL/FK atomicity and metric filters. Required exact-head CI and authorized merge remain open; local tests are not clearance. Live functional output is unverified until approved current-price inception and subsequent marks are observed.
