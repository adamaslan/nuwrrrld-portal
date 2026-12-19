you # NuWrrrld Financial TODO shortlist and slot cutover checklist

Reviewed **2026-10-20**. This shortlist separates documents with the newest dated evidence from documents with the broadest actionable coverage. “Up to date” means the document itself contains the newest explicit status/snapshot date found in this repository scan; it does not guarantee the underlying claims were re-verified today.

## Live verification added 2026-10-20

**Decision: slot 2 is not yet proven ready for cutover, and slot 1 is not proven safe to archive.** Production is reachable. That is different from proving fresh pipeline data, working authenticated journeys, or the database branch used by the deployed readers.

The checks below were made around **17:57–18:02 America/New_York**, using the public browser, read-only Vercel CLI, GitHub PR metadata, and current Vercel documentation. No infrastructure, deployments, credentials, schedules, or data were changed. This document is the requested in-place update; unrelated checkout changes are outside its scope.

| Evidence | Status | Observation and implication |
| --- | --- | --- |
| Production homepage | VERIFIED | `GET https://financial.nuwrrrld.com/` returned HTTP 200 from Vercel. The browser rendered the council landing page. This is availability evidence, not pipeline acceptance. |
| Production deployment | VERIFIED | `vercel inspect https://financial.nuwrrrld.com` returned **Ready / Production**, created **2026-10-19 22:34:45 EDT**, with the financial domain assigned. Preserve this deployment while collecting rollback evidence; re-resolve the alias before any cleanup because its target can change. |
| Public data sample | VERIFIED | The page explicitly labels its market snapshot illustrative. The stored MOO commentary says bars dated **2026-10-14**, HOLD, score 0, and says it is not an AI council deliberation. This six-calendar-day-old sample does not prove that all production data is stale, but cannot validate slot 2 freshness. |
| Public counters | VERIFIED symptom | The browser accessibility tree showed **0 analysts, 0 stored signal checks, 0 stocks** in the metrics section, while surrounding copy promises six analysts. Investigate rendering/animation and backing counts separately before attributing this to a failed pipeline. |
| NWF sign-in | VERIFIED boundary | `/sign-in` rendered Clerk sign-in controls in the in-app browser. Follow-up inspection of the user's Brave session at **18:08 EDT** confirmed an authenticated `/dashboard`; see the finding below. Other authenticated product routes still need inspection. |
| Authenticated Brave dashboard | VERIFIED symptom | At **18:08 EDT**, `/dashboard` rendered a signed-in greeting, Pro access, top-mover links, and links to signals, Nu AI, Hold/Fold, portfolio, followed tickers and paper portfolios. It also displayed: **“Some features may be unavailable right now. Affected: market data, signal cards.”** This confirms a user-visible degraded-state warning. It does not establish which dependency failed, whether the warning is current or cached, or which pipeline slot served the page. |
| Slot 2 PRs | VERIFIED | Portal [#292](https://github.com/adamaslan/nuwrrrld-portal/pull/292) (Terraform) and [#296](https://github.com/adamaslan/nuwrrrld-portal/pull/296) (hydration) were both **open drafts**. #292 head was `6537d1081e91666de4896d9064932ee3348dfaa4`. An open PR alone does not establish whether someone applied its infrastructure manually. |
| Cloud apply / worker / DB branch | NOT CHECKED live | The [consolidated queue](nwf-consolidated-todo-2026-10-20.md) reports a saved plan, no apply, and unresolved runtime dependencies. Treat that as historical evidence until matched to the actual cloud inventory and run logs. |
| Vercel retained deployments | VERIFIED partial inventory | The first CLI page contained **20 Ready deployments: 4 production and 16 preview**, spanning roughly four days, with another page available. This is a lower bound, not the full count or storage size. Age alone does not make a deployment disposable. |
| Vercel plan, storage and exceeded quota | BLOCKED | The [team Usage page](https://vercel.com/adam-aslans-projects/~/usage) redirected to login. CLI deployment inspection worked, but did not establish the billing plan, usage totals, or quota error. **No free-tier exhaustion was confirmed.** |

Coverage limits: public desktop browser, one homepage HTTP sample, and a read-only accessibility inspection of the authenticated Brave dashboard. No deeper authenticated journeys, mobile-layout, native-mobile, load, or field-performance audit. Brave was visible through desktop inspection but absent from the connected-browser inventory; Actionbook also reported no online sessions. The visible “Codex for Chrome ChatGPT Sidebar” panel showed shortcuts/prompts and did not establish a browser-control connection to this chat. The extended homebase production-audit guide was unavailable at its expected local path. No AI-generation request or job trigger was used. Do not describe this as a full production pass.

**Immediate production follow-up:** trace the dashboard's market-data/signal-card warning to its health response and sampled source timestamps. Record observation time, last successful producer run, missing/failed dependency, and the reader's slot. Verify signals and portfolio pages under the existing authenticated session. Acceptance requires fresh expected-session data and an accurate warning/recovery state; do not merely hide the banner or infer a Vercel quota failure from it.

## Concrete execution order: slot 2 running, then slot 1 archived

Here, **slot 1** means the existing pipeline writers, readers, schedules and dependencies; **slot 2** means the isolated replacement pipeline and its data path. These are not synonymous with old and new Vercel deployments. Keep the current portal deployment unless a verified replacement serves its users.

The owners below are proposed responsibilities, not recorded assignments. Every checkbox stays open until its acceptance evidence is attached. Mirror completion into [the canonical TODO](../TODO.md) and the existing T01–T04 / S01–S04 items in [the consolidated queue](nwf-consolidated-todo-2026-10-20.md); avoid maintaining three conflicting completion states.

| Order / proposed owner | Concrete change or action | Required evidence before advancing |
| --- | --- | --- |
| 1 · Infra owner · T01/T02 | Finish independent review of #292; confirm the later `ttb-lang1` target recorded in the consolidated queue rather than assuming the older dedicated-project design. Generate a fresh saved plan against the exact reviewed commit and state. Resolve IAM, isolation, state recovery and cost findings. Obtain owner approval of that exact plan before apply. | Reviewed SHA, sanitized plan counts, target/slot names, approval, apply result and matching resource inventory. The historical **17 creates / 0 changes / 0 destroys** is not a current plan. |
| 2 · Backend owner · T03 | Finish #296 runtime wiring: branch-scoped Neon access, approved schema, image delivery, runtime credentials, and the shared Alpaca/DynamoDB budget dependency. Record secret **references only**, never values. Begin with scheduling disabled. | Deployed image digest and configuration revision; safe branch identity proof; dependency checks; proof no slot 1 writes occurred. Auth, rate-budget and DB/schema changes follow the project's judgment-tier and human-review rules. |
| 3 · Backend + data owner · T03/P01 | Execute one explicitly authorized, bounded slot 2 hydration run. Record the configured symbol universe, expected session/bar date, successes, missing symbols, failures and duration. Test a rerun for duplicate/side-effect safety. | Run ID, terminal status, expected/actual coverage, data timestamps and isolated write evidence. A successful process exit with incomplete coverage fails this gate unless exclusions are explicitly accepted. |
| 4 · Observability owner · P03/P04 | Make slot 2 health evaluate outputs as well as process status. Define freshness deadlines per feed and market calendar; record last successful run, missing-run detection and partial-coverage thresholds. Exercise failure and recovery in the isolated environment. | Alert and recovery evidence, truthful terminal statuses, and an operator view that identifies the slot being measured. No NULL/ambiguous success status for the acceptance run. |
| 5 · Portal + mobile owners · S01/S02 | Merge/release the selected slot 2 readers for signals, market brief, portfolio health and industry intelligence. Record the reader commit and data source per consumer. Exercise empty, stale, partial and upstream-failure behavior. | Authenticated deployed smoke results for portal **and mobile**, with route, role, sample ticker, data timestamp and branch/source evidence. Landing-page 200 and local worktrees do not satisfy this gate. |
| 6 · Data/product owner · S03 | Account for followed tickers, paper books, arena, nightly/shadow writers and track-record production. Decide which histories move and which remain an archived read source. Classify feedback and broker dependencies under their owning app. | One inventory row per reader/writer/scheduler, with replacement or explicit retirement decision; preserved history counts and reconciliation; no unowned legacy consumer. |
| 7 · Release owner · S04 | Choose the promotion strategy explicitly. The task board's scoped table-copy/snapshot approach is a proposal, not an approved decision. Rehearse restoring both application routing and compatible data. Plan how old/new writers avoid collision during the transition. | Named rollback deployment, tested data restore, configuration references, rollback triggers, operator and commands. A Vercel rollback alone does not restore database state. |
| 8 · Release + operations owners | Promote only after gates 1–7 pass. Proposed minimum soak: **two consecutive full market sessions**, including open/close/nightly schedules, plus evidence for any less-frequent job not exercised in that window. Ratify this proposed threshold before execution. | Freshness and coverage remain within agreed thresholds; no duplicate writes or unexpected external side effects; portal/mobile acceptance and rollback remain valid. |
| 9 · Operations owner · slot 1 retirement | Prepare the archive manifest and restore test first. After explicit approval of each named stop/disable, stop old schedules and writers in dependency order; verify that their next expected execution windows produce no old writes and that slot 2 continues normally. | Timestamped disable evidence, zero legacy writes/traffic over the relevant schedule windows, no remaining callers, intact archive and working restore instructions. Weekly jobs require weekly-window evidence or a documented equivalent check. |
| 10 · Repository + infrastructure owners | Move obsolete docs to `docs/archive/` and code/config to `file-archive/`, with dated reason and index links. Separately decide retention of cloud images, snapshots, resources and Vercel outputs. Only remove an approved cloud resource after its recoverable archive and dependencies are verified. | Archive manifest links source SHA, config references, schema/data backup, restore test, retention period, access owner and each retired resource. “Fully archived” means no live dependency or active writer remains; retained backups are intentional. |

### Slot 1 retirement manifest to fill before stopping anything

Create one row for every GitHub Actions schedule, GCP Scheduler/Run job or service, Modal schedule, Vercel cron, manual trigger/deploy hook, portal/mobile consumer, fallback reader and shared resource. Include postponed slot 3 resources in cost accounting without assuming they belong to slot 1.

| Resource / caller | Owner | Slot / data target | Schedule + timezone | Last run/write | Replacement | Shared dependency? | Backup + restore proof | Approval / disabled at |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Inventory pending | Unassigned | Unverified | Unverified | Unverified | Unverified | Unverified | Required | Not approved |

**Do not stop a shared dependency just because one caller has migrated.** Preserve credentials through the approved secret store and record references in the manifest; do not rely on a running process as the only recoverable credential source. Database deletion is not required to establish a retired, archived slot.

## Vercel free-tier investigation and optional deployment cleanup

**Recommendation now: investigate usage, do not bulk-delete.** There is confirmed deployment accumulation but no confirmed quota violation. Deleting Vercel previews neither activates slot 2 nor retires GCP/Modal/GitHub writers.

Vercel's [September 16, 2026 announcement](https://vercel.com/changelog/hobby-projects-now-retain-fewer-deployments-to-free-up-storage) says Hobby teams receive 10 GB of Deployment Storage and excess storage can block new deployments. It also describes more aggressive cleanup when over the limit. Confirm this team's actual plan and allowance before applying Hobby assumptions.

The [storage documentation](https://vercel.com/docs/deployment-storage) distinguishes **Deployment Storage** (outputs/assets) from **Functions Storage** (function bundles). Inspect both. Removing deployments may reduce retained storage; it is not evidence that already-consumed build time, requests, compute or transfer quotas have reset.

- [ ] **V01 — Identify the actual constraint.** In [Vercel Usage](https://vercel.com/adam-aslans-projects/~/usage), record plan, selected date range, both storage metrics, project contributions, and the exact quota/error message and reset time if present. **Done:** a measured limiting metric, or explicit evidence that no limit is exceeded.
- [ ] **V02 — Finish the inventory.** Page through `vercel ls nuwrrrld-portal`, following the returned `--next` cursor. For each candidate record its deployment URL/ID in the private operations manifest, environment, commit/PR, aliases, status, measured size if available, and keep/delete reason. **Done:** full inventory reconciled with current production and approved rollback targets. The 20 rows observed here are only page one.
- [ ] **V03 — Build a keep list before a delete list.** Keep current production, a tested compatible rollback, active slot 2 review/acceptance builds, aliased deployments and any output needed for an incident/audit or reproducible recovery. Inspect the previous production builds rather than assuming they are good rollback targets. **Done:** every proposed deletion has no live caller and is unnecessary for the migration/rollback window.
- [ ] **V04 — Archive evidence and request exact approval.** Preserve source SHA, build/runtime configuration references, necessary logs and recovery instructions in the approved archive. Source alone does not recreate a deployment when secrets, dependencies or data have changed. Present the exact proposed deployment list, expected storage benefit and lost rollback capability. **Done:** explicit user confirmation for those deployments; no blanket deletion by age, project name or shell wildcard.
- [ ] **V05 — Delete only the approved individual deployments, then measure.** Use the dashboard's per-deployment action and inspect its recovery warning. Distinguish a recoverable deletion from permanent purge; do not promise immediate reclamation. Recheck production availability, retained rollback, and the same Usage metrics/date range after refresh. **Done:** measured storage change and no impact on retained consumers. No deletion is authorized by this checklist alone.
- [ ] **V06 — Prevent recurrence.** Review project Settings → Security → Deployment Retention Policy against the migration and incident-recovery windows. Propose shorter retention for disposable previews/errors, preserve required release history, and reduce unnecessary preview rebuilds. If new outputs remain oversized, inspect build resources and test any tracing/bundle changes before deploying. **Done:** approved retention policy and measured trend, using [Vercel's optimization procedure](https://vercel.com/docs/deployment-storage/optimize).

The [current retention policy](https://vercel.com/docs/deployment-retention) defaults Hobby deployments to 30 days, with exceptions including the last three deployments, last three Ready production deployments, current production aliases and active-branch previews. Successfully built deployments marked deleted generally have a 30-day recovery period; unsuccessful ones may be collected earlier. These exceptions mean a shorter policy does not automatically remove every old deployment. Confirm the actual deletion mechanism's recovery behavior before executing it.

Before any destructive stop/delete, follow the repository's required warning and wait for confirmation:

> ⚠️ **This will [name the exact deployments, schedules, processes or resources and what is lost]. This cannot be undone without [verified recovery path, or “no recovery path”]. Do you want to proceed?**

### Read-only commands for the next verification

```bash
# Expected: current alias target, Ready status, production environment.
vercel inspect https://financial.nuwrrrld.com

# Expected: deployment inventory; follow the returned pagination cursor.
vercel ls nuwrrrld-portal

# Expected: current review heads/status, not proof of deployment or apply.
gh pr view 292 --repo adamaslan/nuwrrrld-portal --json state,isDraft,headRefOid,mergedAt,url
gh pr view 296 --repo adamaslan/nuwrrrld-portal --json state,isDraft,headRefOid,mergedAt,url
```

No apply, production switch, scheduler disable or deployment deletion was performed during this document verification.

## Corrections to the original shortlist

- Add [the October 20 consolidated TODO](nwf-consolidated-todo-2026-10-20.md) as the operational entry point for this cutover. Its T/P/S identifiers make ownership and acceptance easier to track; it is a synthesis, not independent runtime proof.
- The two five-item lists below are the **original selection**, not a fresh exhaustive ranking. They contain seven distinct documents, and omit the later October 20 consolidated queue.
- Keep the October 16 pipeline audit and October 8 run report as dated evidence. Do not carry their failure counts, applied state or scheduler status forward as if re-measured today.
- Resolve the October 19 task board's conflicting active-scope references (sections 2/4 versus section 10) before assigning the next unit. Use the dependency order above for the cutover, rather than a document's date alone.

## Original five most up to date

1. [`docs/changelog/nwf-codex-session-and-task-board-2026-10-19.html`](changelog/nwf-codex-session-and-task-board-2026-10-19.html) — **2026-10-19.** Newest NWF task-board snapshot found. Summarizes feature migration, open portal PRs, current worktree, and production cutover gates. HTML snapshot, not the canonical task queue.
2. [`docs/gcp-pipeline-update-2026-10-16.md`](gcp-pipeline-update-2026-10-16.md) — **2026-10-16.** Recent verification of pipeline/workflow health, deployment state, issues, and next actions. Strongest current pipeline-status evidence; includes explicit verification limits.
3. [`TODO.md`](../TODO.md) — **Last reconciled 2026-10-11.** Repository's canonical active TODO index, with priority queue, linked source docs, and issue rollup. Its reconciliation date is older than the two snapshots above, so refresh its queue against them before treating it as fully current.
4. [`docs/nwf4-backfill-and-confluence-roadmap.md`](nwf4-backfill-and-confluence-roadmap.md) — **Written 2026-10-10.** Detailed NWF4 remaining-work roadmap grounded in code and prior live-run evidence; clearly warns that it is a roadmap, not implementation.
5. [`docs/session-summary-2026-10-08-nwf4-jobs.md`](session-summary-2026-10-08-nwf4-jobs.md) — **2026-10-08.** Records actual NWF4 live-run results and outstanding follow-ups. Best run evidence in this shortlist, but a dated session record rather than a current backlog.

## Original five most comprehensive

1. [`TODO.md`](../TODO.md) — Broadest cross-project active queue: production/pipeline health, release blockers, product engineering work, and linked detailed sources. This is the best starting point for what to do next.
2. [`docs/manual-setup-todo.md`](manual-setup-todo.md) — Broad inventory of human-only external setup and decision gates (dashboards, secrets, production configuration). Its detailed status notes extend through 2026-09-14; verify current state before acting on older entries.
3. [`docs/gcp-pipeline-update-2026-10-16.md`](gcp-pipeline-update-2026-10-16.md) — Most comprehensive recent pipeline audit: compares claimed features with code/runtime evidence, records health and deployment gaps, and gives prioritized next checks.
4. [`docs/nwf4-backfill-and-confluence-roadmap.md`](nwf4-backfill-and-confluence-roadmap.md) — Most detailed NWF4-specific roadmap, including state corrections, phased work, dependencies, and links to the design and live-run evidence.
5. [`docs/nwf-app-atlas-and-100-pain-points.md`](nwf-app-atlas-and-100-pain-points.md) — Broad NWF application/system atlas and pain-point inventory. Useful for wide discovery and context; it predates the 2026-10-16 pipeline update, which should take precedence on overlapping pipeline status.

## Use them together

Start with `TODO.md` for the repo-wide queue. Use the 2026-10-19 task-board snapshot and 2026-10-16 pipeline update to refresh its older status; then open the linked detailed plan for the chosen work item. For NWF4, use the roadmap for remaining work and the session summary for measured run evidence. Treat older TODO files as historical where the canonical index says they are completed history.

## Selection notes

- Recency is ranked by explicit date in the document, not filesystem modification time, because many files are untracked or locally edited and mtime does not establish factual freshness.
- Comprehensiveness is about breadth and actionable context, not file length or unchecked-box count.
- This remains a docs-only change. This file now includes measured public/deployment evidence and proposed acceptance gates; no other TODO status or source document was changed by this verification.
