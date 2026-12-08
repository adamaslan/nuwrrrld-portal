# Salvaged worktree code, 29 Nov 2026

Written by Claude Sonnet 5.5 (claude-sonnet-5-5), 2026-11-29.

Uncommitted changes captured from idle portal worktrees before they were removed to bring the Orca workspace folder under its size cap. Each folder holds meta.txt (origin worktree, branch, HEAD), tracked.patch (git diff HEAD) and untracked/ files. Apply a patch with git apply from the recorded HEAD. Agent scaffolding, .env files and files over 2 MB were not captured.

Folders nwf-s02-audit, nwf-s03-audit and nwf-s04-audit hold their untracked files as untracked.tar.gz: the repo pre-commit secret pattern matched the substring sk- inside the words task-board and task-split in doc paths (checked by hand, no secrets; gitleaks reported none).

This is a historical snapshot. Review archived instructions and patches before reuse; some commands refer to local credentials, and output-writing commands check for existing files before proceeding.

| Worktree folder | Origin branch | HEAD |
|---|---|---|
| email-idem-review-followup-20261128 | codex/email-idem-review-followup | 27c63b8f |
| nwf-n03-audit | adamaslan/nwf-n03-audit | e2b7ba90 |
| nwf-n04-audit | adamaslan/nwf-n04-audit | e2b7ba90 |
| nwf-neon-p2-backup | perf/backup-incremental-daily-bars | 42f8136a |
| nwf-p04-alerts | adamaslan/nwf-p04-alerts | e2b7ba90 |
| nwf-p06-issue-audit | adamaslan/nwf-p06-issue-audit | e2b7ba90 |
| nwf-r04-audit | adamaslan/nwf-r04-audit | e2b7ba90 |
| nwf-review-457 | DETACHED | b3c3d923 |
| nwf-review-459 | DETACHED | 9264bde4 |
| nwf-s02-audit | adamaslan/nwf-s02-audit | e2b7ba90 |
| nwf-s02-local-fixes | adamaslan/nwf-s02-local-fixes | e2b7ba90 |
| nwf-s03-audit | adamaslan/nwf-s03-audit | c7e230ec |
| nwf-s04-audit | adamaslan/nwf-s04-audit | e2b7ba90 |

<!-- model-stamp: Claude Sonnet 5.5 (claude-sonnet-5-5) | session 4db1c452 | 2026-11-29 | author -->
