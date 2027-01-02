---
date: 2026-12-30
type: concept
tags: [signals, fast-scans, nightly, flags, ai-guard, robustness]
sources: [../../deploy/signals-page/modal_app.py, ../../deploy/modal-backend/nuwrrrld/core/signals_page/, ../../lib/shared/fast-scans.ts, ../../lib/shared/fast-scans-run.ts, ../../lib/shared/ai-text-guard.ts, ../../lib/shared/signals-ai-batch.ts, ../../lib/flags.ts, ../../docs/signals-page-10x-plan.md]
---

# Concept — Signals Page 10x: Stored Nightly Facts, Gated Surfaces

Written by Claude Haiku 5.5 (claude-haiku-5-5), 2026-12-30

## The pattern

The signals page reads stored rows, not live computation. A nightly job writes
three kinds of row, and the page only reads them:

- `signal_facts` and `signal_snapshot` (Python, built from the digest and stored bars),
- `fast_scans` (six bottom-scan functions run on stored bars, with #266 settings),
- `signal_card_ai` (card-pack text, once a live AI run is approved).

Each kind has one pure core that is tested in isolation. The I/O sits in a thin
route or `store.py`, and each write path is dry-run by default. Every surface the
page shows is behind a flag, and all three flags are off.

Fast-scan results keep "found nothing" separate from "could not run", and a
stored scan counts as stale when its date is older than the last completed session.

AI text passes a guard before it is shown. It rejects advice phrasing, and it
rejects any number the facts do not contain. A field that fails keeps its
template fallback, so the page never shows unchecked model text.

## Where it appears

- Python: `deploy/modal-backend/nuwrrrld/core/signals_page/` (P01–P25 pure functions, `store.py` I/O), `deploy/signals-page/modal_app.py` (facts and scans stages; schedule disabled).
- TypeScript: `lib/shared/fast-scans*.ts`, `lib/shared/ai-text-guard.ts`, `lib/shared/signals-ai*.ts`, `lib/shared/signals-brief.ts`, `lib/shared/fast-scan-chart.ts`, `lib/shared/signal-filter-parse.ts`.
- Routes: `app/api/pipeline/fast-scans`, `app/api/pipeline/signals-ai` (dry run; live needs `signals_ai`).
- Page: `components/FastScans.tsx`, `components/FastScanChart.tsx`, `app/dashboard/signals/SignalsClient.tsx`, loader `lib/signals-page-extras.ts`.

## Contradictions / tensions

- The fast-scan spec in homebase #266 describes an on-demand button. This build runs nightly and stores results. #266 needs an owner call to update or close.
- The nightly card-pack draws on the same OpenRouter quota as `precompute-ai`, which runs on its own GitHub schedule. Running both doubles the spend, so one schedule must be retired before the AI stage goes live.
- G2 changes confidence values on the next nightly run, so it is committed but not rolled out.

## Not yet done (gated)

A20 (remove the primary-card gate on Ask Anything; needs a plan check and rate limit on the chat route first), F23 (writes to `engine_detector_hits`), any live Modal run or schedule, any production write.

## See also

- [[entity-signal-data-plane]] — the canonical signals doc this page reads from
- [[concept-three-state-signal]] — absent vs measured-negative vs measured-positive, which the scan states follow
- [[concept-data-freshness-badge]] — the stale mark on a stored scan date
- [[concept-cache-then-degrade]] — a failed read falls back to the previous state, not an error
- [[concept-mobile-web-parity]] — this PR changes no shared module, so the parity headline is unchanged

<!-- model-stamp: Claude Haiku 5.5 (claude-haiku-5-5) | session 01Sh4FFY | 2026-12-30 | author -->
