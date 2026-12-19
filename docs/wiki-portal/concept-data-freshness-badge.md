---
date: 2026-12-04
type: concept
tags: [freshness, ux, provenance, followed-tickers]
sources: [lib/digest.ts, lib/shared/data-freshness.ts, components/evidence/FreshnessBadge.tsx, app/dashboard/followed-tickers/FollowedTickersClient.tsx]
---

# Concept: data freshness badge

## The pattern

A panel that shows data "through" a date states that date, and compares it to the reader's date. The age is measured in calendar days against a per-panel cadence. Past the cadence, the panel shows a stale marker with its age. Missing or unusable dates say "no data date" or leave the age unknown. They never imply freshness.

- `freshnessOf(asOf, today, cadenceDays)` is pure. It returns `fresh`, `stale`, or `unknown`, plus the age in days. Future-dated data is `unknown`, not a negative age.
- `FreshnessBadge` renders the date and the marker. The reader's date is read with `useSyncExternalStore` (null on the server and during hydration), so server and client markup match and no stale claim is made before mount.

## Where it appears

- Followed tickers, scoreboard horizon rows and the judge summary, with a 4-calendar-day cadence (covers a weekend plus one holiday for trading-day outcomes).
- Not yet wired: the other data panels named in WS24 items 70–71. Each needs its own cadence chosen from its source's refresh schedule.

## Signals digest: no source time means stale

The signals digest (`lib/digest.ts`) follows the same fail-closed rule. A signal's age comes only from a source-reported timestamp: the per-symbol `updated`, then the batch `updated`. When neither is usable, the request time still fills the display field, but the signal is marked stale rather than aged from that substitute. A backend `data_quality_score` still takes precedence. Before PR #507 the substitute was aged as if real, so signals of unknown age showed as fresh while the run header said "time unknown".

## Contradictions / tensions

> ❓ Open question: the cadence is one constant for the followed-tickers outcomes. Scan cards, hydration, and news each refresh on a different schedule, so each panel needs its own value. Unresolved.

## See also

- [[concept-graceful-degradation]]
- [[concept-cache-then-degrade]]
- [[index]]

## Digest order when a return ranking is withheld (FOCUS-1219-08)

When the Signal Digest's return ranking is withheld (mixed return intervals, or no signal qualifies), the list keeps every signal in confidence order and shows the reason, instead of going blank. A last-cached digest served during an outage is labelled "Stale" on the signals page. The ranking itself still never compares mixed intervals. Source: `digestOrder` in `lib/shared/signalFilters.ts`.
