# Session Caveats

One file per session that shipped (or investigated) something worth
distrusting later. Not a TODO list and not a handoff — see
`docs/manual-setup-todo.md` for human-owned action items and
`docs/session-handoff.md` for where to pick up next session.

Each entry is point-in-time and append-only at the file level: a later
session never edits an earlier entry, it adds a new one.

## Secret policy

No API keys, tokens, passwords, cookies, connection strings, Stripe
price/customer IDs, GCP project IDs, Cloud Run hostnames, or email addresses
(including the user's own) ever appear in these files. Name the variable or
the file that holds it instead.

## Index

| Date | Entry | Repos | Summary |
|---|---|---|---|
| 2026-09-14 | [council-paper-portfolios-db-safety](2026-09-14-council-paper-portfolios-db-safety.md) | nuwrrrld-portal | Investigated paper-portfolio state; stopped before seeding because DB safety (prod vs. dev) couldn't be confirmed |
| 2026-09-15 | [paper-portfolios-phase4-5-6](2026-09-15-paper-portfolios-phase4-5-6.md) | nuwrrrld-portal | Implemented Phases 4-6 (cron workflow, model arbitration, Firestore mirror/reconcile) on two unmerged branches; zero live verification against Neon/OpenRouter/Firestore |
| 2026-09-15 | [portfolio-liveness-watchlist-fix](2026-09-15-portfolio-liveness-watchlist-fix.md) | nuwrrrld-portal | Fixed a strict-mode-violating e2e assertion and merged PR #134 past two pre-existing, already-tracked CI secret failures |
| 2026-09-27 | [engine-concurrent-session-collision](2026-09-27-engine-concurrent-session-collision.md) | nuwrrrld-portal, homebase | Merged PR #189 (signal engine) and ran its first shadow backfill (87 hits); discovered mid-review that a second, unidentified process had pushed two commits to the same branch/worktree without detection — resolved cleanly but only by luck of non-overlapping edits |
