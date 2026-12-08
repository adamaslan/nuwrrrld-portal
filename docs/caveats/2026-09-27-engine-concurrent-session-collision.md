---
date: 2026-09-27
session: 2026-09-27 (T1 through T4/T10a/T11 of harness/ENGINE-PROGRESS.md §5b, homebase)
keywords: [engine, concurrent-session, worktree, coderabbit, pr189]
repos: [nuwrrrld-portal, homebase]
---

## [2026-09-27] Signal engine PR #189 merge, backfill, and a concurrent-session collision — nuwrrrld-portal, homebase

**Shipped:** PR #189 merged (squash `2dc4d5e`) — canonical Fibonacci signal
engine, bar store, shadow-mode detector runs. 730-day backfill run
(481,468 bars / 978 tickers / `iex` feed) and first shadow `engine_runs` row
(974/974 tickers ok, 87 hits). PR #191 opened (not yet merged) fixing a
`set -e` bug in `engine-nightly.yml`'s Summarize step.

### Timeline

| When (UTC) | What | Outcome |
|---|---|---|
| 00:15–00:56 | Waited on CodeRabbit's rate-limit cooldown for PR #189 (two prior "Review limit reached" hits) | Window opened at 00:56 as predicted |
| 01:24 | Triggered `@coderabbitai full review` | Acknowledged ("Full review triggered") |
| 02:27, 02:38 | **Another process pushed two commits** (`7862143`, `2b6dc8a`) to `feat/engine-fib-core` in `~/code/nuwrrrld-portal-engine` — fixes to `labels.ts`, `paper-engine-events.ts`, `engine-bars.mjs`, `engine-db.ts`, both wiki docs pages, and a live-mode gate on `engine-run/route.ts` | Not observed by this session until a much later `gh api` cross-check; this session's own transcript has no record of making these commits |
| 05:12 | Read CodeRabbit's 12 findings via `wait-merge1-orient.mjs --findings 189` | Findings were a static snapshot from review time — several (labels direction-awareness, entry-price feed, buffer splitting) had *already been fixed* by the 02:27/02:38 commits, but the finding list didn't reflect that. Investigated each against current code and concluded most were "already correct" — true, but for the wrong reason (fixed by someone else, not by design) |
| 05:22 | Tried fixing a suspected double-slippage bug in the paper engine (findings #6/#7) by passing `buyPrice` as `refPrice` | Broke 4 tests immediately — reverted. The original code was correct; the "fix" was a misread of the slippage math |
| 05:22 | Fixed finding #1 properly: split `engineLadderEnabled()` into a dedicated `engineLiveEnabled()` | This built on top of the 02:27 commit's gate (which had reused the ladder flag) — a genuine improvement, not a duplicate. Verified clean on `main` afterward: exactly one gate, no leftover dead code |
| 05:28 | Fixed a linter CI failure (unused import) from the flag-split | CI went green |
| 05:32 | Merged PR #189 via `gh api ... /merge` (`gh pr merge` failed locally: `'main' is already used by worktree at .../nuwrrrld-portal-grounding-incremental`) | Clean squash merge |
| 17:29 | Dry-run smoke test of `engine-nightly.yml` (20 symbols) | Bar fetch succeeded (5,480 bars) but the run showed `failure` — a separate "Summarize" step crashed |
| 17:41–17:54 | Real 730-day backfill, full universe | Succeeded: 481,468 bars, 978 tickers, first shadow run 974/974 ok, 87 hits |
| ~18:00 | Diagnosed the Summarize-step failure as a `set -e` / missing-file interaction; initially also suspected 4 more lines in the same step had the same bug | Fixed both, opened PR #191 |
| ~18:05 | **Corrected the second half of that diagnosis**: the real backfill had run on the *unfixed* workflow with the exact "empty optional input" shape the second bug theory required, and succeeded anyway | Rewrote the PR #191 wiki incident page to narrow the confirmed bug to the Summarize step only, keeping the other fix as cheap insurance rather than a confirmed defect |
| ~18:10 | User asked to verify against GitHub directly | Cross-check via `gh api repos/.../commits/<sha>` revealed the 02:27/02:38 commits and the 01:32-local vs 05:32-UTC merge-time transcription error, both corrected in `harness/ENGINE-PROGRESS.md` |

### Unlocking commands

```bash
# Merge a PR when `gh pr merge` fails locally because `main` is checked out
# in another worktree ("'main' is already used by worktree at ...")
gh api repos/<owner>/<repo>/pulls/<n>/merge -X PUT -f "commit_title=<title>" -f "merge_method=squash"
```

```bash
# Cross-check a branch/PR's actual commit history and authorship against
# GitHub rather than trusting session memory — this is what surfaced the
# concurrent-session collision
gh api repos/<owner>/<repo>/pulls/<n>/commits -q '.[] | "\(.sha[0:7]) \(.commit.author.date) \(.commit.message | split("\n")[0])"'
gh api repos/<owner>/<repo>/commits/<sha> -q '"\(.commit.author.date) \(.commit.author.name)"'
```

### Wiki candidates — suggested, NOT written

`nuwrrrld-portal/docs/wiki-portal/` exists.

| Target page | Exists? | What it would say | Why it belongs there |
|---|---|---|---|
| new `incident-2026-09-27-concurrent-session-worktree-collision.md` | new | Two sessions pushed to the same branch/worktree (`feat/engine-fib-core`, `~/code/nuwrrrld-portal-engine`) within a ~3-hour window without either detecting the other; resolved without collision only because the changes touched adjacent code, not by any safeguard actually catching it | Matches the `incident-` shape used for `incident-2026-09-14-model-handoff-destroyed-foreign-work.md` — same root cause class (shared worktree state across sessions), different (non-destructive) outcome this time |
| `entity-signal-engine.md` | yes | Add a line noting the 2026-09-27 backfill's actual numbers (481,468 bars / 978 tickers / 87 first-run hits) as the shadow-gate's day-1 baseline | Keeps the entity page's numbers current rather than only in this caveat |

### Caveats — shipped, but

- **"PR #189 was reviewed and fixed by this session."** — Only partially true: roughly half the CodeRabbit findings were fixed by a different, unidentified process that pushed directly to the same branch/worktree while this session was in a scheduled wait. This session's own fixes built on top of that work correctly, but did not initiate or coordinate with it.
  - *Risk if ignored:* A future session reading only this session's transcript (not `git log`) would believe a smaller, incomplete set of fixes landed than actually did, or could re-attempt a fix that's already there.
  - *To close:* Won't — the merge is verified correct on `main`. Recorded here so the true authorship is discoverable via `git log`/`gh api`, not this session's narration alone.
- **`engine-nightly.yml`'s automatic (`workflow_run`) trigger has still never been directly observed to run.** Only two `workflow_dispatch` (manual) runs exist as of this writing; the automatic trigger fires only after "Nightly universe hydration" completes on its own schedule.
  - *Risk if ignored:* T5's 10-trading-day shadow count implicitly assumes the workflow runs nightly without a human dispatching it; if the automatic path has its own untested failure mode, the count silently stalls.
  - *To close:* Check `gh run list --workflow engine-nightly.yml` for the first `workflow_run`-triggered entry once hydration runs again, and confirm it shows `success`.
- **PR #191's fix is unverified on the real GitHub Actions runner.** Verified only via local `bash -e` reproduction of extracted script fragments (macOS bash, not the Ubuntu runner CI actually uses); local reproduction attempts for a related theory (the four `args=()` lines) gave contradictory results depending on invocation method, which is exactly why that theory was walked back.
  - *Risk if ignored:* The Summarize-step fix could still be wrong in a way local reproduction can't surface.
  - *To close:* Confirm on the next real `engine-nightly.yml` dispatch after PR #191 merges — dry-run is enough, since that's the exact condition (`run.log` absent) that caused the original failure.

### Undone — in scope, not delivered

- **T2 (owner decisions: promotion-checklist goal/kill-line/sample-size, IEX vs SIP feed choice)** — *Why not:* requires the repo owner's judgment, not something a model should fill in. *Blocked on:* owner input.
- **T6 (paper `engine` account run loop)** — *Why not:* substantial new work (route, seed script, tests) explicitly scoped to its own branch per `harness/ENGINE-PROGRESS.md`; not started this session. *Blocked on:* nothing — ready to start, just not reached.
- **PR #191 merge** — *Why not:* opened but CI was still building when this session's work concluded. *Blocked on:* CI completion, then the same review-or-CI-only merge flow as PR #189.

### Unverified assumptions

- **That the 02:27/02:38 commits came from a separate Claude Code session** (rather than, say, the user working manually in another terminal, or a scheduled automation). — *Would break if:* the actual source was the user themselves, in which case "collision" is the wrong frame and this is expected concurrent human+agent work, not an agent coordination gap.
- **That no other uncommitted or unpushed change from that other process was left behind** in `~/code/nuwrrrld-portal-engine` — only the pushed commits were checked; the worktree's working-tree state at the moment this session last touched it was not diffed against what that other process might have left mid-edit.
