# Paper Agents + Prior-Close Trading — Summary (2026-10-03)

**Written for:** the developer picking this feature up next.
**Worktree:** `nuwrrrld-portal-paper-agents` · **Branch:** `feat/paper-agents-prior-close` (off `origin/main`) · **Commit:** `b438b7c` (local only, not pushed)

## What changed

| File | Change |
|---|---|
| `lib/paper-prior-close-db.ts` | New. `getPriorCloses(tickers, tradeDate)` returns the last split-adjusted daily close per ticker with `bar_date < tradeDate` from `daily_bars` (prefers `sip`). Rethrows on query failure. |
| `lib/paper-engine.ts` | Planning, fills, and marks now use prior closes. Replaced `getLivePricesWithAge` and the 30-minute `MAX_PRICE_AGE_MINUTES` gate. Tickers with no prior close are reported in `stale_prices` and skipped. |
| `app/dashboard/paper-agents/page.tsx` | New route. One card per trading agent (t1, t2, risk, macro, quant, chair): cash, buy/sell thresholds, policy version, holdings, last five orders. Gated on `pro_signals`, same as the council page. |
| `app/dashboard/page.tsx` | Added "Paper Agents" link to the dashboard topnav. |
| `.claude/settings.local.json` | New, gitignored. Local permission allowlist (see below). |

Verification so far: `tsc` clean for non-test files; 56 paper engine/policy tests pass. The read-only check showed `daily_bars` has split-adjusted iex closes through 2026-10-02 for 1,007 tickers.

## Permissions changed

Added to `.claude/settings.local.json` (local only, gitignored). The shared `.claude/settings.json` is unchanged.

| Allowed | Why |
|---|---|
| `git status`, `git diff`, `git log`, `git show`, `git branch`, `git worktree list` | Read state |
| `git fetch *` | Refresh `origin/main` |
| `git add` on the four feature paths only | Stage by explicit path |
| `git commit *` | Commit feature work |
| `npm ci *`, `npm run *` | Install and run scripts |
| `npx tsc *`, `npx vitest *`, `node *` | Typecheck and tests |
| `gh pr list/view/checks`, `gh workflow view` | Read-only GitHub state |
| `ls`, `grep`, `cat` | Read files |

**Deliberately not allowed** (these will still prompt): `git push`, `gh pr create`, `gh pr merge`, `gh workflow run`, any `git reset`/`clean`/`stash`, and any database write.

Not yet decided: whether to add the same allowlist to the other project worktrees.

## TODO

Each step is copy-paste ready. Run from the worktree unless noted.

**1. Confirm the feature state (expect: branch, one commit, clean tree).**

```bash
cd /Users/adamaslan/code/nuwrrrld-portal-paper-agents
git branch --show-current
git log --oneline -1
git status --short
```

Expect: `feat/paper-agents-prior-close`, `b438b7c …`, and no output from `status`. (`docs/paper-agents-summary-2026-10-03.md` is the one expected untracked file if you have not committed it.)

**2. Re-run the local checks.**

```bash
cd /Users/adamaslan/code/nuwrrrld-portal-paper-agents
npx tsc --noEmit -p . 2>&1 | grep -v "^__tests__\|^  " ; echo "tsc non-test errors above (empty = clean)"
npx vitest run __tests__/paper-engine-core.test.ts __tests__/paper-policy.test.ts 2>&1 | grep -E "Tests|Test Files"
```

Expect: no non-test tsc lines, and `Tests 56 passed`.

**3. Rebase order with PR #213 (blocking before PR).** PR #213 (`feat/paper-core-books`) also edits `lib/paper-engine.ts`. Merge #213 first, then rebase this branch.

```bash
gh pr view 213 --json state,mergeable,title
```

Expect: `OPEN` or `MERGED`. If merged, continue with step 4. If open, wait; do not merge this branch first.

**4. Rebase onto current main (after #213 lands).**

```bash
cd /Users/adamaslan/code/nuwrrrld-portal-paper-agents
git fetch origin main
git rebase origin/main
```

Expect: a clean rebase. If `lib/paper-engine.ts` conflicts, keep #213's structure and re-apply the prior-close block (the `getPriorCloses` call and `prices`/`tradeablePrices`/`stalePrices` lines) on top.

**5. Add a database test for the prior-close query (not written yet).** `getPriorCloses` has no test; the engine's price path is only type-checked. Add a DB-backed test modeled on `__tests__/engine-db.pg.test.ts`, covering: latest bar strictly before the trade date, `sip` preferred over `iex`, a ticker with no earlier bar absent from the map.

**6. Verify the nav link and page in a browser (not done).** Signed in with a `pro_signals` account:

```bash
cd /Users/adamaslan/code/nuwrrrld-portal-paper-agents
npm run dev
```

Then open `http://localhost:3000/dashboard` and check the topnav shows **Paper Agents**, and `http://localhost:3000/dashboard/paper-agents` renders six cards. Expect: a card for each trading agent; empty states ("No open positions", "No orders yet") if the DB has none.

**7. Pre-push checks.** Confirm the commit contains only feature files and no secrets:

```bash
cd /Users/adamaslan/code/nuwrrrld-portal-paper-agents
git show --stat HEAD
```

Expect: the four feature files plus `app/dashboard/page.tsx`, and no `.env*` or `settings.local.json`.

**8. 🖱 Decision: update the database (production write — needs your confirmation).** The engine change takes effect on the next scheduled slot. To run one now (writes `paper_runs`, `paper_orders`, `paper_positions`, `paper_nav`):

```bash
gh workflow run paper-portfolios.yml -f slot=preopen -f skip_market_check=true
```

Verify after the run completes:

```bash
gh run list --workflow=paper-portfolios.yml --limit 1
```

Expect: `success`. Then confirm `paper_runs` for `trade_date = 2026-10-02` or later shows `status = 'ok'`, and that `run_detail` has no unexpected `stale_prices` entries. Do not run this until you have confirmed the write.

**9. Push and open the PR (not done — needs your confirmation).** Once steps 1–7 pass and #213 has merged:

```bash
cd /Users/adamaslan/code/nuwrrrld-portal-paper-agents
git push -u origin feat/paper-agents-prior-close
gh pr create --base main --title "feat(paper): trade on prior close; add paper agents page" --body-file docs/paper-agents-summary-2026-10-03.md
```

Then ingest into the wiki per the repo's `docs/wiki-portal/` schema (`SCHEMA.md`, "On Ingest"), and add a log line `## [2026-10-03] ingest | PR #<n> … | pages touched: N`.

## Additional items the feature needs

- **`live_prices` push step is now unused for trading.** `scripts/push-alpaca-live-prices.mjs` still runs before each slot. The engine no longer reads `live_prices` for fills. Decide whether to keep it (for the live price UI) or remove it from `paper-portfolios.yml`.
- **Settle slot now marks at prior close.** Settle previously used the intraday print. Confirm that's acceptable for the NAV series.
- **`stale_prices` now means "no prior close", not "old price".** Any dashboard or metric that read the old meaning needs updating. Grep for `stale_prices` before the PR.
- **Pre-existing test type errors on `main`.** `__tests__/paper-policy.test.ts`, `__tests__/seed-paper-portfolios.test.ts`, and `__tests__/alpaca-live-prices.test.ts` fail `tsc` on `main` before this branch. Not caused by this change; fix in a separate PR.
- **Local `.env.local` was copied and removed.** I copied the portal's `.env.local` into this worktree for one read-only query and deleted it afterward. Nothing secret was printed or committed.
- **Main portal checkout is untouched.** `nuwrrrld-portal` has uncommitted files from other work; I did not modify or stage them.
- **Not logged to `fixy-log.md`.** This was feature work, not a `/fixy` bug-fix run, so there is no delegation ledger to record.

## Open questions

1. Push and open the PR now, or wait for #213 to merge first? (Recommended: wait, per step 3.)
2. Run a paper slot against production now (step 8), or leave it to the next scheduled slot?
3. Keep or remove the `live_prices` push step?
4. Copy the permission allowlist to the other project worktrees?
