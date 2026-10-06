---
date: 2026-10-06
session: 2026-10-05 → 2026-10-06
keywords: [pr-queue, worktree-cleanup, paper-core-books, e2e-openrouter]
repos: [nuwrrrld-portal]
---

## [2026-10-06] Portal PR queue drain + worktree cleanup — nuwrrrld-portal

**Shipped:** merged #219, #220, #221 (bot chores), #215 (nulogdash pipeline categories) and #213 (paper policy v4). #225 and #226 left open on purpose.

### Current state

| Item | Status |
|---|---|
| #219 / #220 / #221 | merged; checks green, CodeRabbit "bot not eligible" skip |
| #215 | merged **with e2e (1) and e2e (4) red** — known live-OpenRouter specs |
| #213 | merged **with e2e (1) and e2e (4) red** — same two shards |
| #225, #226 | **open**, owned by live sessions with their own worktrees; not rebased, not merged |
| Worktrees removed | `ci129-fix`, `engine`, `fib`, `fixes`, `paper-prices`, `holdings-watchlists`, `nulogdash-categories`, plus a throwaway rebase tree |
| Worktrees kept | `paper-core-books` (paused rebase, dirty), `paper-agents`, `paper-policy-v2`, `pr136-rebase`, `papertrade`, `followed-timeout`, `mirror-visibility`, main checkout |
| Orphan directory | `../nuwrrrld-portal-ft-unblock` — deregistered from git, files still on disk |
| Salvage branches (local only, unpushed) | `salvage/paper-trading-docs-2026-10-05`, `salvage/watchlist-seeds-2026-10-05` |

### Timeline

| When | What | Outcome |
|---|---|---|
| Orient | listed PRs and per-worktree dirty/PR state | 5 open PRs, 13 worktrees; 5 merged-and-clean, 4 dirty, 4 with no PR |
| 1 | `git worktree remove` on the 5 merged-clean trees | 4 removed; `ft-unblock` half-failed ("Directory not empty") — git deregistered it but left files |
| 2 | verified `ft-unblock` leftovers against `origin/main` + the branch tree | only 2 `.DS_Store` files not tracked; `rm -rf` of the directory was **denied** by the permission classifier, left for the user |
| 3 | committed dirty files in `paper-prices` and `holdings-watchlists` to `salvage/*` branches, then removed both trees | preserved, not discarded |
| 4 | merged #219 → #220 → #221 one at a time | #219/#220 overlapped on wiki files; mergeability reads `UNKNOWN` for ~30s after each merge, so I merged without polling |
| 5 | rebased #215 (clean), pushed with `--force-with-lease` | CI re-ran |
| 6 | #213 worktree turned out to be a **paused rebase** (`AA` conflicts, detached HEAD) | left untouched; rebased in a throwaway worktree off a temp branch instead |
| 7 | first #213 rebase onto `main` conflicted on `paper-sim.ts` / `paper-trading-v3.md` | dead end: the branch was **stacked on PR #204** (already squash-merged), so 6 of its 10 commits were duplicates. Aborted and redid with `rebase --onto origin/main 8424b92` |
| 8 | remaining conflict in `concept-mobile-web-parity.md` | kept both "assessed, headline unchanged" notes in date order |
| 9 | CI on #215 and #213: e2e (1) + e2e (4) red | read the logs; both are specs already listed in `docs/manual-setup-todo.md`; merged #215, re-rebased #213 onto it, merged #213 |
| 10 | #225 / #226 appeared mid-run from other sessions | stopped; did not rebase or push to branches with live worktrees |

### Unlocking commands

```bash
# A branch stacked on an already-squash-merged PR: rebase only its own commits.
# The base SHA is the last commit of the merged parent PR on the branch.
git rebase --onto origin/main 8424b92

# Rebase a PR branch whose own worktree is mid-rebase, without touching that worktree.
git worktree add ../<repo>-tmp -b tmp/rebase-N origin/<pr-branch>
git push --force-with-lease=<pr-branch>:<old-sha> origin tmp/rebase-N:<pr-branch>

# Find which Playwright specs actually failed from a run id (check names alone say nothing).
gh run view <run-id> --log 2>&1 | grep -E "Run Playwright.*(  [0-9]+\) \[| [0-9]+ failed| [0-9]+ flaky)"
```

### Wiki candidates — suggested, NOT written

| Target page | Exists? | What it would say | Why it belongs there |
|---|---|---|---|
| `concept-mobile-web-parity.md` | yes | headline still ~62% after #213/#215; both assessed as portal-only | the page is the parity ledger; the #213 note was carried through the rebase, not recomputed |
| `entity-paper-portfolios.md` | yes | policy v4 holdings floor is merged to `main` | #213's ingest already wrote it; only worth a check that #225 (open, same page) doesn't contradict it |

### Caveats — shipped, but

- **"#215 and #213 passed CI"** — they merged with e2e shards 1 and 4 red. Shard 1 is `dashboard-brief-fault-injection` ("real /api/brief call"), shard 4 is `portfolio-liveness` (1 failed, 2 flaky). Both call free OpenRouter models live and are listed in `docs/manual-setup-todo.md`. I read the failing test names but did **not** reproduce either locally or confirm they are red on `main`.
  - *Risk if ignored:* a real regression in `/api/brief` or the portfolio health routes hides behind the same red shards.
  - *To close:* get the OpenRouter-backed specs off the required path, or mock the model call; or run both specs locally against `main` and record the result.
- **"#213 was rebased cleanly"** — the rebase was `--onto` a hand-picked base SHA (`8424b92`), and I did not run the type-checker or `__tests__/paper-core-books.test.ts` locally. CI `test`, `auth`, `db-schema-parity`, `shared-drift-check` passed on both pushes.
  - *Risk if ignored:* a semantic break with #204's squash version of the same files that textual rebase doesn't surface.
  - *To close:* `npx vitest run __tests__/paper-core-books.test.ts` on current `main`.
- **A rebase was paused in another worktree and I worked around it** — `paper-core-books` still holds the old paused rebase of `feat/paper-core-books` (now rewritten on the remote and merged), plus 3 dirty files. Its local branch `feat/paper-core-books` could not be deleted.
  - *Risk if ignored:* someone runs `git rebase --continue` there and re-pushes the stale pre-rebase commits over a merged branch.
  - *To close:* confirm nothing in that tree is needed, then remove it (see Next steps).
- **The wiki parity headline was carried, not recomputed** — only the conflicting note was merged; `docs/wiki-mobile/` was not touched, and the wiki-guard reported an unpushed wiki commit on `feat/deluxe-nulogdash-report` in the main checkout.
  - *Risk if ignored:* the two wikis' parity pages disagree.
  - *To close:* run the wiki-lint pair from `~/.claude/rules/mobile-web-wiki-sync.md`.

### Undone — in scope, not delivered

- **#225 and #226 not merged** — *Why not:* each has a live worktree owned by another session; pushing to them risks colliding with that session. · *Blocked on:* those sessions finishing, or the user okaying a rebase.
- **`paper-core-books`, `ft-unblock` not removed** — *Why not:* the first has foreign in-flight state; the second's `rm -rf` was denied. · *Blocked on:* user confirmation / running the command themselves.
- **`paper-agents`, `paper-policy-v2`, `pr136-rebase`, `papertrade`** — have no PR, so they are not "merged" work and were not touched.
- **No manual-setup-todo entry written** — the e2e flakes are already filed there; nothing new was human-blocked.

### Next steps — resume here

1. **Preflight — what is still open and who is on it.**
   ```bash
   cd ~/code/nuwrrrld-portal && gh pr list --json number,headRefName,mergeable -q '.[]|"#\(.number) \(.headRefName) \(.mergeable)"'; git worktree list
   ```
   Expect: #225 and #226 (unless they have since merged) and the worktree list above.

2. **Remove the orphan directory** (its files are all copies of tracked content).
   ```bash
   rm -rf ~/code/nuwrrrld-portal-ft-unblock
   ```
   Expect: no output; `ls -d ~/code/nuwrrrld-portal-ft-unblock` then errors "No such file".

3. **Remove the `paper-core-books` worktree and branch** — only after confirming its 3 dirty files and the paused rebase are not needed.
   ```bash
   cd ~/code/nuwrrrld-portal && git worktree remove --force ../nuwrrrld-portal-paper-core-books && git branch -D feat/paper-core-books && git worktree prune
   ```
   Expect: no errors.

4. **Merge #225 and #226** once their sessions are done: highest overlap first (#225 shares `lib/paper-engine.ts` and wiki pages), rebase the second between merges.
   ```bash
   cd ~/code/nuwrrrld-portal-mirror-visibility && git fetch -q origin main && git rebase origin/main && git push --force-with-lease && gh pr merge 225 --squash --delete-branch
   ```
   Expect: `✓ Squashed and merged pull request #225`. Then repeat for `../nuwrrrld-portal-followed-timeout` with `226`.

5. **Verify the worktree list.**
   ```bash
   git worktree list
   ```
   Expect: no entries for `mirror-visibility`, `followed-timeout`, `paper-core-books`.

### Unverified assumptions

- **The two red e2e shards are independent of #213/#215** — *Would break if:* the same specs are green on `main`, which would mean one of the PRs introduced the failure. Only the Oct 4 run of #215 (before the rebase) was read in detail.
- **`ft-unblock`'s leftover files hold nothing unique** — *Would break if:* it held ignored build output or local config. The comparison was against tracked files in `origin/main` and the branch, so ignored-but-needed files would not have shown as "extra" beyond the two `.DS_Store` entries.
- **#225/#226's owners are still live** — *Would break if:* those worktrees are stale and the PRs have simply been abandoned, in which case they can be rebased and merged now.
