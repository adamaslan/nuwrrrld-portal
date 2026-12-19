# NUAI-SIGNALS-01 — remaining to-do (nuwrrrld-portal)

Written by Claude Haiku 5.5 (claude-haiku-5-5), 2026-11-30

**Progress: 83% (7.5 of 9 weighted items).** Basis in §1. The 75% target is reached. What is left is owner-blocked: the Phase 3 aggregate migration, the Modal redeploy that makes Modal runs report complete, and an R1 caller that synthesizes from universe rows.

Branch: `feat/nuai-signals-01-phase0-1` (worktree `nuai01-phase1`). Plan: `docs/NUAI-SIGNALS-01-full-universe-plan.md` (homebase PR #160). That file is not in this worktree, so this doc does not restate its phases.

---

## 1. Progress basis

Nine items, equal weight. Each one is scored from the state in `docs/nuai-signals-01-phase0-findings.md` §4 and §6.

| Item | Score | Why |
|---|---|---|
| R1 publication gate before LLM | 0.5 | `lib/shared/publication-gate.ts` and 8 unit tests. No caller feeds universe rows to LLM synthesis yet, so the gate is not enforced anywhere. |
| R2 run lineage on the universe page | 1 | Done here: `runLineage`, 4 unit tests. Revision markers are not covered. |
| R3 partial-run detection | 1 | No migration (`pipeline_run_log` already records status and coverage). Built 2026-12-01: pure `classifyRunCompleteness` in `lib/shared/universe-freshness.ts` (7 unit tests in `__tests__/universe-run-completeness.test.ts`); read-only `runCompleteness` in `lib/universe-runs-db.ts`; `app/scans/universe/page.tsx` uses it in place of `RUN_PARTIAL = false`. Fails closed: a run with no final `complete` row is partial, a failed read is partial, and cards with no run id are partial. The Modal final `complete:true` post is added to `deploy/universe-hydration/modal_app.py` but **not deployed** (owner blocker). Until the redeploy, Modal runs show as partial. `hydrate-local` runs already send the final post. |
| R4 empty, stale, partial states | 1 | Done for `/scans/universe`. |
| R5 E2E spec for `/scans/universe` | 1 | Ran 2026-12-01: 2 passed on the `frontend` project (Clerk sign-in via `auth-setup`). |
| R6 symbology | 1 | Existing test covers it. |
| Phase 0 DB measurement | 1 | Ran 2026-12-01 (read-only SELECTs). Quota restored. Numbers in findings §3. |
| Phase 2 filter and sort | 1 | Exists on `app/dashboard/signals`. Counted once; see §3. |
| Phase 3 daily aggregate table | 0 | Schema change, needs owner confirmation. |

Total: 7.5 / 9 = **83%**. This clears the 75% stop condition. Verified 2026-12-01: `vitest run --project unit` 220 files passed (2,524 tests). `tsc --noEmit` shows 53 error lines, all in `__tests__/nulogdash-*`, `backup-incremental` and `se1-volume-scans`, none in files this work touched. Modal file parses (`ast`). Not verified: a live Modal run, since the redeploy is owner-blocked.

---

## 2. Open items, in order

### Step 1 — unblock the Phase 0 database measurement

🖱 **Dashboard:** https://console.neon.tech — open the project, check the plan and usage. The 402 means the account or project is over quota. Upgrading or freeing space is an owner decision.

Preflight (prints a count only, never the URL):

```bash
cd ~/orca/workspaces/nuwrrrld-portal/nuai01-phase1
test -f ~/code/nuwrrrld-portal/.env.local && grep -cE '^DATABASE_URL=.+' ~/code/nuwrrrld-portal/.env.local
```

Expect: `1`.

Measurement (read-only SELECTs only):

```bash
cd ~/orca/workspaces/nuwrrrld-portal/nuai01-phase1
node --env-file="$HOME/code/nuwrrrld-portal/.env.local" scripts/nuai-phase0-measure.mjs
```

Expect: a JSON object with `universe.activeTotal`, `cards.tickersWithCards`, `latestSession.coverageRatio`, `storage`. It fails today with `NeonDbError: ... (HTTP status 402)`. Paste the numbers into `docs/nuai-signals-01-phase0-findings.md` §3.

Fallback, if the script still errors: run these in the Neon SQL editor, read-only:

```sql
SELECT COUNT(*) FILTER (WHERE active) AS active_total FROM ticker_universe;
SELECT COUNT(DISTINCT ticker) AS tickers_with_cards, MAX(bar_date) AS latest_bar_date FROM ticker_cards;
```

Expect: two rows of counts and a date.

### Step 2 — verify this branch's offline work

```bash
cd ~/orca/workspaces/nuwrrrld-portal/nuai01-phase1
npx vitest run --project unit __tests__/universe-graph-policy.test.ts
npx vitest run --project components components/universe
```

Expect: `Tests  17 passed (17)` for the first, `Tests  3 passed (3)` for the second.

### Step 3 — list the R5 Playwright spec (does not run it)

```bash
cd ~/orca/workspaces/nuwrrrld-portal/nuai01-phase1
npx playwright test e2e/frontend/universe-graphs.spec.ts --list 2>&1 | grep "universe-graphs"
```

Expect: two lines, both starting `[frontend] › frontend/universe-graphs.spec.ts`. The `--list` output also shows other projects' tests; ignore those.

### Step 4 — run the R5 spec (needs a dev server, DATABASE_URL, and Clerk auth)

Blocked until Step 1 is done and the `auth-setup` project can sign in.

```bash
cd ~/orca/workspaces/nuwrrrld-portal/nuai01-phase1
npx playwright test e2e/frontend/universe-graphs.spec.ts --project=frontend
```

Expect: 2 passed, or 1 passed and 1 skipped with "no stock cards in the database". If `auth-setup` fails, the Clerk test credentials are not set. Check with the `secrets-sync` skill, not by printing values.

### Step 5 — commit this branch's work (explicit paths, no push)

Pushing and opening a PR need owner approval. A PR also triggers the NWF wiki ingest.

```bash
cd ~/orca/workspaces/nuwrrrld-portal/nuai01-phase1
git add lib/shared/universe-graph-policy.ts __tests__/universe-graph-policy.test.ts app/scans/universe/page.tsx e2e/frontend/universe-graphs.spec.ts docs/nuai-signals-01-phase0-findings.md docs/nuai-signals-01-remaining-todo.md
git status --short
```

Expect: those 6 paths staged, and `?? .claude/fresh-session-brief.md` still untracked. Do not stage the brief.

```bash
cd ~/orca/workspaces/nuwrrrld-portal/nuai01-phase1
git commit -m "feat(universe): show source run lineage; add R5 spec and remaining to-do" -m "Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>"
git log --oneline -1
```

Expect: one new commit on top of `8cc1d00`.

### Step 6 — decisions only the owner can make

🖱 **Decision — R1 publication gate:** should NWF gate LLM synthesis on a publication check (as signals-app does)? No module exists. Recommended: yes, as a pure function in `lib/shared/`, tested the same way as `universe-graph-policy.ts`.

🖱 **Decision — R3 partial-run aggregate and Phase 3 daily aggregate:** both need a new table. Schema migrations need explicit owner confirmation under the global destructive-state rule. R3 does not need a table (see the R3 row). Draft for review, Phase 3 only: `docs/drafts/nuai-signals-01-aggregate-tables.sql` (`universe_daily_summary`). The plan had no column spec, so every column is a proposal, and the SQL has not been run against any database. Until the owner confirms, nothing is applied. Do not move it into `lib/db/schema.sql`: `prebuild` applies that file on every deploy.

🖱 **Decision — Phase 2 on the public `/signals` page:** the landing page is a static preview with no filters. The filtered list already exists for logged-in users. Recommended: leave the public page static.

**Measured — signals-app seed CSV (2026-12-01):** cloned `adamaslan/signals-app` (shallow) to `~/code/signals-app`. `seed/universe_symbols.csv` has **954 data rows**, 954 unique tickers: 776 Equity, 173 ETF, 4 Crypto, 1 Fund. Not one of the nine scored items, so progress stays 72%.

### Step 7 — pre-existing typecheck errors (not this branch's)

`tsc --noEmit` reports 14 errors in 5 test files this branch did not touch. Confirm they are unchanged:

```bash
cd ~/orca/workspaces/nuwrrrld-portal/nuai01-phase1
npx tsc --noEmit 2>&1 | grep -E "error TS" | sed -E 's/\(.*//' | sort | uniq -c
```

Expect: 14 errors across `backup-incremental`, `nulogdash-quality-boundary-regressions` (8), `nulogdash-report-coverage-regression`, `nulogdash-runner-fallback-regression` (2), and `se1-volume-scans`. None in `universe`. If the count moves, check which branch changed it.

---

## 3. Notes

- **Phase 2 is counted once.** The filter and sort are the shared `lib/shared/signalFilters.ts` used by `app/dashboard/signals/SignalsClient.tsx`. Whether that matches the plan's Phase 2 scope cannot be checked without the plan file.
- **`next build` was not run.** Its `prebuild` needs `DATABASE_URL`, and the DB is over quota.
- **Nothing was pushed, merged, or opened as a PR.**
- **Superseded by line 5 (72%).** The 56% below is the 2026-11-30 state, before R5 and the Phase 0 measure ran. **Re-check, 2026-11-30 (session 359f87d3):** Step 1 still fails with HTTP 402 (quota). Step 2 passes: 17/17 and 3/3. Step 3 lists 2 R5 tests under `[frontend]`. Step 4 is not run: the `frontend` project depends on `auth-setup`, which signs in to Clerk, an external call that needs owner approval. Progress stays at 56%. The 75% target needs about 1.75 more points. The remaining items (R1, R3, Phase 3 aggregate) each wait on an owner decision or a schema migration, so 75% is not reachable offline.

<!-- model-stamp: Claude Haiku 5.5 (claude-haiku-5-5) | session 197610fd | 2026-11-30 | author -->
<!-- model-stamp: Claude Haiku 5.5 (claude-haiku-5-5) | session 359f87d3 | 2026-11-30 | editor -->
<!-- model-stamp: Claude Haiku 5.5 (claude-haiku-5-5) | session 2026-12-01 | 2026-12-01 | editor -->
<!-- model-stamp: Claude Haiku 5.5 (claude-haiku-5-5) | session a4eb02af | 2026-12-01 | editor -->
