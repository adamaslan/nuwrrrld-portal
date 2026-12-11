# GCP and NWF pipeline update — 2026-10-16

**Status:** working document. Complements `nwf-app-atlas-and-100-pain-points.md` (2026-10-07), which predates the new-slot work and the 2026-09-29 gcp3 audits. Where this doc and the atlas disagree, this doc reflects the 2026-10-16 checks in §2.

**Synthesized from:** `nwf-app-atlas-and-100-pain-points.md` (2026-10-07), `modal-pipeline-status.md` (2026-09-21), `gcp-remaining-surface.md` (2026-09-04), `wiki-portal/decision-afternoon-pipeline-cron-split.md` (PR #59, 2026-08-14), `gcp3/docs/wiki-gcp3/` scheduler and deployment pages (April–May 2026, stale), `homebase/docs/gcp-cost-audit-2026-09-29.html`, `homebase/docs/gcp3-scheduler-forensics-2026-09-29.html`, `homebase/docs/nwf-new-slot-state-2026-10-16.html`, `homebase/docs/global-nwf-todo-2026-10-08.md`.

**Verification:** read-only, run 2026-10-16. Checks covered the portal source tree (`app/api/pipeline/`, `.github/workflows/`, `lib/openrouter.ts`, `deploy/`), `gh` (workflows, PRs, issues), `gcloud` describe and list on the legacy project and the new-slot project, `modal app list`, and a `SELECT` on `pipeline_run_log` in the portal's Neon project. No writes were made. Not verified: Alpaca feed behavior, alert-policy delivery, Vercel crons, Secret Manager and Artifact Registry counts, application logs inside gcp3-backend.

Placeholders used: `<legacy-gcp-project>` (the gcp3 project), `<new-slot-project>` (the isolated NWF project), `<neon-project>` (the portal's Neon project).

---

## 1. Bottom line

- **Scheduling is split across four hosts.** GitHub Actions carries most NWF work (20 registered workflows in the portal repo). The legacy gcp3 project runs 8 enabled Cloud Scheduler jobs. Modal has 2 deployed apps. Vercel crons were not re-checked.
- **Much of the scheduled work runs, and a large share of it fails.** In the last 14 days, `hydrate-universe` logged 184 `fail`, 88 `ok`, and 32 `partial` runs. Its most recent failure is from 2026-10-16.
- **The `pipeline_run_log` status bug is live.** 25 rows in the last 14 days have a NULL status. The fix exists only as a remote branch, `origin/fix/pipeline-run-status`.
- **The afternoon pre-close workflow is still active but posts to four routes that do not exist.** The workflow comments say this is deliberate.
- **Cost step 1 is live.** `gcp3-backend` has no min-instance setting. The Cloud Scheduler retry cap recommended in the 2026-09-29 forensics report is not applied: all 8 jobs still show an unbounded retry window.
- **The new GCP slot is blocked on billing.** The isolated project exists and is ACTIVE, but billing is not linked. Its Terraform is on PR #292 (draft) and is not on `main`.

## 2. Feature verification

Verdicts: **Confirmed** (live or code evidence matches), **Partial** (some of the claim holds), **Contradicted** (evidence disagrees), **Unverified** (not checked in this pass).

| # | Feature | Claimed by | Evidence on 2026-10-16 | Verdict |
|---|---|---|---|---|
| 1 | GitHub Actions is the primary scheduler | atlas §6.1 | 20 workflows listed as active in `gh workflow list` (portal). `.github/workflows/` holds 15 files. The gap is unexplained. gcp3 has 2 workflows. | Confirmed (count differs) |
| 2 | Portal pipeline routes exist | atlas §2 | 6 route files under `app/api/pipeline/`: `paper-portfolios`, `followed-tickers`, `followed-tickers-select`, `followed-tickers-judge`, `precompute-ai`, `hydrate-universe`. | Confirmed |
| 3 | Afternoon pre-close pipeline runs | `decision-afternoon-pipeline-cron-split` | Workflow `Afternoon Pre-Close Pipeline` is active. It POSTs to `signals-refresh`, `council-run`, `theses-score`, and `council-validate-distribution`. None of those route files exists. | Contradicted (the calls hit missing routes) |
| 4 | `select-followed-tickers` route is unbuilt | workflow header comment | Route `followed-tickers-select` exists. The workflow header comment is stale. | Contradicted (route now exists) |
| 5 | Nightly universe hydration | atlas §6.1 | `hydrate-universe` in `pipeline_run_log`, last 14 days: 184 fail, 88 ok, 32 partial. Latest fail 2026-10-16 00:35 UTC. | Partial (runs; mostly fails) |
| 6 | Nightly AI precompute | atlas §6.1 | `precompute-ai`: 5 fail (latest 2026-10-16 04:24 UTC), 12 NULL status. | Partial (runs; fails) |
| 7 | Followed-tickers daily track | workflow list | `followed-tickers`: 5 fail (latest 2026-10-15), 6 NULL, 1 ok. | Partial |
| 8 | Judge followed tickers (weekly) | workflow list | `followed-tickers-judge`: 5 NULL, 1 `degraded` (2026-10-11). | Partial (no clean `ok`) |
| 9 | Monthly followed-tickers select | workflow list | `followed-tickers-select`: 2 NULL runs, latest 2026-10-04. | Unverified (no recent run) |
| 10 | `pipeline_run_log` status is written correctly | global TODO §1 | 25 NULL-status rows in 14 days across 4 pipelines. Fix is on `origin/fix/pipeline-run-status` only. | Confirmed (bug live) |
| 11 | OpenRouter treats 404 as skip, not break | global TODO §1 | `origin/main` `lib/openrouter.ts` has a helper that treats 402, 404, 429, and ≥500 as skip-worthy (around line 280), plus position-gated logic (around lines 495–510). The loop call sites were not read. A local `fix/chain-404-skip` branch has no PR. | Partial (helper on main; closure not confirmed) |
| 12 | Modal hosts the NWF apps | `modal-pipeline-status` | `modal app list`: `free-model-refresh` (deployed since 2026-07-14) and `nwf4` (deployed 2026-10-08). Portal `deploy/` also has `precompute-ai` and `universe-hydration`, which are not deployed. `nwf4` has no source in the portal repo. | Partial (2 deployed; 2 source-only) |
| 13 | Legacy gcp3 Cloud Scheduler has 8 jobs | forensics 2026-09-29 | 8 jobs ENABLED in `<legacy-gcp-project>`: `daily-analysis-job`, `gcp3-nightly-cache-purge`, `free-model-refresh-weekly`, `gcp3-eod-intraday-refresh`, `gcp3-premarket-warmup`, `gcp3-midday-intraday-refresh`, `gcp3-midday-yf-refresh`, `gcp3-ai-summary-refresh`. | Confirmed |
| 14 | Retry windows are capped | forensics finding 04 | All 8 jobs show `maxRetryDuration` 0s (unbounded), including `gcp3-midday-yf-refresh`, which the forensics said had an explicit `retryCount` cap. `retryCount` was not checked. | Contradicted (fix not applied) |
| 15 | `gcp3-backend` scales to zero | cost audit step 1 | `autoscaling.knative.dev/minScale` is unset on `gcp3-backend`. | Confirmed |
| 16 | Premarket warmup is safe after scale-to-zero | forensics finding 01 | No check made. Forensics expected a 73% failure rate and a worse margin. | Unverified (watch item) |
| 17 | Legacy project has no other always-on services | cost audit | 6 Cloud Run services listed. None shows a min-instance setting. | Confirmed (for min-instance) |
| 18 | New-slot project exists | new-slot state doc | `<new-slot-project>` lifecycle ACTIVE. | Confirmed |
| 19 | New-slot billing is linked | new-slot state doc | `billingEnabled` = False. | Confirmed (blocker still open) |
| 20 | New-slot Terraform exists | new-slot state doc | Not on `main`. Lives on PR #292 (`infra/nwf-new-slot-terraform`, draft). Contents not reviewed here. | Partial (on branch only) |
| 21 | Open `pipeline-failure` issues | global TODO §1 | 20 open (the TODO said 65). | Changed (count dropped) |
| 22 | Signal freshness check | atlas | `signal-freshness-check.yml` exists and is active. Last run not checked. | Partial |
| 23 | Three monitoring alert policies on scheduler failures | forensics finding 05 | Not re-checked. | Unverified |
| 24 | Alpaca-first market data | market-data rule | PR #290 (`feat/alpaca-primary-pipeline`) is open. Main-branch behavior not checked in this pass. | Unverified |
| 25 | Cost steps 4–6 (secret versions, lifecycle, budget alarm) | cost audit | Not checked. | Unverified |
| 26 | gcp3 wiki scheduler page (5 jobs, Gemini era) | gcp3 wiki | Superseded by the 8-job state in row 13. | Contradicted (stale) |

## 3. Changes since the 2026-10-07 atlas

- **Modal:** the atlas said 1 of 6 deployed. The check now shows 2 deployed, including `nwf4`, which was created after the atlas.
- **GHA count:** the atlas's file count and today's `gh` count (20 registered vs 15 files) disagree. Treat as unresolved.
- **Run log:** the atlas did not cover the NULL-status bug. It is confirmed in data.
- **Issue backlog:** 65 open `pipeline-failure` issues (2026-10-08 TODO) is now 20.
- **Afternoon routes:** the 2026-08-14 decision said the four routes were planned. They are still missing.
- **gcp3 scheduler:** the atlas census (2026-09-04) reported 0 of 3 market-clock jobs deployed. Today's 8 jobs are gcp3 jobs in the legacy project, a different set. The atlas's three names were not re-checked.

## 4. Open items, in priority order

1. **Link billing to the new-slot project.** It is blocked on the account's project quota. The owner must free a slot or use another account. Check:
   ```bash
   gcloud billing projects describe <new-slot-project> --format="value(billingEnabled)"
   ```
   Expect `True` after linking. Today: `False`.

2. **Decide the afternoon workflow.** It is active and calls four missing routes. Either build the routes or disable the schedule. This is an owner decision. Check the routes:
   ```bash
   cd ~/code/nuwrrrld-portal && ls app/api/pipeline/
   ```
   Expect `signals-refresh`, `council-run`, `theses-score`, and `council-validate-distribution` to appear. Today they do not.

3. **Investigate the `hydrate-universe` failure rate.** 184 fails in 14 days, latest 2026-10-16. Pull recent runs:
   ```bash
   cd ~/code/nuwrrrld-portal && gh run list --workflow "Nightly universe hydration" --limit 10
   ```

4. **Merge or retire the run-status fix.** `origin/fix/pipeline-run-status` is unmerged. The NULL-status rows will keep appearing until it lands. Owner decision.

5. **Apply the retry cap** (forensics finding 04). Confirm the current value first:
   ```bash
   gcloud scheduler jobs describe gcp3-midday-yf-refresh --project=<legacy-gcp-project> --location=us-central1 --format="value(retryConfig.maxRetryDuration)"
   ```
   Expect `0s` today. The fix is a change to live scheduler config. Get owner confirmation first.

6. **Watch `gcp3-premarket-warmup`.** Its margin shrank when min-instances went to zero. If its failure rate climbs past 73%, the forensics report recommends moving it to a Cloud Run Job, not reverting the cost change.

7. **Resolve the `fix/chain-404-skip` branch.** It is local-only. Confirm whether the `main` helper covers the bug, then delete or merge the branch.

8. **Review PRs #290, #291, and #292.** #292 is the new-slot Terraform (draft). #291 is the shadow credential preflight on Cloud Run. #290 is the Alpaca-first signals pipeline. None has been reviewed in this pass.

9. **Stale docs to archive.** The gcp3 scheduler and deployment wiki pages describe the April–May Gemini-era setup. Archive per the repo rule (`docs/archive/`) rather than editing in place.

## 5. Re-run the checks

```bash
cd ~/code/nuwrrrld-portal
find app/api/pipeline -name 'route.ts'
gh workflow list
gh pr list --state open --json number,title,headRefName
gh issue list --label pipeline-failure --state open --limit 200 --json number -q 'length'
modal app list
gcloud scheduler jobs list --project=<legacy-gcp-project> --location=us-central1 --format="table(name.basename(),schedule,state)"
gcloud run services describe gcp3-backend --project=<legacy-gcp-project> --region=us-central1 --format="value(spec.template.metadata.annotations['autoscaling.knative.dev/minScale'])"
gcloud billing projects describe <new-slot-project> --format="value(billingEnabled)"
```

The Neon query used for §2 rows 5–10 was a read-only `SELECT pipeline, status, count(*), max(run_at) FROM pipeline_run_log WHERE run_at > now() - interval '14 days' GROUP BY pipeline, status` against `<neon-project>`.
