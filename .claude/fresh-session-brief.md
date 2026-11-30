# Project lock
Work ONLY in /Users/adamaslan/code/.worktrees/nuwrrrld-portal/s26-slice-main. Do not touch any other repo or worktree.
Branch: recover/s26-36-on-main, head c40b56f1a0512a5ce27803dbd116ef62dace6ec4. 8 commits ahead of origin/main, local only on purpose. No push, no PR. Tree clean (tracked).

Goal: Connect the recovered 36 S26 scans to NWF's AI-native workflow as ONE small local slice (question -> recipe -> bounded run -> cited evidence). Not a roadmap.
Stop when: the S26-015 slice is wired into ONE real surface (the /scans?ask= renderer path) OR a blocking question needs the owner. The core slice itself is DONE (below); do not redo it.
Handoff count: 2
Max handoffs: 10
Predecessor: orca_session_id:ef7cc047-cc08-4aeb-b6c6-4710337609f1 (structured, stays open)

# Done (verified)
- Commit c40b56f: lib/shared/se1/s26-runner.ts (S26_REGISTRY w/ one entry se1.lvl.s26_base_width_vs_depth = S26-015, selectRecipe, runRecipe -> validateRecipe -> as-of bounded run -> topScansBehindAnswer; RUN_LIMITS maxTickers 1 because topScansBehindAnswer dedups by scan_id) + __tests__/se1/s26-runner.test.ts (5 tests: e2e, opposite intent, missing/stale, future-leak, unknown/over-budget).
- `npx vitest run --project unit __tests__/se1/s26-runner.test.ts` exit 0; with batch-01/external/roadmap2 tests: 4 files, 86/86 pass.
- `npx tsc --noEmit -p .` exit 1, 15 errors, NONE in my files (council-*, langsmith-*, se1-volume-scans.test.ts, lib/firestore-admin.ts). Not checked whether pre-existing on origin/main.
- Earlier: source bundle preserved in ~/code/nwf-recovery/s26-handoff-20261120/; 57 coded S26 IDs, 0 validated; all rows E0.

# Findings (do not re-derive)
- Nothing outside tests calls bar-only-batch-*, validateRecipe, or topScansBehindAnswer. Registry ID is a local alias, not in se1-catalog (isScanId needs se1.<family>.<name>).
- optimized-prompt-suite.md does not exist; 37->41->43->46 numbers undefined; do not invent owner decisions.
- cl24 Google Doc not read (Docs MCP flaky). Hook-reported overlap with PR #413 on bar-only-batch test files: merge order matters later.
- zsh: use $pipestatus, not PIPESTATUS. BSD sed: avoid multi-line `sed -i` replacements; use Edit.

# Not done
- Trace + wire the /scans?ask= renderer and /scans/dossier: read the real app/ callers, not ledger prose. No renderer consumes runRecipe yet.
- Run tsc on origin/main to classify the 15 errors as pre-existing.

# Standing limits
- Local only. No push/merge/PR, no provider/model calls, no spend, no live DB, no migrations, no deploys, no secrets. Network off for tests.
- node_modules here is a symlink to the main checkout's (gitignored); leave it.
- Do NOT touch .../scan-expansion-s26, .../s26-bar-only-pr (PR #413), .../s26-recovery-slice, or other writers' files.
- Stage by explicit path. Never git add -A or bare git stash. Commit trailer: Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>. Stamp any .md you write.
- Synthetic data labelled synthetic. Missing input => specific blocked result.

# Not mine, do not sweep up
- Untracked: this brief only. ~/code/nuwrrrld-portal main checkout: docs/wiki-portal/log.md; ~/code/gcp3-mobile: docs/wiki-mobile/log.md; ~/code/homebase dirty tree.
- Open: portal PR #413, homebase PR #76 (draft).

# Next concrete step
grep app/ for the /scans ask route and dossier renderer, find where a question is answered today, and propose (then implement behind no flag changes) the smallest call to selectRecipe/runRecipe with a labelled synthetic fixture. If it needs auth/session/rate-limit surfaces, stop and ask the owner.
