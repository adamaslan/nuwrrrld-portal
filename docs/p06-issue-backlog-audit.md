# P06 — issue backlog audit (2026-10-21)

**Scope:** TODO item P06 only: "Clear the issue backlog by evidence." Check the
grounding-pack, backup, paper-portfolio, followed-ticker, and precompute issue
families against recent workflow runs and open PRs. Assess PR #304.

**Source:** `docs/nwf-consolidated-todo-2026-10-20.md`, P06, line 47. That file is
**not on `origin/main`**. It is an untracked file in the main checkout, and PR #304
adds it. This audit read it from the main checkout, read-only. `TODO.md` lines 91–95
(on `main`) hold the matching grounding item.

**Method:** read-only. This audit took one snapshot of open issues, open PRs, and
the last 300 workflow runs at **2026-10-21T17:10:39Z**, then read logs for each run
cited below. It triggered no workflows, posted no comments, closed no issues, and
pushed no commits. The worktree is based on `origin/main` at `e2b7ba9`.

**Legend:** ✅ **verified** means read directly from the GitHub API or run logs in
this session. ⚠️ **inferred** means reasoned from code or logs but not observed
end to end. ❓ **unverified** means not checked.

---

## 1. Snapshot

- **16 open issues** (the 2026-10-11 rollup in `TODO.md` counted 75). ✅
  - 15 have the `pipeline-failure` label: 12 titled "Scheduled grounding-pack
    compile failed", 2 titled "Weekly grounding-pack compile failed", and 1 titled
    "Afternoon pipeline failed".
  - 1 has the `hydration-failure` label: #282.
- **0 open issues** in the backup, paper-portfolio, followed-ticker, or precompute
  families. ✅
- **6 open PRs:** #292 (draft), #298, #300, #301, #302, and #304 (draft). ✅
- The 300-run window covers **2026-10-13 → 2026-10-21**. Earlier runs are cited
  from `TODO.md`. ✅

## 2. Classification by family

| Family | Open issues | Recent runs (2026-10-13 → 10-21) | Verdict |
|---|---|---|---|
| Grounding pack, "Scheduled…" | [#208](https://github.com/adamaslan/nuwrrrld-portal/issues/208), [#210](https://github.com/adamaslan/nuwrrrld-portal/issues/210), [#212](https://github.com/adamaslan/nuwrrrld-portal/issues/212), [#216](https://github.com/adamaslan/nuwrrrld-portal/issues/216), [#222](https://github.com/adamaslan/nuwrrrld-portal/issues/222), [#228](https://github.com/adamaslan/nuwrrrld-portal/issues/228), [#232](https://github.com/adamaslan/nuwrrrld-portal/issues/232), [#238](https://github.com/adamaslan/nuwrrrld-portal/issues/238), [#244](https://github.com/adamaslan/nuwrrrld-portal/issues/244), [#251](https://github.com/adamaslan/nuwrrrld-portal/issues/251), [#259](https://github.com/adamaslan/nuwrrrld-portal/issues/259), [#268](https://github.com/adamaslan/nuwrrrld-portal/issues/268) (12) | 5 failures (10-13 → 10-17), then 4 "successes" (10-18 → 10-21) | **Stale duplicates**, but the underlying problem is **unresolved**. See §3. |
| Grounding pack, "Weekly…" | [#131](https://github.com/adamaslan/nuwrrrld-portal/issues/131), [#146](https://github.com/adamaslan/nuwrrrld-portal/issues/146) | — (the workflow is now daily, with a different title) | **Orphaned stale duplicates.** They will never close automatically. See §3.3. |
| Afternoon pipeline | [#252](https://github.com/adamaslan/nuwrrrld-portal/issues/252) | 2 gated no-op runs on 10-13. Schedule removed 10-14. | **Stale / superseded.** See §4. |
| Universe hydration | [#282](https://github.com/adamaslan/nuwrrrld-portal/issues/282) | 11 of 12 runs failed. Latest failure: [39523318736](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39523318736) (10-21). | **Active failure.** Owned by P04 / hydration diagnosis, not P06. Do not close. |
| Backup Neon→SQLite | none (#177, #186, #243, #250 closed 10-12) | **9 of 9 successful**, daily 10-13 → 10-21; latest [39567368697](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39567368697) | **Resolved.** ✅ |
| Paper portfolios (midday/preclose/settle) | none (24+ closed 10-12) | **40 of 40 successful**, 10-13 → 10-20; latest [39513851210](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39513851210) | **Resolved.** ✅ |
| Followed tickers, daily track | none (#218, #223, #224, #229, #230 closed 10-12) | **10 of 10 successful**; latest [39514086478](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39514086478) | **Resolved.** ✅ |
| Followed tickers, weekly judge | none (#144, #187, #214 closed 10-12) | 1 of 1 successful: [39057309242](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39057309242) (10-17) | **Resolved**, on a single sample. ✅ |
| Followed tickers, monthly selection | none (#209 closed 10-12) | Not in the window. Last runs succeeded on 10-10 ([38096236630](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38096236630)) and 10-11 ([38185714422](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38185714422)). Next cron: 11-01 14:00 UTC. | **Resolved**, but the next scheduled run is unverified. ❓ |
| Nightly AI precompute | none | Failed 10-15 and 10-16. [#289](https://github.com/adamaslan/nuwrrrld-portal/issues/289) was opened, then auto-closed by recovery run [39001830347](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39001830347) on 10-17. 5 successes since then; latest [39544710930](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39544710930). | **Resolved.** The recovery loop worked as designed. ✅ The cause of the 10-15/16 failures was not investigated. ❓ |

The batch closure of 2026-10-12 06:34–06:37 UTC (about 55 issues) is in the
closed-issue list. ✅ Who closed them, and the evidence they cited, was not
checked. ❓

## 3. Grounding pack — what is actually happening

### 3.1 Run history (all `schedule` on `main`) ✅

| Date | Run | Conclusion | Extract failures / calls | Failure modes | Rows written | Alert action |
|---|---|---|---|---|---|---|
| 10-13 | [38413149467](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38413149467) | failure | 40/40 | 36 aborted, 4 no content | 0 | commented on #190 |
| 10-14 | [38561657395](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38561657395) | failure | 40/40 | 29 aborted, 11 no content | 0 | commented on #190 |
| 10-15 | [38729613117](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38729613117) | failure | 40/40 | 24 aborted, 16 no content | 0 | commented on #190 |
| 10-16 | [38895251261](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38895251261) | failure | 40/40 | 36 aborted, 4 non-429 HTTP errors | 0 | commented on #190 |
| 10-17 | [39026937425](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39026937425) | failure | 40/40 | 7 × 429, 33 no content | 0 | failure notification (log not inspected) |
| 10-18 | [39123172356](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39123172356) | **success** | 23/40 | 23 aborted | 55 | **closed #190** |
| 10-19 | [39262324369](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39262324369) | **success** | **38/40** | 38 aborted | 5 | **closed #193** |
| 10-20 | [39418102712](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39418102712) | **success** | **37/40** | 37 aborted | 8 | **closed #203** |
| 10-21 | [39596722959](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39596722959) | **success** | **35/40** | 35 aborted | 16 | **closed #205** |

Every run used the model `nvidia/nemotron-3-ultra-550b-a55b:free`. ✅ "Aborted"
means the `AbortController` fired after `EXTRACT_TIMEOUT_MS = 30_000`
(`scripts/compile_grounding_pack.mjs:51`, `:211-212`). In the logs, failures are
spaced 30 s apart, which matches the timeout. ✅

The "success" runs are a reporting artifact. ✅

- `main` fails the job only when **all** calls fail (`compile_grounding_pack.mjs:520`).
  Each of the last 3 runs got 2–5 calls through, so each exited 0.
- Each such run then ran in recovery mode and closed one stale issue.
- Progress is negligible:
  - `skipped_unchanged` went 3 → 20 → 22 → 25.
  - `deferred_over_budget` is still **195 of 260 chunks**.
  - At about 3 chunks a day, finishing the corpus would take more than 2 months. ⚠️

### 3.2 Why only one stale issue closes per day ✅

In recovery mode, `scripts/upsert-workflow-failure-issue.sh` does the following:

1. It looks up the open `pipeline-failure` issues whose title matches exactly or
   matches `"<title> YYYY-MM-DD"`.
2. It picks the **lowest number** (`min`).
3. It closes only that one issue.

So the 12 remaining "Scheduled…" issues drain at one per successful run. #208 is
next. ⚠️ If every remaining run succeeds, #268 closes around 2026-11-02. If PR #304
merges, the drain stops completely (see §5).

### 3.3 The "Weekly…" issues never match ✅

The workflow's `ISSUE_TITLE` is `"Scheduled grounding-pack compile failed"`. #131
and #146 are titled `"Weekly grounding-pack compile failed <date>"`, so neither the
exact match nor the dated-legacy match finds them. They will stay open until
someone closes them by hand.

## 4. #252 Afternoon pipeline — superseded ✅

- **The issue:** run [38096232866](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38096232866)
  on 10-10 failed with the signals route returning 404.
- **Schedule removed:** PR #279 (`39bda6b`, 2026-10-14) removed both crons. The
  workflow comment says "Scheduled execution is paused until the four pipeline
  routes exist". The workflow can now only be run by manual dispatch.
- **No recovery has happened:**
  - The two 10-13 runs ([38486020709](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38486020709),
    [38483306694](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38483306694))
    passed the market-hours gate job, but the pipeline job and the notify job were
    both **skipped**. Recovery never fired.
  - No future scheduled run exists to close the issue automatically.
- **Verdict:** the failure is real, but it is known and tracked by the decision to
  pause the schedule (`docs/wiki-portal/decision-afternoon-pipeline-cron-split.md`).
  Close #252 as *not planned / superseded by #279*, unless the owner wants it kept
  as the tracker for "build the four pipeline routes".

## 5. PR #304 assessment

[#304 "fix: fail grounding compile on extraction errors"](https://github.com/adamaslan/nuwrrrld-portal/pull/304)

**State at the snapshot:** ✅

- Draft, `MERGEABLE`, head `c01ef8cd`, author Codex (branch
  `codex/nwf-consolidated-half`).
- All 14 checks are green, including e2e 53/0.
- No reviews. CodeRabbit skipped it because it is a draft. The PR body says
  "Independent verifier: Claude (pending)".

**What it changes:**

- `scripts/lib/grounding-compile-status.mjs` adds `extractionFailureMessage()`. It
  returns an error message whenever `extractFailures > 0` and the run is not a dry
  run.
- `main()` now throws when there is **any** extraction failure, not only when all
  calls fail.
- The notify issue body is reworded to cover partial outcomes.
- 4 unit tests cover the helper.

**Assessment:**

1. **Correct for its stated goal.** ✅ (read from the diff) A run where 35–38 of 40
   calls fail should not read as green, and it should not close an alert issue.
   Rows that compiled successfully are still persisted: the throw comes after the
   write block (lines ~440–505), and the "Done." summary prints before the throw.
   So a red run still saves partial progress. ⚠️ (read from the code, not run)
2. **It does not touch the extraction timeouts.** The real problem is that about 90%
   of calls hit the 30 s abort, using one free model, with no retry and no fallback
   along `FREE_MODEL_CHAIN`. Given the last 4 runs, ⚠️ **expect every scheduled run
   to go red after merge.** Each failure then comments on the lowest open legacy
   issue (#208). Recovery stops, so the 12-issue backlog stops draining and becomes
   one long-lived tracker. That is honest, but it should be decided on purpose, not
   discovered by accident.
3. **Strictness:** a single transient failure out of 40 now fails the run. Once the
   timeouts are fixed, consider a threshold (for example, fail when more than 10% of
   calls fail) or one retry per chunk, so a random 429 doesn't page.
4. **Scope is mixed.** Besides the 3 code files, the PR adds the 88-line
   consolidated TODO document and edits 6 wiki pages. One of those is an append to
   the in-repo `docs/wiki-portal/log.md`. The current wiki rule puts log lines in
   `~/code/homebase/wiki-logs/portal/log.md`, not in the repo. Splitting the PR into
   "code fix" and "docs/TODO" would make review and revert cleaner.
5. **Not done in this audit:** a checkout of the PR head, `npm run test:unit`, and
   the targeted tests. The PR body claims 1,182 passing. ❓ This audit is **not** the
   cross-model verification the PR asks for. It is an evidence review of the diff
   against run history.

**Recommendation:**

- Do not merge #304 on its own.
- Pair it with, or put after it, a timeout fix in a separate unit. Options:
  - raise `EXTRACT_TIMEOUT_MS`, or make it configurable;
  - add fallback along `FREE_MODEL_CHAIN` on abort or 429;
  - add a per-chunk retry.
- Or merge it deliberately, after first closing the stale duplicates (§6), so that
  #208 (or a fresh exact-title issue) is the single tracker for the timeouts.

## 6. Closure checklist

All items need owner approval. This audit closed nothing.

**Step 1 — preflight.**

```bash
cd ~/code/nuwrrrld-portal
gh auth status
gh issue list --state open --label pipeline-failure --json number,title -q '.[]|"#\(.number) \(.title)"'
```

Expect: `gh` is logged in. The list should match §2. If it doesn't, re-audit before
closing anything.

**Step 2 — re-check the latest grounding run.** Do not trigger a new one.

```bash
gh run list -w compile-grounding-pack.yml -L 3 --json createdAt,conclusion,databaseId -q '.[]|"\(.createdAt) \(.conclusion) \(.databaseId)"'
```

- [ ] **Close the orphaned "Weekly…" duplicates** (§3.3). They can never close
      automatically.

```bash
for n in 131 146; do
  gh issue close "$n" --reason "not planned" --comment "Stale duplicate: workflow is now daily with title 'Scheduled grounding-pack compile failed'; recovery cannot match this title. Ongoing extraction-timeout tracking lives on the remaining Scheduled issue. See docs/p06-issue-backlog-audit.md."
done
```

- [ ] **Collapse the "Scheduled…" duplicates to one tracker.** Keep #208, the lowest
      number, which is where both failure comments and recovery go.

```bash
for n in 210 212 216 222 228 232 238 244 251 259 268; do
  gh issue close "$n" --reason "not planned" --comment "Duplicate of #208. Original ERR_MODULE_NOT_FOUND cause fixed in #253; later runs green-with-35–38/40 extraction timeouts (see docs/p06-issue-backlog-audit.md §3). Tracking continues on #208."
done
```

- [ ] **Close #252 as superseded** (§4), unless the owner wants it kept as the
      route-build tracker.

```bash
gh issue close 252 --reason "not planned" --comment "Schedule removed in #279 (paused until the four pipeline routes exist). No scheduled run can recover this; see docs/wiki-portal/decision-afternoon-pipeline-cron-split.md."
```

- [ ] **Keep #282 open.** It is an active hydration failure owned by P04. P06 does
      not close it.
- [ ] **Keep #208 open** until a run has **0** extraction failures, or until #304
      and the timeout fix land and one scheduled run passes.
- [ ] **Separate unit, not P06:** fix the extraction timeouts (see the options in
      §5). Then review #304 with Codex-authored → Claude-verified evidence: check
      out the head and run the tests.

**Step 3 — verify** after any closures:

```bash
gh issue list --state open --json number,title,labels -q '.[]|"#\(.number) [\(.labels|map(.name)|join(","))] \(.title)"'
```

## 7. Execution update — 2026-10-21

The owner subsequently directed completion of the marked TODOs. After repeating
the issue-list preflight and confirming the latest grounding run without
triggering a new run, the 13 stale duplicate issues named above were closed as
not planned: #131, #146, #210, #212, #216, #222, #228, #232, #238, #244, #251,
#259, and #268. Each closure comment points to #208 as the active extraction
tracker and this report for evidence.

The open list now contains three issues: #208, #282, and #252. #208 remains open
until extraction succeeds or the timeout fix is verified. #282 remains open
for hydration. #252 remains open because P02 still requires the owner to decide
whether to restore the four routes or retire that pipeline; closing it as
superseded would prematurely settle that decision. No workflow was triggered.

Expect, if every box above is ticked: #208 and #282 only.

## 7. Open questions and unverified items

- ❓ Who batch-closed about 55 issues on 2026-10-12, and on what evidence. The run
  history since then supports those closures for the backup, paper,
  followed-ticker, and precompute families.
- ❓ The root cause of the precompute failures on 10-15 and 10-16 (recovered on
  10-17).
- ❓ Hydration #282: the latest failed run uploaded a 416-byte log. The step that
  actually failed was not isolated. That belongs to P04.
- ❓ The monthly followed-ticker selection's next run (2026-11-01).
- ❓ Local test run of PR #304.
- Note: `scripts/compile_grounding_pack.mjs` reports as "binary" to BSD `grep`, so
  it probably contains a non-UTF-8 byte. Use `grep -a`. This is harmless, but can
  confuse searches.
