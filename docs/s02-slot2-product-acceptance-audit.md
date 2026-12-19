# S02 — Slot 2 product acceptance audit (market brief, portfolio health, industry intelligence, feedback)

- **Date:** 2026-10-21 (America/New_York)
- **Queue item:** S02 in `~/code/nuwrrrld-portal/docs/nwf-consolidated-todo-2026-10-20.md` (Claude Code)
- **Source board:** `~/code/nuwrrrld-portal/docs/changelog/nwf-codex-session-and-task-board-2026-10-19.html` §02, §04, §05, §06, §07
- **Audit worktree:** `adamaslan/nwf-s02-audit` at `e2b7ba9` (= `origin/main`)
- **Scope rules followed:** read-only inspection and offline tests in scratch copies. No deploy, no secret read or print, no Discord send, no production DB or HTTP call, no mobile release or Schwab change, no commit, push, or PR. The foreign worktrees were not modified.

**Bottom line:** S02 is **not done**. All four features exist only as **uncommitted edits in Codex worktrees**. There is no commit, PR, deploy, or production config for any of them. Offline edge-case behavior is mostly correct. The remaining gates are integration, credentialed live checks, and owner approvals.

Status legend: **VERIFIED** means checked in this session, with how. **UNVERIFIED** means it needs a run this audit wasn't allowed to do. **BLOCKED (human)** means it needs an owner decision, a secret, or a production approval.

---

## 1. Inventory: worktrees and PRs

| Feature | Worktree · branch | Base vs `origin/main` | Diff | Applies to `main`? | PR |
|---|---|---|---|---|---|
| Market brief | `/private/tmp/nuwrrrld-slot2-s2-market-brief` · `codex/slot2-s2-market-brief` | `ebfd355`, 2 behind | M `app/api/brief/route.ts`, `app/dashboard/page.tsx`; new `lib/market-overview-alpaca.ts` (+ `.test.ts`) | **No.** Conflicts with #299, which removed the hard-coded MCP fallback in both files. A small rebase. | none |
| Market brief (duplicate) | `~/code/nuwrrrld-portal-market-brief` · `feat/slot2-market-brief` | `30792e8`, 3 behind | Same brief and dashboard edits, **plus a net deletion of ~200 lines in the three portfolio routes** (removes upstream validation, provenance and the `MAX_UPSTREAM_TICKERS` guard) | not checked | none |
| Portfolio health | `/private/tmp/nuwrrrld-portal-portfolio-slot2` · `codex/slot2-portfolio-health` | 2 "ahead" commits are the pre-squash #296 commits (`cab566e`, `ffcc076`), so nothing unique is committed | M health, health-ai and suggestions routes, `lib/portfolio-health-local.ts`, `docs/portfolio-health-todo.md` | **Yes**, clean | none |
| Industry intelligence | `~/.codex/worktrees/industry-intel-worker/nuwrrrld-portal` · `codex/industry-intel-slot2` | Same pre-squash #296 base | M `deploy/hydration-job/{main.ts,README.md}`, two pages, CSS, `TODO.md`; new `lib/industry-intel.ts`, `lib/shared/industry-universe.{json,ts}`, handoff doc | **No.** Conflicts with squash-merged #296 (`main.ts` moved about 99 lines), the README, and `portfolio-intelligence/page.tsx` | none |
| Industry (old) | `~/.codex/worktrees/industry-intelligence/nuwrrrld-portal` · `codex/industry-intelligence` | 3 behind, clean | — (no diff) | — | none |
| Feedback (web) | `/private/tmp/nuwrrrld-portal-feedback` · `codex/slot2-mobile-feedback` | `ebfd355`, 2 behind | M `app/api/feedback/route.ts`, `app/dashboard/beta/page.tsx` | **Yes**, clean | none |
| Broker status (§07) | — | — | mobile Schwab work, outside web scope | — | — |

PRs: `gh pr list --state all` shows **no open or merged PR** for any S02 branch. Related merged PRs are #299 (health card freshness and MCP fallback drop) and #296 (slot 2 worker). Neither delivers S02.

No live-session claim file and no open file handles were found in the four feature worktrees. None of them has `node_modules`.

**Recommendation:** treat `~/code/nuwrrrld-portal-market-brief` as superseded and do **not** integrate its portfolio-route deletions. The `/private/tmp/...s2-market-brief` tree is the clean candidate. This is an owner/Codex decision; nothing was deleted.

---

## 2. Current implementation, by feature

### 2.1 Market brief (§02)
- `fetchAlpacaMarketOverview()` makes one batched `/v2/stocks/snapshots` call for SPY, QQQ, DIA and IWM. It has an 8 s timeout and a 15 min `revalidate`, reads `ALPACA_API_KEY/SECRET`, and records source and feed. The dashboard and `/api/brief` both read it, and the gcp3 MCP path is removed from both.
- Stale data: if the newest `dailyBar.t` is more than 5 days old, the result is marked `stale`. Stale market data is left out of the prompt, the index chips and the tone. If market data is stale and there are no verdicts, the endpoint returns `503 market_data_unavailable`.
- Partial data: an index is dropped if either its `dailyBar` or `prevDailyBar` close is missing. If **any** index survives, the result is returned. **There is no `partial` flag**, and with fewer than 3 indices the tone is always `mixed`.
- **Feed is `ALPACA_FEED` = `sip`**, the shared hydration constant. `~/.claude/rules/market-data-fallback.md` says snapshots should use `feed=iex`. On the Basic plan, recent SIP data is restricted to more than 15 minutes old. A snapshot `dailyBar` taken during market hours may be refused, which would make the reader return `null` (no index chips, brief from verdicts only, or a 503).

### 2.2 Portfolio health (§04)
- Opt-in hydration reader. When `PORTFOLIO_HEALTH_DATABASE_URL` is set, it requires `PORTFOLIO_HEALTH_NEON_BRANCH_NAME=nwf-hydration` and a `PORTFOLIO_HEALTH_NEON_ENDPOINT_ID` that matches the URL and differs from `DATABASE_URL`. Once enabled, health, suggestions and health-ai skip gcp3 and skip the main-backed precomputed narrative. A failure returns 503 and never mixes in slot 1 or main data.
- `localPortfolioSuggestions` now returns `null` on a read failure and `[]` or local suggestions otherwise. `health-ai` returns `503 watchlist_unavailable` instead of narrating an empty list.
- Freshness and coverage come from the existing `portfolio-health-policy` (per-card `barDate` and the freshness factor).
- When the variables are unset, behavior is the same as `main`. No tests were added for the new guard.

### 2.3 Industry intelligence (§05)
- Worker: for the 54 mapped industry ETFs, it writes the last 22 settled SIP bars to `daily_bars` on the hydration target, only when the run status is not `fail`. A full run fails if industry coverage is below `MIN_COVERAGE_RATIO`. The handoff says 90%, but **the constant is 0.95**. `--limit` runs skip the industry check.
- Reader `lib/industry-intel.ts`: guarded by branch name and endpoint ID, cached for 1 h with `unstable_cache`. It computes daily change plus 1w/1m returns, and adds ETF card score/action only when the card date matches and quality is high enough. It returns `null` when there are no bars or coverage is under the threshold. The landing page shows "Last close · date". If a configured read fails, the page shows no industry data rather than falling back to gcp3.
- The `data_status.stale` list is computed but **not surfaced in either UI**. The dashboard portfolio page shows **no as-of date**.

### 2.4 Feedback (§06)
- Validation added: length 3–1500, category allowlist `bug|feature|data|other` (matches mobile `lib/feedback.ts`), `source` capped at 80 characters, `platform` limited to web/mobile, `ts` length bounded.
- Delivery outcome is reported **only for mobile JSON callers**: 503 when the webhook is unconfigured, 502 when Discord fails. Web form and JSON callers still get success.

---

## 3. Local evidence (all VERIFIED offline)

Method: each worktree's `HEAD` was exported with `git archive` and its uncommitted diff applied, into a fresh scratch directory: `…/scratchpad/s02-run-20261021132035-22007/{mb,ph,ii,fb}`. `node_modules` is a symlink to the main checkout's (read-only use), and the Vite cache is redirected into each copy. All network and DB calls are mocked. Scratch-only tests are `__tests__/s02-*.test.ts` inside each copy.

| Check | Result |
|---|---|
| mb: committed `lib/market-overview-alpaca.test.ts` + `__tests__/brief.test.ts` | **10/10 pass** |
| mb: scratch edges (stale more than 5 days → `stale:true`; 1 of 4 indices → returned, tone `mixed`, no partial flag; timeout → `null`; request uses `feed=sip`; stale data left out of the prompt, with a positive control) | **5/5 pass**. They confirm the behavior described in §2.1. |
| ph: scratch guard edges (unset → main path; wrong branch, or endpoint equal to `DATABASE_URL` → rejected before any query, health and suggestions `null`; empty cards → health `null` and suggestions is the "Add more names" breadth tip, not a failure; partial + stale cards → scored with a freshness penalty and 1-of-3 coverage; DB error → `null`) + existing `portfolio-health-policy.test.ts` | **22/22 pass** |
| ii: scratch reader edges (54 industries / 54 ETFs; empty → `null`; 80% coverage → `null`; **a full set of bars whose latest session is 3 weeks old is still served**; wrong endpoint → throws before any query; DB error → throws, caught by the pages) | **6/6 pass**. Confirms there is no absolute staleness gate. |
| fb: scratch delivery edges (mobile with no webhook → 503; mobile with Discord 500 → 502; **web JSON with Discord timeout → 200**; **web form with Discord 429 → redirect to `success=true`**; bad category or more than 1500 characters → 400; **`@everyone` is passed to Discord with no `allowed_mentions`**) | **6/6 pass**. Confirms silent web loss and mention passthrough. The webhook was a `.invalid` URL with `fetch` stubbed, so **nothing was sent**. |
| `tsc --noEmit` on all four copies | 20 errors each, **identical sets** (`__tests__/{alpaca-budget-wait,alpaca-live-prices,engine-bars,paper-policy,seed-paper-portfolios}.test.ts`, `lib/firestore-admin.ts`). They are pre-existing, match P04's count, and **none is in an S02 file**. |
| `git apply --check` against `origin/main` | ph and fb are clean; mb and ii conflict (see §1) |
| Shared-drift gate | `lib/shared/industry-universe.*` is not in `check-shared-drift.mjs`'s gated set, so it doesn't break the gate. |

### Findings from local review (not fixed: S02 is audit-only)
1. **CI gap (mb):** `lib/market-overview-alpaca.test.ts` falls outside every vitest project's `include` (`__tests__/**`), so **CI would never run it**. Move it under `__tests__/`.
2. **Feed choice (mb):** snapshots with `feed=sip` are likely refused intraday on the Basic plan, and the rule says to use `iex` for snapshots and the SIP daily bar for closes. This is the highest live risk. See U1.
3. **No partial signal (mb):** a 1-of-4 index response looks like a full brief. Add a coverage field or a minimum-index rule.
4. **No absolute staleness (ii):** a halted hydration keeps serving an old "last close". The dashboard portfolio page shows no date at all. Gate on session age (for example, at most 1 trading session behind) and show `data_status.stale`.
5. **Silent web feedback loss (fb):** web form and JSON report success when Discord is down or unconfigured, and the unconfigured web path only does `console.log` of the payload (user ID and message). Return an error or persist the message before acknowledging.
6. **Discord mention injection (fb):** user text goes into `content` verbatim, and `/api/feedback` is public (not in `proxy.ts`'s protected list). Set `allowed_mentions: { parse: [] }` and escape markdown. Adding a rate limit is a **sensitive surface** (judgment tier plus owner), so it's flagged here, not designed.
7. **Doc/code mismatch (ii):** the handoff says 90% industry coverage; the code uses `MIN_COVERAGE_RATIO` = 0.95.
8. **No tests for the new guards (ph, ii, fb):** the scratch tests here could be promoted when the branches are integrated.
9. **`daily_bars` PK is `(ticker, feed, bar_date)` without `adjustment`:** the worker's upsert would overwrite another writer's row for the same ticker, feed and date with `adjustment=split`. Low risk on an isolated hydration branch; worth a check in DB review.

---

## 4. Remaining checks

### 4.1 Local, still to do (no secrets needed)
| # | Check | Owner |
|---|---|---|
| L1 | Rebase mb and ii onto `main` (#299 and #296 squash), resolve, then rerun the tests above | Codex / workhorse |
| L2 | Move the mb test under `__tests__/`; promote the scratch edge tests for ph, ii and fb | workhorse |
| L3 | Fix findings 3–6 (6's rate-limit part needs the judgment tier) | Codex + judgment |
| L4 | Worker industry-coverage test: a full run with fewer than 95% of ETFs complete fails, `--limit` skips it, no bars are written on `fail` | workhorse |
| L5 | Route-level tests: with the ph and ii readers enabled, a 503 is returned and no request goes to gcp3 or main (spy on `fetch` and `lib/db`) | workhorse |

### 4.2 Deployed or credentialed checks (UNVERIFIED: not allowed in this audit)
| # | Check | Needs |
|---|---|---|
| U1 | A credentialed Alpaca probe of `/v2/stocks/snapshots?feed=sip` vs `iex` for SPY, QQQ, DIA, IWM, **during market hours and after close**. Record the HTTP status and `dailyBar.t`. | Alpaca key (local `.env.local`, never printed) |
| U2 | Market brief on a preview deploy: open, intraday, after close, weekend, and a market holiday. Dashboard chips, `/api/brief` grounding, and the 503 when there are no verdicts. | preview deploy + `ALPACA_*` in Vercel |
| U3 | Bounded hydration run that writes industry `daily_bars` to the `nwf-hydration` branch only. Check the row count is 54×22 and the coverage summary. | T03 runtime gates, branch-scoped role |
| U4 | Read the hydration branch read-only: `daily_bars` schema and PK exist; all 54 industry ETFs are active in `ticker_universe` as `etf` (otherwise full runs will fail industry coverage) | read-only branch connection |
| U5 | Portfolio and industry readers on a preview with the hydration variables set: empty, partial and stale watchlists render correctly, with no mixing of main or slot 1 data | read-only role + preview |
| U6 | Feedback: one **owner-approved** test message from the web form and from a mobile build against the deployed portal. Confirm it arrives in Discord with mentions inert, plus the 502/503 paths. | owner approval to send; deploy |
| U7 | Mobile wiring: `gcp3-mobile/lib/feedback.ts` defaults to the **gcp3 backend** `/api/feedback`, not the portal, unless `EXPO_PUBLIC_FEEDBACK_WEBHOOK_URL` is set. Confirm which endpoint shipped builds actually call. | EAS env inspection (mobile owner) |

### 4.3 Human gates (BLOCKED)
- **H1:** Provision `PORTFOLIO_HEALTH_*` and `INDUSTRY_INTEL_*` (read-only URL, branch name, endpoint ID) in Vercel. This needs a branch-scoped read-only role and the owner's secret setup (R02/T03).
- **H2:** The §10 promotion decision (S04). Both readers are designed as "slot 2 authoritative" and must not be enabled in production before it.
- **H3:** Confirm `DISCORD_FEEDBACK_WEBHOOK_URL` is set in production and approve a live test send.
- **H4:** A feedback rate limit or abuse control on a public route. This is a sensitive surface (judgment tier plus confirmation).
- **H5:** Choose which market-brief worktree is canonical. Retire `feat/slot2-market-brief` (owner's call; nothing deleted).
- **Out of scope, tracked with the owning app:** the mobile feedback release and Schwab broker status (§07). Not touched.

---

## 5. Tests that could not run safely
- **Any live Alpaca, Neon, Discord or Vercel call** (U1–U7): these need secrets, production data, or would send a message. Not run.
- **Tests inside the original worktrees:** they have no `node_modules`, and running there could disturb Codex-owned trees. Replaced with the scratch copies (§3).
- **Full `vitest run` across each copy:** skipped. Only the targeted files ran, to stay bounded. `db-parity` and `live` projects were not run; they need a Neon branch or model calls.
- **Next.js build or `next dev` rendering of the pages:** not run, since it would need runtime environment variables. Page logic was reviewed, not rendered.
- **Worker `deploy/hydration-job/main.ts` end-to-end (dry run included):** reads the production `ticker_universe`. Not run.
