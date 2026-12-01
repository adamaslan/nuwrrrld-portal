# NUAI-SIGNALS-01 Phase 0 findings (offline part)

Written by Claude Haiku 5.5 (claude-haiku-5-5), 2026-11-30

Plan: `docs/NUAI-SIGNALS-01-full-universe-plan.md` (homebase PR #160), §8 and §12.
Scope of this note: what Phase 0 could measure without a database write, a provider call, or spend. The DB-backed numbers are listed as pending, with the command that produces each one.

## 1. Measured offline

| Item | Result | How it was measured |
|---|---|---|
| signals-app `seed/universe_symbols.csv` row count | **Not measured.** The signals-app repo is not checked out under `~/code`, so the file is absent. | `find ~/code -maxdepth 3 -name universe_symbols.csv` returned nothing. |
| NWF publication gate before LLM synthesis | **Not present as a module.** | `grep -rliE "publication.?gate\|publish_?gate" lib app scripts deploy` matched only `lib/judge-sim-fidelity.ts`, which is unrelated. |
| Universe seed script symbology | Covered by an existing test. | `__tests__/seed-signals-universe-symbology.test.ts` is present. |

## 2. Pending: needs the database (read-only, no approval needed for SELECTs)

Run once from the NWF worktree. The script contains only SELECT statements. It reads `DATABASE_URL` from the main checkout's env file, and it prints counts and dates only.

**Step 1 — preflight.**

```bash
cd ~/orca/workspaces/nuwrrrld-portal/nuai01-phase1
test -f ~/code/nuwrrrld-portal/.env.local && grep -cE '^DATABASE_URL=.+' ~/code/nuwrrrld-portal/.env.local
```

Expect: `1`. Anything else means the env file is missing the URL, so stop here.

**Step 2 — run the measurement.**

```bash
cd ~/orca/workspaces/nuwrrrld-portal/nuai01-phase1
node --env-file="$HOME/code/nuwrrrld-portal/.env.local" scripts/nuai-phase0-measure.mjs
```

Expect: a JSON object with `universe.activeTotal`, `cards.tickersWithCards`, `latestSession.coverageRatio`, and `storage`. Record the output in §3 below.

**Step 3 — fallback if the script errors.** Run the same counts in the Neon SQL editor, read-only:

```sql
SELECT COUNT(*) FILTER (WHERE active) AS active_total FROM ticker_universe;
SELECT COUNT(DISTINCT ticker) AS tickers_with_cards, MAX(bar_date) AS latest_bar_date FROM ticker_cards;
```

## 3. Measured results

Measured 2026-12-01 with `scripts/nuai-phase0-measure.mjs` (read-only SELECTs). The 2026-11-30 attempt failed with HTTP 402; the quota is restored.

- Universe: 1,033 active (800 stock, 233 ETF).
- Cards: 1,008 tickers with cards, 2,016 rows, 0 partial rows, 0 rows with missing fields, 20 rows below quality. Bar dates 2026-10-14 to 2026-11-25.
- Latest session 2026-11-25: 996 of 1,033 covered (coverage 0.964).
- Storage: `ticker_cards` 5,488 kB; `ticker_universe` 256 kB.

The steps and raw command are in the to-do, §2 Step 1.

## 4. Robustness checklist: NWF against signals-app (plan §7)

Each gap has an owner field. Owners are not assigned yet, so each one is a decision for the plan owner.

| # | Item | NWF today | Gap | Owner |
|---|---|---|---|---|
| R1 | Publication gate before LLM | No module found (§1) | Open | unassigned |
| R2 | Run lineage and revision markers | `ticker_cards.source_run_id` shown on the universe page (`runLineage`, `app/scans/universe/page.tsx`) | Done for the universe page (this branch); revision markers still open | Claude (this branch) |
| R3 | Partial-run detection | No aggregate records attempted vs. completed symbols | Blocked on schema (migration needs owner confirmation) | unassigned |
| R4 | Empty, stale, and partial states | Universe graphs page shows all three (`components/universe/UniverseCharts.tsx`, `lib/shared/universe-graph-policy.ts`) | Done for the universe page only | Claude (this branch) |
| R5 | E2E against the production build output | Spec written (`e2e/frontend/universe-graphs.spec.ts`), listed by Playwright, not run (needs dev server, DATABASE_URL, auth storage state) | Written, unverified | Claude (this branch) |
| R6 | Symbology normalization at the boundary | Covered by an existing test (§1) | Done | n/a |

## 5. What this branch changes

- `lib/shared/universe-graph-policy.ts`: pure shaping and freshness logic. No I/O.
- `__tests__/universe-graph-policy.test.ts`: 13 unit tests.
- `components/universe/UniverseCharts.tsx` and its test: inline-SVG charts, each with its data date and source.
- `app/scans/universe/page.tsx`: read-only page, `force-dynamic`, `noindex`. It reads the existing `ticker_cards` table. It does not read a daily aggregate, because none exists yet.
- `scripts/nuai-phase0-measure.mjs`: read-only counts (§2).
- `lib/shared/universe-graph-policy.ts` `runLineage`, with 4 unit tests (R2).
- `app/scans/universe/page.tsx`: shows the source run id, or the count of runs, plus unattributed cards.
- `e2e/frontend/universe-graphs.spec.ts`: R5 spec, not yet run.
- Phase 2 (filter and sort) already exists on `app/dashboard/signals/SignalsClient.tsx`, backed by `lib/shared/signalFilters.ts`. The public `/signals` page is a static preview and has no filters, by design.

## 6. Not done, and why

- Phase 2 on the dashboard signals list is already present (see §5); no new filter UI was built here.
- The Phase 3 daily aggregate table is not built. Adding it changes the schema, which needs owner confirmation.
- No provider calls, database writes, deployments, or merges were made.

<!-- model-stamp: Claude Haiku 5.5 (claude-haiku-5-5) | session unknown | 2026-11-30 | author -->
<!-- model-stamp: Claude Haiku 5.5 (claude-haiku-5-5) | session 197610fd | 2026-11-30 | editor -->
