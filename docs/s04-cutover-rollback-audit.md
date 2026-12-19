# S04 audit: promotion, rollback, and slot 1 retirement

**Prepared:** 2026-10-21 by Claude Code (Opus 5.5), read-only audit
**Worktree / branch:** `nwf-s04-audit` / `adamaslan/nwf-s04-audit` at `e2b7ba9` (`origin/main`, #296 merged)
**TODO item:** S04 in `docs/nwf-consolidated-todo-2026-10-20.md`, plus row 7 of `docs/nwf-todo-docs-shortlist-2026-10-20.md`. Both files are untracked in the main checkout, not on `main`.
**Status: open. This is a gate document, not a completion claim.**

## What I did and did not do

- **Did:** read the planning docs, the merged code on `main`, PR state (`gh pr list`), the existing worktrees' uncommitted diffs, PR #292's Terraform worktree, and the mobile repo's caller files.
- **Did not:** query Neon, GCP, Vercel, or Modal. I did not touch any infrastructure, scheduler, secret, or role. I did not commit, push, or open a PR.
- **Effect:** every statement below about live cloud state (roles, snapshots, schedulers, deployments) comes from docs. Those statements are tagged **UNVERIFIED-LIVE**. Statements I checked against code or `gh` are tagged **VERIFIED-CODE** or **VERIFIED-GH**.

---

## 1. Findings that change the plan

These are the results that contradict, or are missing from, the source docs.

| # | Finding | Evidence | Why it matters |
|---|---|---|---|
| F1 | **The docs disagree on whether a strategy is approved.** homebase `nwf-three-slot-remaining-tasks-2026-10-19.md` §0 says *"Decided: Option B … (owner, 2026-10-19)"*, and `nwf-remaining-blockers-by-feature-2026-10-19.md` §10 says the owner chose Option B and approved `nwf_promoter`. On the same day, the portal task board (`docs/changelog/nwf-codex-session-and-task-board-2026-10-19.html`, card 10) says *"Owner has not chosen"*. The 2026-10-20 shortlist says the table-copy/snapshot approach *"is a proposal, not an approved decision."* | Doc text | Approval cannot be inferred from these docs. **Gate G0 (§5) asks the owner to restate the decision in writing.** |
| F2 | **The slot 2 reader worktrees implement a strategy other than Option B.** Three uncommitted worktrees add per-feature readers that connect directly to the `nwf-hydration` branch: `SIGNALS_DATABASE_URL` in `/private/tmp/nuwrrrld-portal-signals-slot2/lib/signals-hydration-reader.ts`, `PORTFOLIO_HEALTH_DATABASE_URL` in `/private/tmp/nuwrrrld-portal-portfolio-slot2`, and `INDUSTRY_INTEL_DATABASE_URL` in the Codex `industry-intel-worker` worktree. Each checks the branch name and endpoint. This is option **A′** below (branch reads scoped to derived tables). Option B needs no reader changes. | VERIFIED-CODE (uncommitted diffs) | If B is chosen, these readers are unnecessary and should not merge. If A′ is chosen, the promoter role is unnecessary. **Pick one before S01/S02 merge readers.** |
| F3 | **Slot 2 produces 3 tables, and Option B's scope is 25.** On `main`, `deploy/hydration-job/main.ts` writes only `ticker_universe`, `ticker_cards`, and `pipeline_run_log` (lines 314, 333, 418). The promotion doc's "22 derived tables" list names 22 entries, and one of those entries is the wildcard `followed_ticker_*`, which expands to 3 tables in `lib/db/schema.sql`. That makes **25 tables**. Most of them have no slot 2 writer yet. | VERIFIED-CODE | Copying a table that slot 2 never refreshes would overwrite `main`'s fresh slot 1 rows with stale branch-fork rows. **Promotion scope must equal the tables slot 2 actually writes**, and it should grow one table per verified writer. |
| F4 | **The promotion role's grant list is not on record.** The 10-19 `nwf_promoter` attempt "granted the 22 derived tables". It is unclear which 22 tables, given F3. The role was not created: `CREATE ROLE` reported OK, then `GRANT` returned SQLSTATE 42704, and the role was absent on both branches. | Doc (blockers §10); UNVERIFIED-LIVE | A retry needs an explicit table list written down beforehand. |
| F5 | **The table classification doesn't match the schema.** `accounts`, `positions`, and `orders` are listed as user-owned Neon tables, but they exist only as in-memory tables in `scripts/paper-backtest.ts:259-261`, not in `lib/db/schema.sql`. Two schema tables are in neither group: `corpus_chunks` and `public_demo_cache`. (I did not expand `council_*` or `grounding_*`.) | VERIFIED-CODE | The list is close but not exact. Every table needs an owner before a role can be granted. |
| F6 | **No promotion job exists anywhere.** I found no `nwf_promoter`, promoter secret container, or copy/swap code on `main`, in PR #292's `infra/slots/new-pipeline/*.tf`, or in any worktree I inspected. Neon branches and roles are not managed by Terraform. | VERIFIED-CODE | Phase C (C1–C6) has not started. Rollback for Option B is entirely unbuilt. |
| F7 | **Slot 1 writes the same rows on `main` that promotion would write.** `.github/workflows/hydrate-universe.yml` runs at 22:30 and 15:00 UTC on weekdays (lines 46, 52) and upserts `ticker_cards` on `main` through `lib/ticker-cards-db.ts`. `scripts/local-trigger.mjs` and `scripts/seed-paper-portfolios.mjs` also contain `INSERT INTO ticker_cards`. | VERIFIED-CODE | Under Option B or C, the two writers collide on `(ticker, horizon)`. Last write wins, silently. See §3. |
| F8 | **The portal has no hard-coded slot 1 fallbacks left, but 17 files still read `MCP_BACKEND_URL`.** `grep 'MCP_BACKEND_URL[^;]*??'` returns nothing on `main` (#299 removed the last one). The 17 files are listed in §4.1. They call slot 1 whenever the env var is set. | VERIFIED-CODE | "Portal reads proven" means each of these routes either moves off slot 1 or is shown to degrade cleanly with the variable unset. |
| F9 | **Mobile can't be rolled forward or back without a binary release.** The local `gcp3-mobile` checkout (`main` at `3f3fa39`) builds the backend URL in from `EXPO_PUBLIC_BACKEND_URL`. Seven `lib/` files reference slot 1. `expo-updates` is not in `package.json`, so there are no over-the-air updates. | VERIFIED-CODE (local checkout; not compared with `origin`) | Installed apps call slot 1 until users update. **`gcp3-backend` cannot be deleted until adoption is measured**, and a mobile rollback means a new store release. |

---

## 2. Strategy options

Vercel production reads Neon `main`. Slot 2 writes the `nwf-hydration` branch, which is a copy-on-write fork with no merge back. Slot 1 (GitHub Actions `hydrate-universe` plus `gcp3-backend` and its schedulers) still writes and serves `main`.

### Option A — point production `DATABASE_URL` at `nwf-hydration`
**Rejected by every source doc, and I agree.** User-owned rows written to `main` after the fork (watchlists, consent, paper books) would disappear for users, and new user writes would split across two branches. There is no safe rollback after the first user write.

### Option A′ — feature-scoped branch readers for derived tables only *(what the worktrees build, F2)*
Each feature reads `ticker_cards` (and similar tables) through its own guarded read-only URL to `nwf-hydration`. User tables stay on `main`.

- **Pros:** no production write role and no copy job. Rollback is per feature: unset one Vercel env var and redeploy. `main` is never written by slot 2.
- **Cons:** joins between derived and user tables on one connection break, for example portfolio health joining watchlist items to cards. Every such join must be split into two queries in application code. There are N reader env vars to manage, a second Neon compute sits on the hot path (latency, cold starts, cost), and freshness is checked per reader. Slot 1 can't stop writing `main` until every reader of every derived table has moved, because otherwise some readers (mobile through slot 1, landing pages, digest) see different data.
- **Rollback evidence needed:** per feature, unset the variable, then show the route serves `main` data with a recorded timestamp.

### Option B — validated copy of slot 2 tables into `main` under a scoped role *(recommended in homebase docs; approval disputed, F1)*
After each accepted slot 2 run, a job copies the tables slot 2 wrote into `main` as a role granted only those tables.

- **Pros:** no reader changes. Portal, mobile, and slot 1 consumers all see one dataset. User tables are protected by the role's grants.
- **Cons:** it adds a production write credential. The copy-job code, the role, the secret, and the snapshot automation are all unbuilt (F6). It needs a collision rule with slot 1's writer (F7), and the scope must track slot 2's real output (F3).
- **Sub-choices that need a decision:**
  - **Copy mechanism:**
    - (i) Keyed upsert per table group in one transaction. Simplest, but a partial run is possible across groups.
    - (ii) Stage into `*_next`, then `ALTER TABLE … RENAME` swap. Atomic, but it is a DDL and grant change on `main` every run, and it touches the migration surface.
    - (iii) Keyed upsert gated by `pipeline_run_log.run_id`, with readers filtering to the latest promoted run. Atomic from the reader's view, but it changes reader queries.
  - **Snapshot granularity:**
    - (a) Neon project snapshot of `main`. Restoring it rolls back **user** data too, so it is never acceptable for routine rollback.
    - (b) `*_prev` table copies of only the promoted tables. These are restorable in isolation.
    - (c) Neon branch from `main` taken at promotion time. Restore means copying rows back, and it is useful as a forensic point.
    - Recommendation: (b) for routine rollback, plus (c) or (a) only as disaster recovery.
  - **Where the job runs:** a Cloud Run job beside `nwf-hydration` (shares its identity and alerts), a GitHub Actions job, or a portal route. Not decided.

### Option C — keep slot 1 as the writer until cutover *(the current state, and the interim in every doc)*
Nothing changes for users. Rollback is trivial. It blocks retirement, so it is only an interim.

### Option D — move slot 2's writer to `main` after acceptance (`todo1b-3.md` §2 mentions it)
Once acceptance passes, point the slot 2 job's writer at `main`, scoped by a role, and stop slot 1 at the same moment.

- **Pros:** no copy job and no branch readers.
- **Cons:** it gives up the isolated branch that made acceptance safe. Each later change goes straight to production unless slot 3 (`nwf-core`) is revived as the test lane. Rollback means re-enabling the slot 1 writer and restoring `*_prev` copies.
- No source doc evaluates this option in depth. **UNKNOWN whether the owner considered it.**

### Comparison

| | A′ branch readers | B copy | C hold | D writer-to-main |
|---|---|---|---|---|
| New prod write credential | no | **yes** | no | **yes** |
| Reader code changes | **per feature** | none | none | none |
| Mobile and slot 1 consumers see the same data | no (until slot 1 is off) | yes | yes | yes |
| Unbuilt pieces | merge and env for 3 readers, join splits | role, secret, job, snapshots, collision rule | — | role, secret, cutover switch |
| Data rollback | unset env per feature | restore `*_prev` | n/a | restore `*_prev` and re-enable slot 1 |
| Enables slot 1 retirement | only after all readers move | yes | **no** | yes |

**My recommendation, for the owner to accept or overrule:** stay on **C** now. Target **B**, limited to the 3 tables slot 2 actually writes (F3), using `*_prev` snapshots and keyed upsert (mechanism i). Do not merge the A′ readers unless B is rejected. They are two answers to the same problem, and shipping both leaves each feature reading from an unclear source.

---

## 3. Collision plan for old and new writers (B, C, D)

Two writers on `main.ticker_cards` without a rule means last write wins with no signal.

1. **Shadow phase (now):** slot 2 writes only `nwf-hydration`. Slot 1 writes `main`. No collision. Compare the two in acceptance (counts, latest bar date, card distributions).
2. **Promotion phase:** choose exactly one of the following and record it:
   - (a) Promote only in a window where `hydrate-universe` does not run, and refuse a promotion if a slot 1 `pipeline_run_log` row for the same session is newer.
   - (b) Pause the `hydrate-universe` schedule (keep `workflow_dispatch`) for the first promotion. This is reversible with `gh workflow enable`, but it is a scheduler change and needs a gate.
   - (c) Tag each row's source (`source`/`run_id`), and have the upsert refuse to overwrite a row with a newer `as_of`.
   - **UNKNOWN:** whether `ticker_cards` already has a column that supports (c). I did not inspect the column list for this audit.
3. **Cutover:** slot 1's schedule is removed by a PR, with `workflow_dispatch` kept and a comment naming the slot 2 job. This happens only after one full weekday of promotions passes.
4. **Never** deploy `deploy/universe-hydration` or `deploy/precompute-ai` to Modal alongside either writer. That would make a third writer.

---

## 4. Evidence required, by gate

Each item lists what must be attached before the gate counts as passed. None of it exists today unless marked otherwise.

### 4.1 Table, role, and snapshot evidence (B or D)

- [ ] **Table list, frozen.** A committed list of the tables promoted in the first round, equal to what slot 2 writes (today: `ticker_universe`, `ticker_cards`, `pipeline_run_log`). Include a reason for each, and an explicit decision on whether `pipeline_run_log` rows are copied or only appended as a promotion record.
- [ ] **Full ownership map.** Every table in `lib/db/schema.sql` assigned to derived, user-owned, or other. This resolves F5.
- [ ] **Role proof.** The role exists on `main` and can be listed through the Neon role API. The output of `\dp` (or `information_schema.role_table_grants`) for the role shows only the frozen tables, with no `CREATE`, `TRUNCATE`, or DDL rights.
- [ ] **Negative tests, run as the role:**
  - `INSERT` into one user-owned table fails with `permission denied`.
  - The hydration writer credential cannot write `main` (C5): it is rejected by endpoint or by permission.
  - The source read-only credential cannot write either branch.
- [ ] **Root cause of the 42704 failure** written down, so the retry is not a guess. The docs suspect that the role was created through a different branch or compute than the `GRANT` ran on. **UNVERIFIED.**
- [ ] **Secret path.** A Terraform secret container for the promoter URL, created through the PR and plan gate, and populated through the piped path. No value appears in chat or logs.
- [ ] **Snapshot proof.** A `*_prev` copy (or the chosen method) exists before each promotion. Row counts and a checksum of the promoted tables are recorded before and after.
- [ ] **Neon snapshot schedule on `main` and `nwf-hydration`.** The schedule is configured (G3), and at least one snapshot has been restored to a scratch branch and its row counts checked. Existence alone is not proof. **UNVERIFIED-LIVE:** whether any schedule is set. The `archived-slot1-*` snapshot is reported by docs and not checked here.

### 4.2 Rollback rehearsal (C6, F1 drill)

The rehearsal must cover **both the application and the data**. A Vercel rollback alone restores code, not rows.

- [ ] **Named rollback targets:** the Vercel deployment ID of the current production build (the instant-rollback target), the slot 1 image digests (`slot1-image-digests-*.txt` from todo1b-3 Phase 1, **UNVERIFIED-LIVE**), and the git SHA of each PR in the cutover.
- [ ] **Data rehearsal on a non-production branch first.** On a Neon branch forked from `main`, run promote, verify, restore from `*_prev`, and verify counts and checksums against the pre-promotion values. Record how long it took.
- [ ] **Production rehearsal.** Promote once, show that the portal renders slot 2 cards (with route, ticker, `as_of`, and `run_id`), restore, and show the portal back on the prior values.
- [ ] **Rollback triggers, written before the rehearsal:**
  - Card coverage below the threshold. (P04 proposes 0.9, which awaits owner approval.)
  - Latest bar older than the freshness threshold (A7: 2+ New York trading sessions).
  - A verdict-distribution shift beyond a set bound (**UNKNOWN:** no bound is defined anywhere).
  - Any user-table write by the role.
  - Any 5xx error on `/signals` or the brief.
- [ ] **Operator and commands.** A named person, the exact commands (Vercel rollback, the restore SQL, `gh workflow enable hydrate-universe.yml`, `gcloud scheduler jobs resume <name>`), and the place results are recorded.
- [ ] **Slot 1 fallback still works.** During the rehearsal, slot 1's writer can be re-enabled and produces a run within one schedule interval.

### 4.3 Portal and mobile read proof

Local worktrees and a landing-page 200 do not count (shortlist row 5).

- [ ] **Portal, per route.** For every file that reads `MCP_BACKEND_URL` (listed below), and for `/signals` and `lib/ticker-cards-db.ts` readers: an authenticated production smoke result recording the route, role, sample ticker, data `as_of`, and source (`main` promoted, or branch under A′). Also exercise empty, stale, partial, and upstream-failure behavior.

  Files that read `MCP_BACKEND_URL` on `main`:
  - `app/portfolio-intelligence/page.tsx`
  - `app/dashboard/page.tsx`
  - `app/dashboard/portfolio/page.tsx`
  - `app/api/pipeline/precompute-ai/route.ts`
  - `app/api/retention/digest-email/route.ts`
  - `app/api/health/route.ts`
  - `app/api/holdfold/route.ts`
  - `app/api/portfolio/health/route.ts`
  - `app/api/portfolio/health-ai/route.ts`
  - `app/api/portfolio/suggestions/route.ts`
  - `app/api/brief/route.ts`
  - `app/api/analyze/route.ts`
  - `lib/digest-cache.ts`
  - `lib/signal-chat-local.ts`
  - `lib/env.ts`
  - `lib/portfolio-health-policy.ts`
  - `lib/shared/signal-lookup.ts`
- [ ] **Portal, with slot 1 removed.** A preview deployment with `MCP_BACKEND_URL` unset passes the same smoke tests, which proves no hidden dependency remains.
- [ ] **Mobile.** Each of the 7 caller files is migrated:
  - `lib/api.ts`
  - `lib/useDigest.ts`
  - `lib/feedback.ts`
  - `lib/schwab-health.ts`
  - `lib/config-validator.ts`
  - `lib/clients/gcp3.ts`
  - `lib/clients/aitext.ts`

  Then a store build is released, with a device smoke test recording screen, ticker, `as_of`, and build number.
- [ ] **Mobile adoption measured.** The share of active installs on the migrated build. **UNKNOWN:** which analytics source would report this. Until the share is near 100%, or an old-version kill-switch exists, `gcp3-backend` must stay up.
- [ ] **Both wikis' parity pages updated** in the same PRs (mobile-web-wiki-sync rule).

### 4.4 Scheduler and resource inventory before any disable

- [ ] **Slot 1 Cloud Scheduler job map.** Docs report 8 enabled jobs in `ttb-lang1` (**UNVERIFIED-LIVE**). The map gives each job's replacement or an owner-decided drop.
- [ ] **GitHub Actions, Modal, and gcp3 `tracker-feed.yml`.** The three-slot doc's D1–D4 tables are reconciled with live `gh workflow list --all` and `modal app list`. P05 owns the live inventory, and S03 owns followed, paper, and arena writers.
- [ ] **Shadow preflight (`nwf-shadow-preflight`)** has an equivalent slot 2 replacement before it is retired (F3 in the three-slot doc).

---

## 5. Approval gates

Each gate is a separate, explicit owner approval. No gate implies the next. No agent crosses any of them alone.

| Gate | What gets approved | Prerequisite evidence | Reversible? |
|---|---|---|---|
| **G0** | **The strategy, in writing:** B, A′, D, or another path. This resolves F1 and F2. It also states the frozen table list, the copy mechanism, the snapshot method, where the job runs, and who may trigger a promotion. | This doc, §2 | yes (doc) |
| **G1** | DB-URL secrets in `ttb-lang1` Secret Manager (A1) | Terraform secret containers exist (PR #292) | yes (disable version) |
| **G2** | `terraform apply` of PR #292's fresh plan (T02) | Fresh plan with 0 destroys, and independent review | partial |
| **G3** | First controlled slot 2 write to `nwf-hydration` (`ENABLE_HYDRATION_WRITES` for one run) | T03 runtime proof, dry run passed | yes (branch reset) |
| **G4** | Create the promoter role on `main` with the frozen grants (B/D only) | §4.1 table list and 42704 root cause | yes (`DROP ROLE`) |
| **G5** | Store the promoter secret (B/D only) | G4 and negative tests passed | yes |
| **G6** | First production promotion, as the rehearsal (§4.2) | Non-production rehearsal passed, triggers and operator named | yes (`*_prev` restore) |
| **G7** | Writer collision rule enacted (§3), including pausing `hydrate-universe`'s schedule if (b) is chosen | G6 passed | yes (`gh workflow enable`) |
| **G8** | Merge reader changes (A′), or remove slot 1 calls from the portal | §4.3 portal proof | yes (revert/redeploy) |
| **G9** | Release the mobile binary | §4.3 mobile smoke test | **no** (new release only) |
| **G10** | Retire the shadow preflight | Slot 2 preflight equivalent | partial (redeploy from digest) |
| **G11-n** | **Pause each slot 1 scheduler, one per approval**, with a weekday of observation between pauses | §4.4 map and full acceptance drill (F1) | yes (`resume`) |
| **G12** | Disable or replace each slot 1 GitHub Actions schedule (one PR per group) | G11 for its dependents | yes |
| **G13** | Stop each slot 1 Modal app | Per-app decision (A6, D4) | yes (redeploy) |
| **G14** | Delete `gcp3-backend` and the other slot 1 services, after a quiet period | Mobile adoption, archive re-verified (F2 in the three-slot doc), image digests on file | **no**, except a redeploy from digest. **Never `terraform destroy`**: slot 1 isn't in Terraform, and destroying `infra/slots/new-pipeline` deletes slots 2 and 3. |
| **G15** | Rotate or delete the revoked slot 1 OpenRouter secret | Whether `gcp3-backend` shares it (**UNKNOWN**) | no |

---

## 6. Unknowns

| Unknown | How to resolve | Owner |
|---|---|---|
| Has the owner actually approved Option B and `nwf_promoter`? (F1) | Owner states it in writing (G0) | Owner |
| Which tables the 10-19 `GRANT` list contained (F4) | Ask the session's author, or redefine it at G0 | Judgment tier |
| Cause of SQLSTATE 42704 | Reproduce on a non-production branch through the Neon role API | Judgment tier (R02) |
| Whether `nwf_promoter` now exists on any branch | Read-only Neon role listing | Judgment tier |
| Neon snapshot schedules set? Has any restore been tested? Does `archived-slot1-*` exist? | Read-only Neon snapshot listing, then a restore to scratch | Judgment tier (R02) |
| Whether the slot 1 archive bucket, Firestore export, and image digests exist | `gcloud storage ls`, and the digest file in homebase | Release owner |
| The 8 Cloud Scheduler jobs' names and targets | `gcloud scheduler jobs list` (read-only) | P05 |
| Current Vercel production deployment ID (rollback target) | `vercel ls` or the dashboard | Release owner |
| Whether `ticker_cards` has the source and `as_of` columns the §3(c) collision rule needs | Inspect `lib/db/schema.sql` columns | Implementer |
| How `pipeline_run_log` should be treated under promotion | G0 decision | Owner |
| The verdict-distribution bound used as a rollback trigger | Owner sets it before the rehearsal | Owner |
| Mobile adoption measurement source | Check store consoles or analytics | Mobile owner |
| Whether the local `gcp3-mobile` checkout matches `origin/main` | `git fetch` then compare | Mobile owner |
| Whether `corpus_chunks` and `public_demo_cache` are derived or user-owned | Trace their writers | S03 |
| Whether Option D was considered | Owner | Owner |
| Status of the uncommitted A′ reader worktrees after G0 | Keep, park, or archive by decision | S01/S02 owners |

---

## 7. Sources

- homebase `docs/nwf-promotion-path-options-2026-10-18.md`: options A, B, and C, and the table split
- homebase `docs/nwf-three-slot-remaining-tasks-2026-10-19.md`: phases A–G and the gates list
- homebase `docs/nwf-remaining-blockers-by-feature-2026-10-19.md`: §10–§12, and the role attempt
- homebase `docs/NWF - Portal App/todo1b-3.md`: archive and retire phases, and the Modal caution
- portal `docs/changelog/nwf-codex-session-and-task-board-2026-10-19.html` (untracked in the main checkout)
- portal `docs/nwf-consolidated-todo-2026-10-20.md` and `docs/nwf-todo-docs-shortlist-2026-10-20.md` (untracked in the main checkout)
- Code on `main` at `e2b7ba9`: `deploy/hydration-job/{main.ts,README.md}`, `lib/db/schema.sql`, `.github/workflows/hydrate-universe.yml`, and the `MCP_BACKEND_URL` callers
- Worktrees: `/private/tmp/nuwrrrld-portal-signals-slot2`, `/private/tmp/nuwrrrld-portal-portfolio-slot2`, `~/code/nuwrrrld-portal-market-brief`, `~/.codex/worktrees/industry-intel-worker/nuwrrrld-portal`, and `~/code/nuwrrrld-portal-todo1b2` (PR #292 head `6537d10`)
- `gh pr list` (2026-10-21): open PRs #292 (draft), #298, #300, #301, #302, and #304 (draft); #296 and #299 merged 2026-10-20
