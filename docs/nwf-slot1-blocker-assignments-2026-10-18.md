# NWF slot 1 blockers: Claude / Codex assignment

**Date:** 2026-10-18
**Source:** `homebase/docs/nwf-remaining-blockers-by-feature-2026-10-18.md` (12 sections)
**Split:** 6 sections each, evenly. Codex implements its six; Claude implements its six.
Each PR is verified by the *other* family (see `~/.claude/rules/cross-model-verification.md`): Claude verifies Codex PRs, Codex verifies Claude PRs.
Record author and verifier in every PR body.

## Branches: one per agent per section

Claude and Codex never share a branch. Each section gets its own branch and worktree, named by author:

| § | Author | Branch |
|---|---|---|
| 1 | Codex | `codex/slot2-s1-signals` |
| 2 | Codex | `codex/slot2-s2-market-brief` |
| 3 | Claude | `feat/slot2-s3-health` |
| 4 | Codex | `codex/slot2-s4-portfolio` |
| 5 | Codex | `codex/slot2-s5-industry` |
| 6 | Codex | `codex/slot2-s6-feedback` |
| 7 | Claude | `feat/slot2-s7-broker-status` |
| 8 | Claude | `feat/slot2-s8-followed-paper` |
| 9 | Claude | `feat/slot2-s9-writers` |
| 10 | Claude | `feat/slot2-s10-promotion` |
| 11 | Claude | `feat/slot2-s11-retirement` |
| 12 | Codex | `codex/slot2-s12-backups` |

Each branch starts from `origin/main` in its own worktree. Nothing is pushed or opened as a PR without an explicit go-ahead.

| § | Blocker area | Author | Verifier | Work type |
|---|---|---|---|---|
| 1 | Signals, ticker cards, verdicts (PR #296, secrets, image, read path) | **Codex** | Claude (Opus; touches secrets/rate budget) | Implement |
| 2 | Market brief / overview (slot 2 producer, freshness, alerts) | **Codex** | Claude | Implement |
| 3 | Health, freshness watchdog, alerts | **Claude** | Codex | Design thresholds and alert policy, review Terraform |
| 4 | Portfolio health and suggestions (slot 2 path, edge cases) | **Codex** | Claude | Implement |
| 5 | Industry intelligence (deploy and data acceptance, partial-data states) | **Codex** | Claude | Implement and test |
| 6 | Feedback (mobile path to slot 2) | **Codex** | Claude | Trace and implement |
| 7 | Broker status (mobile local status path) | **Claude** | Codex | Implement; credentials-adjacent, owner gate |
| 8 | Followed tickers, paper portfolios, arena | **Claude** | Codex | Decide migration and write-isolation plan first, then port |
| 9 | Nightly engine and other writers | **Claude** | Codex | Inventory every writer, assign owner and target |
| 10 | Promotion, cutover, rollback | **Claude** | Codex | Decision doc done (`homebase/docs/nwf-promotion-path-options-2026-10-18.md`); owner must pick |
| 11 | Slot 1 retirement, `gcp3-backend` cutover | **Claude** | Codex | Reconcile caller counts and checklist; acceptance drill plan |
| 12 | Backups, cost, postponed infra | **Codex** | Claude | Retention and snapshot policy, cost measurement |

Count: Codex 6 (§1, 2, 4, 5, 6, 12), Claude 6 (§3, 7, 8, 9, 10, 11).

## Why this split

- Each family owns a balanced share of the code work and of the decision work. Claude keeps the decision-heavy sections (§3, §8–§11), and Codex takes the contract-driven implementation sections (§1, §2, §4–§6) plus §12.
- Because each family also verifies the other's PRs, Codex's usage limit only slows its own authoring and its review of Claude's PRs. Keep Codex PRs small enough for one review pass.

## Ordering (dependencies)

1. **§10 owner decision** gates every read cutover in §1, §4 and §11.
2. **§1** (PR #296 review, secrets, image) gates acceptance for §2, §4 and §5.
3. **§8 and §9** scoping gates the §11 drill.
4. **§11** goes last. No slot 1 scheduler is disabled without separate owner confirmation per scheduler.

## Gates neither agent may cross alone

- Populating production database URLs in Secret Manager (owner decision on `ttb-lang1` is open, §1).
- Applying Terraform, deploying, or disabling or deleting any slot 1 scheduler or resource.
- Anything touching auth, session, rate-limit, crypto, webhook or `migrations/` surfaces (`/fixy` confirmation gate).
- Writes to Neon `main`.

## Potential issues for slot 2 (`hydration`)

Drawn from the blockers doc, the promotion options doc and the caller inventory. These are risks, not confirmed failures. Nothing here has been run.

| # | Risk | Why it could bite | Owner | Related § |
|---|---|---|---|---|
| 1 | Readers still read Neon `main`; slot 2 writes `nwf-hydration` | Slot 2 can be healthy and nobody sees its data. Switching readers to the branch would lose user writes made to `main`. | Claude | 10 |
| 2 | Shared Alpaca rate budget (about 200 requests a minute, capped at 190) | The worker needs AWS CLI and credentials for `nwf_rate_budget`, and the slot Terraform doesn't provide them. Without them it either can't run or bypasses the shared budget and starves other pipelines. | Codex | 1 |
| 3 | Hydration DB secrets not populated | The two URL secrets are defined but have no versions, and the owner hasn't decided whether the production read-only URL may live in `ttb-lang1` Secret Manager. | Owner, then Codex | 1 |
| 4 | Writer isolation unproven | No evidence yet that the worker role can't write to `main`. | Claude (design), Codex (role setup) | 10 |
| 5 | Stale cards look healthy | A process that exits 0 doesn't prove fresh bars. Without a market-calendar-aware watchdog, holidays and early closes cause false stale or false healthy alerts. | Claude | 3 |
| 6 | Feed and market-data mismatch | `sip` for end-of-day bars versus `iex` for snapshots. The brief's prior-close source is still open. An IEX last trade must never stand in for a close. | Codex | 2 |
| 7 | Incomplete industry coverage | 54 ETFs must all be present. A partial set is reported on full runs, but dashboard behavior with missing or stale data is unverified. The reader has no gcp3 fallback once configured, so errors surface directly. | Codex | 5 |
| 8 | Writers with no slot 2 home | Followed tickers, paper portfolios, arena, `engine-nightly` and the landing-page backtest writer are not covered by the worker. Retiring slot 1 would silently stop them. | Claude | 8, 9 |
| 9 | Duplicate schedulers | Duplicate GitHub Actions starts alongside new slot 2 schedules could double-write. | Claude | 8 |
| 10 | Hard-coded slot 1 fallbacks | Removing an environment variable doesn't remove them, so traffic could keep hitting slot 1 after cutover. | Claude | 9, 11 |
| 11 | Mobile lags the portal | Installed apps keep calling slot 1 until a new binary ships and is adopted. Feedback and broker-status callers depend on this. | Codex (§6), Claude (§7) | 6, 7 |
| 12 | Untested and undeployed code | PR #296 and #292 are drafts, the industry intel code is untested, and no slot has passed an end-to-end acceptance drill. | Both (cross-verify) | all |
| 13 | Neon idle branch behavior and cost | Cold starts or branch suspension could break scheduled runs. Cost is unmeasured. | Codex | 12 |
| 14 | Backups unproven | Snapshot schedules aren't configured and restoration hasn't been tested for `main` or the hydration branch. | Codex | 12 |

Highest priority: 1, 2, 3 and 4. They block the first hydration run and every cutover. Items 8 and 10 are the likeliest causes of a silent regression at retirement.

## Work status: §3 and §7 (Claude, 2026-10-18)

### §3 health and alerts: partly done

- **Done (branch `feat/slot2-s3-health`, uncommitted):** `app/api/health/route.ts` no longer falls back to the hard-coded gcp3-backend host. When `MCP_BACKEND_URL` is unset, the `mcp` dependency reports `not_configured`, which does not count toward `down` or `degraded`. Typecheck: no errors in the changed file. The 20 errors elsewhere are in `__tests__/` and `lib/firestore-admin.ts` and predate this change.
- **Behavior change to note:** if production has no `MCP_BACKEND_URL` set, the health page changes from probing gcp3 to showing `not_configured`. This is not a failure, but a dashboard reader will see the change. Check the production env variable names before merging.
- **Not done, and gated:**
  - The other two hard-coded fallbacks, `lib/digest-cache.ts` and `lib/signal-chat-local.ts`, are outside §3. Same fix applies after §11 confirms they're dead.
  - Freshness watchdog and alert policies need an owner decision on the expected latest bar date by market calendar and the stale threshold. Terraform for them is a plan-only change until the owner approves it.

### §7 broker status: blocked on an owner decision, no code change made

Findings from tracing the code:

- **No live caller.** `lib/schwab-health.ts` in gcp3-mobile is exported but imported nowhere in the app. `screens/OnboardingScreen.tsx`, which holds the Schwab connect flow, is also imported nowhere. Only the wiki pages reference them.
- **The route it targets doesn't exist in gcp3.** The helper calls `/api/schwab/health` on the gcp3 backend. The backend has no Schwab code. Schwab routes (`/api/schwab/*`) live in `schwab-nu1`, the local-only admin suite.
- **Boundary risk.** Broker data and credentials must not cross to the cloud (two-app split). Wiring the helper to the gcp3 backend would send broker status through the cloud path, which the two-app rule forbids.

Options for the owner to choose from:

1. **Remove from mobile (recommended).** Archive `lib/schwab-health.ts` and `screens/OnboardingScreen.tsx` to `file-archive/` with an `ARCHIVED:` header. Nothing calls them, so nothing changes at runtime. Broker status stays local to the admin suite.
2. **Keep a local-only status path.** Mobile shows broker status only when a local admin endpoint is reachable. This needs a design, and it adds a mobile dependency on a laptop.
3. **Route through slot 2.** Not recommended: it puts broker state in the cloud, which the two-app rule forbids.

Once the owner picks an option, the mobile change is small. Option 1 is a single archive commit in gcp3-mobile.

## Conventions

- One unit = one branch = one worktree = one PR; at most 3 open PRs per repo.
- Codex tier split: Astra plans, Sol implements, Luna searches.
- Any checklist item added to the blockers doc follows the terminal-ready format (fenced bash, expected output, verification block).
