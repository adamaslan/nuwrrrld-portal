# Judgment-tier audit: release, data safety, and correctness

**Date:** 2026-10-21  
**Scope:** R01–R03 in `nwf-consolidated-todo-2026-10-20.md`  
**Status:** Source and repository review only. No production configuration, database, or account state was changed.

## R01 — release gates

- The manual setup document's September 14 verification says required Stripe secret names and price configuration were present locally/GitHub Actions at that time. That does not verify the current production webhook, annual price, checkout, downgrade, or live subscription metadata. See `docs/manual-setup-todo.md` §4 and its dated verification table.
- Clerk production login, MFA, session policy, and browser checks still require Clerk/Vercel dashboard access and a human test account. The September 14 table records E2E keys but does not establish the production MFA/session policy.
- `docs/manual-setup-todo.md` §5c still lists error monitoring and an external uptime monitor as open. No account-level configuration was changed or claimed verified here.
- `docs/privacy-register.md` retains unresolved processor/DPA, model-provider retention, counsel-review, and privacy/retention decisions. The privacy-policy retention text is gated on qualified review.

**Remaining owner actions:** verify Clerk production settings and login/MFA; verify Stripe live price/webhook and test signup/downgrade; configure and test external error/uptime monitoring; decide processor, retention, and counsel-review items. Do not record a release gate complete from the September 14 snapshot alone.

## R02 — development data and backups

- `docs/manual-setup-todo.md` says `PRODUCTION_DB_HOST` was armed and the guard was observed refusing a local live trigger on 2026-09-22, but the same document says the only Neon branch was production `main` and no development branch existed as of its September 14 investigation. The current dev branch and local connection target have not been reverified in this audit.
- The production-host guard exists in `lib/pipeline-db-guard.ts`; this audit did not invoke it against a database or change `.env.local`.
- Backup success evidence in the P06 audit is not restore evidence. No snapshot restore was run because restoring data requires a controlled nonproduction target and owner approval.
- `docs/privacy-register.md` §3 and `docs/manual-setup-todo.md` §5 retain an open retention/backup decision for privacy-request data.

**Remaining owner actions:** create/confirm a nonproduction Neon branch; verify local `DATABASE_URL` points there while preserving the production-host guard; run a documented restore rehearsal into an isolated nonproduction branch; select and record archive/DSAR retention. No production data was written.

## R03 — atlas correctness risks

- **Zero-data fabrication:** the public council demo previously called the RISK model even when its signal lookup returned no usable brief. The demo now returns `503 signal_data_unavailable` and releases the consumed daily quota slot. The authenticated multi-seat council still lacks a deterministic empty-grounding abstention contract, so P45 remains open overall.
- **Declared-but-empty input:** `tools/nwf-lab/nwf_lab/features/news_sentiment.py` already raises `MissingInputError` when the news map is empty, and the feature runner reports failed features via its exit code. This protects the nwf-lab path. Atlas P12 describes a separate production signal scan with Finnhub/gcp3 failures; no live pipeline change or run was verified here, so P12 remains open for that path.
- **Sector mapping:** atlas P06/P07 reports 757/933 universe entries unclassifiable and the paper engine's sector cap relying on a 176-symbol hand-maintained map. The existing cap code is in `lib/shared/paper-engine-core.ts`; the mapping is in `lib/shared/paper-sectors.ts`. A safe fix needs an explicit unknown-sector policy and a reliable mapping source; do not silently classify unmapped names.
- **Signal-score validation:** the atlas ranks signal-score validation among the highest-risk items, but this audit did not establish a single shared input contract or current end-to-end validation evidence. Trace callers and score bounds before changing behavior.
- **`pending_signals`:** repository code has enqueue/drain logic in `lib/signal-queue.ts` and `app/api/signals/drain/route.ts`. The atlas says the drain scheduler lives in `homebase` (`modal_drain.py`) but marks deployment/ownership unconfirmed. Code presence does not prove a live scheduler or successful drain.
- **Invoice ownership:** atlas P76 says `invoices` is present in the shared database but not declared in this repository's schema and may contain another application's PII. Its ownership and contents remain unverified. No invoice rows or database credentials were accessed in this audit.

**Remaining work:** specify zero-data and unknown-sector contracts with the product owner; implement/test declared-empty rejection and score validation after tracing call paths; verify the Homebase drain owner and live schedule with its operator; have the owning service's data owner establish invoice ownership through an approved, read-only review. Keep billing/data ownership with the judgment tier.

## Disposition

R01–R03 remain open. This audit records concrete evidence and next actions; it is not a production readiness sign-off, a database restore, or authorization to alter account or scheduler configuration.
