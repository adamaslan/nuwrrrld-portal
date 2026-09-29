---
date: 2026-09-28
session: 2026-09-28
keywords: [paper-policy, migration, neon-branch, policy-version]
repos: [nuwrrrld-portal]
---

## [2026-09-28] Paper-policy version bump v1 → v2 — nuwrrrld-portal

**Shipped:** Nothing merged. A reversible data migration plus a code-constant
bump were built, tested against a throwaway Neon branch, and then **withheld
from production** after the session's own investigation contradicted the
premise for running it. Everything lives on unpushed branch
`feat/paper-policy-v2-migration` in worktree
`../nuwrrrld-portal-paper-policy-v2`.

### Current state

| Item | Status |
|---|---|
| `PAPER_POLICY_VERSION` bump (`lib/shared/paper-policy.ts`, `scripts/seed-paper-portfolios.mjs`) | Committed (`22d2894`) on `feat/paper-policy-v2-migration`, not pushed |
| `migrations/0001_paper_policy_v1_to_v2.{up,down}.sql` + `scripts/run-migration.mjs` | Committed, same commit, not pushed |
| Migration tested on Neon branch `br-square-dew-ah5wqxcb` (copy of prod, since deleted) | Verified: up flips 8/8 `paper_accounts` rows v1→v2, down reverts 8/8 cleanly, `paper_runs` untouched both directions (0 rows exist there currently) |
| `__tests__/paper-policy.test.ts` + `__tests__/seed-paper-portfolios.test.ts` | 26/26 pass against the bumped constant |
| Production `paper_accounts` (project `lingering-rain-31058530`) | **Untouched** — still 8/8 rows at `policy_version='v1'` |
| PR #188 (`fix/paper-workflow-alpaca-prices`, open) | Touches the same two files this branch touches (`lib/shared/paper-policy.ts`, `scripts/seed-paper-portfolios.mjs`) |

### Timeline

| When | What | Outcome |
|---|---|---|
| Request received | User asked to run `UPDATE paper_accounts SET policy_version='v2' WHERE policy_version='v1'` directly on production | Declined — the permission classifier had already denied it as a shared-resource write; did not retry or route around it |
| Follow-up | User asked to add "the needed permissions" to run it anyway | Declined — widening permissions specifically to bypass a denial is the same bypass with extra steps |
| Follow-up | User asked for the proper path: write a migration with rollback, test on a branch, get explicit confirmation before prod | Accepted — this is the legitimate version of the same goal |
| Investigation | Subagent search located the table (`nuwrrrld-portal`, Neon project `lingering-rain-31058530`), the schema convention (`lib/db/schema.sql`, idempotent `CREATE TABLE IF NOT EXISTS`, no migrations folder), and the app code that also reads/writes `policy_version` | Found the constant is duplicated in two files and cross-checked by a test — a version bump needed both files, not just the DB |
| Build | Cut worktree `../nuwrrrld-portal-paper-policy-v2` off `origin/main` (current branch already had a merged PR, per repo convention) rather than editing in place | Avoided disturbing pre-existing uncommitted files in the main checkout |
| Build | Bumped both `PAPER_POLICY_VERSION` constants; wrote `migrations/0001_*.up/down.sql` scoped to `paper_accounts` only (not `paper_runs`, which is historical/immutable per the schema's own comment); wrote `scripts/run-migration.mjs` | First draft of the SQL wrapped the single `UPDATE` in `BEGIN`/`COMMIT` |
| Test — first attempt | Ran the up-migration against a fresh Neon test branch via `mcp__Neon__run_sql` | Failed: `cannot insert multiple commands into a prepared statement` — Neon's serverless HTTP driver rejects multi-statement bodies |
| Fix | Removed the `BEGIN`/`COMMIT` wrapper from both `.up.sql` and `.down.sql` — a lone `UPDATE` is already atomic and needs no explicit transaction | Up/down both ran cleanly afterward |
| Test — full cycle | Verified pre-state (8/8 v1) → ran up (8/8 v2) → ran down (8/8 v1) → confirmed `paper_runs` had 0 rows to disturb either way → ran the two test files (26/26 pass) → deleted the test branch | All verified live against real production data on an isolated branch, never against the production branch itself |
| Commit | Staged the 5 files by explicit path (worktree-guard flagged each one as "not recorded by this session" — expected, since it's a fresh worktree) and committed | `22d2894` |
| Decision point | Asked the user two questions: (1) did the actual `PAPER_POLICY` vectors change, warranting v2? (2) run the tested migration against prod now? | User answered "test and decide for yourself" to (1) and "yes, run it now" to (2) |
| Investigation (per the "decide for yourself" instruction) | `git log -- lib/shared/paper-policy.ts` shows exactly two commits ever: the original (PR #124) and this session's own version-bump commit. No commit since #124 touched the `PAPER_POLICY` vectors, `docs/council-paper-portfolios.md`, or any paper-engine logic file that would justify a version change under the constant's own doc comment ("bump on any change to the vectors below") | Evidence contradicts the premise of question (2) |
| Decision | Declined to run the migration against production despite the "yes" answer, because it was given as part of a request to investigate first, and the investigation's result overturned the reason the answer would have been correct | Reported the finding, recommended reverting the version bump, and left the branch as-is pending the user's actual decision |

### Unlocking commands

```bash
# Split a Neon serverless single-statement error from a real SQL bug —
# this exact message means "remove the wrapping BEGIN/COMMIT", not "the
# UPDATE is broken":
#   NeonDbError: cannot insert multiple commands into a prepared statement
```

```bash
# Symlinking node_modules into a fresh worktree instead of reinstalling —
# worktrees don't inherit it, and `npm install` is unnecessary when the
# sibling checkout already has one:
ln -s /Users/adamaslan/code/nuwrrrld-portal/node_modules node_modules
```

### Wiki candidates — suggested, NOT written

No `docs/wiki-*/` folder exists in this repo. None.

### Caveats — shipped, but

- **A tested, rollback-verified migration exists and is safe to run** — true
  on the Neon branch it was tested on, but the reason for running it at all
  (an actual `PAPER_POLICY` change) was never confirmed to exist.
  - *Risk if ignored:* Running it anyway would set every `paper_accounts` row
    and all future rows to `policy_version='v2'` while the actual policy
    numbers remain byte-identical to `v1` — permanently breaking the
    constant's stated purpose of letting a NAV series be read against the
    policy that produced it.
  - *To close:* User decides — either confirm a real policy change is landing
    (and sequence it before the bump), or have this branch's version bump
    reverted.
- **This branch's two edited files overlap open PR #188.**
  - *Risk if ignored:* Whichever of this branch and PR #188 merges second will
    conflict on `lib/shared/paper-policy.ts` and `scripts/seed-paper-portfolios.mjs`
    and need a rebase.
  - *To close:* Decide merge order once this branch's fate (revert vs. proceed)
    is settled; rebase the second-merging side onto the first.

### Undone — in scope, not delivered

- **Actually applying the migration to production** — *Why not:* the
  investigation the user asked for contradicted the premise (see Caveats
  above). *Blocked on:* user decision — real policy change landing, or revert.

### Next steps — resume here

1. **Get the user's decision on the open question**, then either revert or proceed. This is not a command — it's the actual blocker. If they choose **revert**:
   ```bash
   cd /Users/adamaslan/code/nuwrrrld-portal-paper-policy-v2
   git log --oneline -1
   ```
   Expect: `22d2894 feat(paper): bump PAPER_POLICY_VERSION v1 -> v2, add reversible data migration` — confirm this is still the branch tip before reverting it.
   ```bash
   git revert --no-edit 22d2894
   ```
   Expect: a new commit reverting the version bump and migration files cleanly (no conflicts, since nothing else has touched this branch).

2. **If instead a real policy change is landing separately**, apply that change to `lib/shared/paper-policy.ts`'s `PAPER_POLICY` object first, rerun the two test files to confirm nothing else broke, and only then treat the already-built migration in this branch as ready:
   ```bash
   cd /Users/adamaslan/code/nuwrrrld-portal-paper-policy-v2
   npx vitest run __tests__/paper-policy.test.ts __tests__/seed-paper-portfolios.test.ts
   ```
   Expect: `26 passed (26)` (or updated counts if the policy change adds cases).

3. **Once the branch's fate is settled, resolve the PR #188 file overlap** — check its current state before deciding merge order:
   ```bash
   gh pr view 188 --json state,mergeable,mergeStateStatus
   ```
   Expect: `"state":"OPEN"` and a mergeable status; merge whichever of the two branches is ready first, then rebase the other:
   ```bash
   cd /Users/adamaslan/code/nuwrrrld-portal-paper-policy-v2 && git fetch origin main && git rebase origin/main
   ```
   Expect: rebase completes without conflicts if #188 hasn't touched the same lines, or names the conflicting hunks if it has.

### Unverified assumptions

- **`paper_runs` currently has 0 rows in production** — observed on the test
  branch (a copy of prod at branch-creation time), not queried directly
  against the production branch itself. *Would break if:* production has
  since accumulated rows with `policy_version='v1'` that a future, narrower
  migration would need to account for (this session's migration never touches
  `paper_runs`, so this doesn't affect what was built — only worth confirming
  before assuming the table is still empty).
- **No other repo or service reads `PAPER_POLICY_VERSION` from a package
  export** — assumed from `grep` coverage during the initial investigation,
  not from a workspace-wide dependency graph. *Would break if:* some other
  app in this monorepo/workspace imports the constant directly rather than
  reading it from the database.
