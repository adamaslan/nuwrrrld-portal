# NWF Portal system design

The web portal turns dated market observations into signals, portfolio explanations, and an AI Council debate. It also manages account access and subscriptions. This page explains how the pieces fit together. It is not a live uptime report or a description of the separate mobile app.

**Reviewed December 13, 2026**, against portal `main` at `cff680b`. The diagrams describe responsibilities and approved data paths in source. A committed workflow, adapter, or UI is not proof that a job ran, a provider is healthy, or a feature is enabled.

## System at a glance

```mermaid
flowchart TD
    User["Member browser"] --> Web["Next.js on Vercel"]
    Web --> Access["Clerk and Stripe"]
    Web -->|"Reads signals"| Signals["gcp3"]
    Web --> DB["Neon"]
    Jobs["Hydration worker"] --> Intake["Portal validates card writes"]
    Intake --> DB
```

The portal owns what members see, the API routes they call, and account access checks. Neon holds the portal's application records. Upstream feeds and batch workers supply data, but they do not all run on the same schedule or share the same owner. Mobile and backend repositories are separate systems with selected shared contracts, not identical copies of this app.

## How market data becomes a user-facing result

```mermaid
flowchart TD
    Feed["Market data"] --> Batch["Validate and hydrate"]
    Batch --> Cards["Dated ticker cards"]
    Cards --> Score["Score and Optimizer"]
    Cards -->|"Signal fallback"| Brief["Council brief"]
    Signals["gcp3 signals"] -->|"Preferred"| Brief
    Evidence["Rules and history"] --> Brief
    Brief --> Explain["AI via OpenRouter"]
```

The rules-based score and optimizer can use stored cards without a live model call. Council grounding prefers gcp3 signals and falls back to a stored ticker card when available. It separately incorporates grounding rules, backtests and prior verdicts when present. Council and AI explanations need a provider and may be unavailable independently. Signal views can also use gcp3 or a cached digest, depending on the route. An undated digest is not current market data. The diagram describes dependencies, not a claim that every result uses the same snapshot.

## Design principles

| Principle | What that means here |
| --- | --- |
| Show the date, not just the number. | Keep the market session, timestamp, source, and coverage with the output. Missing timestamps are unknown, not fresh. |
| Keep core calculations independent of AI. | Calculate Portfolio Health from dated cards. Use a model for explanation or deliberation, without making provider uptime a prerequisite for the score. |
| Make partial failure visible. | Label stale signals, unavailable providers, and incomplete coverage. Do not replace missing values with credible-looking zeros or call a partial run complete. |
| Separate account, data, and effect boundaries. | Clerk and the portal enforce access; Stripe handles billing. Market facts are not private portfolio records. Paper simulations are not brokerage execution. |
| Prefer explicit opt-ins and measurable gates. | Keep experimental model paths out of active Council decisions until wired, reviewed, and proven. A merge, a deployed route, and a successful run are separate milestones. |
| Share contracts, not assumptions. | Reuse stable code where web and mobile share a behavior. Check parity explicitly rather than assuming a portal change ships on mobile. |

## What is in main, and what that proves

| Area | Evidence and limit |
| --- | --- |
| Council | [#503](https://github.com/adamaslan/nuwrrrld-portal/pull/503) adds the full five-seat debate view. [#475](https://github.com/adamaslan/nuwrrrld-portal/pull/475) and [#477](https://github.com/adamaslan/nuwrrrld-portal/pull/477) add an offline ADK seat runner and free-model transport. The current Council caller does not use that ADK seat. |
| Portfolio | [#510](https://github.com/adamaslan/nuwrrrld-portal/pull/510) explains the rules-based score and shows the optimizer's source signals. It does not restore the separate provider-backed AI check. |
| Freshness | [#505](https://github.com/adamaslan/nuwrrrld-portal/pull/505) restores dated Followed Tickers history. [#507](https://github.com/adamaslan/nuwrrrld-portal/pull/507) stops treating signals with unknown timestamps as fresh. Neither guarantees a new data run occurred. |
| Background work | Hydration, precompute and export are separate workflow definitions. Check the actual scheduler and latest run before calling a lane live. |

## Read next

- [Wiki index](index.md) for the page catalog and [Overview](overview.md) for earlier implementation context.
- [Portfolio Intelligence](entity-portfolio-intelligence.md), [Signal Data Plane](entity-signal-data-plane.md), and [Ticker Universe Pipeline](entity-ticker-universe-pipeline.md) for data details.
- [AI Council](entity-ai-council.md), [AI architecture](../ai-architecture.md), and [Billing](entity-billing.md) for subsystem design.
