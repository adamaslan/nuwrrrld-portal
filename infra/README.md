# NWF new-pipeline GCP deployment

The [architecture](../docs/nwf-new-slot-terraform.md) calls for a parallel
slot. The owner chose the existing billed `ttb-lang1` project on 2026-10-16
after a dedicated project's billing link hit quota. `slots/new-pipeline` is
the Terraform root for separately named slot identity, image, artifact, and
empty credential containers in `ttb-lang1`. It also defines the slot 2
hydration Cloud Run job, its scheduler and monitoring, but those are gated
off until a tested image digest and pinned secret versions are supplied. It does
not manage existing `gcp3-backend` resources, publish data, change slot 1
schedules, or route production traffic. This is resource-level separation,
not project-level isolation.

## Verified local connections (2026-10-15)

- The current `gcp3-backend` Cloud Run service is in `ttb-lang1`.
- `gcp3/backend/cloudbuild.yaml` builds that service in the existing
  `cloud-run-source-deploy` Artifact Registry repository. This root does not
  import or change either resource.
- This portal already has `ALPACA_API_KEY`, `ALPACA_API_SECRET`, and
  `OPENROUTER_API_KEY` in its local environment and GitHub Actions secrets.
  Values were not printed during inventory or sync. The runtime maps
  `ALPACA_API_SECRET` to its own Secret Manager container; it never assumes
  the proposed `ALPACA_SECRET_KEY` name exists. Secret containers follow the
  env var names: `nwf-new-alpaca-api-key`, `nwf-new-alpaca-api-secret`,
  `nwf-hydration-openrouter-api-key` and the matching `nwf-shadow-*` names,
  all in `ttb-lang1` but with separate access bindings. The `core` slot
  gets only the two Alpaca containers.
- The live backend references an `OPENROUTER_API_KEY` Secret Manager secret.
  The Terraform root declares distinct empty `nwf-hydration-*` and
  `nwf-core-*` containers in `ttb-lang1`. The temporary shadow deployment uses `nwf-shadow-*`
  containers in that project, with versions copied from
  the portal's local environment via `sync-shadow-secrets.mjs` with the
  explicit `shadow` slot argument.

## Cloud deployment status

The dedicated project `nwf-new-pipeline-20261015` was created but billing
linkage failed because the available billing account reached its project
quota. It is not the deployment target. No Terraform was applied there.
The current target `ttb-lang1` is billed. Its existing Artifact Registry,
Secret Manager, IAM, and Storage APIs are enabled; Terraform enables
`sts.googleapis.com` for GitHub Workload Identity Federation (applied) and
proposes `run.googleapis.com`, `cloudscheduler.googleapis.com` and
`monitoring.googleapis.com` for the hydration job and alerts.

For an immediate cloud proof, a separate Artifact Registry repository,
service account, three Secret Manager secrets, and a manual Cloud Run Job
were created in `ttb-lang1`. The image came from
[portal PR #291](https://github.com/adamaslan/nuwrrrld-portal/pull/291) and was deployed by immutable digest.
Execution `nwf-shadow-preflight-w85gh` finished successfully with sanitized
`alpaca=ok openrouter=ok` status. The job has no schedule and writes no NWF
data. It is a credential and deployment smoke check; the new slot still needs
its Terraform foundation and runtime in the same project.

### Shadow resources in `ttb-lang1` (temporary, not in Terraform)

These were created by hand inside the **current production project** and are
not managed by this Terraform root. They hold copies of the Alpaca and
OpenRouter credentials. Keep them until the new slot has a replacement
preflight in the same project; teardown still requires separate approval:

| Resource | Name |
|---|---|
| Cloud Run Job | `nwf-shadow-preflight` |
| Artifact Registry repository | the separate shadow repository created for the job |
| Service account | the shadow runtime service account |
| Secrets | `nwf-shadow-alpaca-api-key`, `nwf-shadow-alpaca-api-secret`, `nwf-shadow-openrouter-api-key` |

Inventory (read-only; expect the rows above and nothing else with `nwf-shadow`):

```bash
gcloud run jobs list --project=ttb-lang1 --filter='metadata.name~nwf-shadow' --format='value(metadata.name)'
gcloud secrets list --project=ttb-lang1 --filter='name~nwf-shadow' --format='value(name)'
gcloud artifacts repositories list --project=ttb-lang1 --filter='name~nwf' --format='value(name)'
gcloud iam service-accounts list --project=ttb-lang1 --filter='email~nwf' --format='value(email)'
```

Teardown is destructive (the secrets lose their only copy in that project;
the source of truth stays in the portal env). Run it only after confirming the
inventory above, and with the owner's go-ahead:

```bash
gcloud run jobs delete nwf-shadow-preflight --project=ttb-lang1 --region=us-central1 --quiet
for s in nwf-shadow-alpaca-api-key nwf-shadow-alpaca-api-secret nwf-shadow-openrouter-api-key; do
  gcloud secrets delete "$s" --project=ttb-lang1 --quiet
done
```

Then delete the shadow Artifact Registry repo and service account found by the
inventory. `sync-shadow-secrets.mjs` leaves a secret that already has an
enabled version unchanged, so a rotated key is not copied; add a new version
by hand to rotate.

After the new slot's Terraform foundation is applied, populate its
empty secret containers with Node.js 20.12 or newer:

```bash
node infra/sync-shadow-secrets.mjs .env.local ttb-lang1 hydration
node infra/sync-shadow-secrets.mjs .env.local ttb-lang1 core
```

Sync populates only the provider credentials. The hydration job also needs
`nwf-hydration-source-database-url` (a read-only Neon role),
`nwf-hydration-hydration-push-secret` and `nwf-hydration-cockroach-database-url`
(a writer for the `nwf_backup` database only). Before setting
`hydration_image_digest`, add each one from the clipboard so it is never printed:

```bash
pbpaste | gcloud secrets versions add SECRET_NAME --project=ttb-lang1 --data-file=-
```

Record an enabled version number (not `latest`) for each of the five secrets:

```bash
for s in alpaca-api-key alpaca-api-secret source-database-url hydration-push-secret cockroach-database-url; do
  printf '%s=' "$s"
  gcloud secrets versions list "nwf-hydration-$s" --project=ttb-lang1 --filter='state=ENABLED' --format='value(name)' | head -1 | sed 's#.*/##'
done
```

Copy the five numbers into `hydration_secret_versions` in the ignored
`terraform.tfvars`, then set `hydration_secrets_ready = true` alongside the
image digest.

The push credential is the job's own: a new random value, set as
`HYDRATION_PUSH_SECRET` on the portal and in
`nwf-hydration-hydration-push-secret`. It opens only `hydrate-universe` (GET,
POST), `daily-bars`, `engine-run` (shadow) and `engine-label`. Deploy the
portal with it first; until then the job stops before writing anything. Never
reuse `PORTAL_PUSH_SECRET`, which also signs account-erasure tokens. The old
`nwf-hydration-portal-push-secret` still holds that value: disable its version
after the apply.

```bash
S="$(openssl rand -hex 32)"
printf '%s' "$S" | vercel env add HYDRATION_PUSH_SECRET production
printf '%s' "$S" | gcloud secrets versions add nwf-hydration-hydration-push-secret --project=ttb-lang1 --data-file=-
unset S
```

The secret container must exist before a version can be added: on the first
apply, target it, with `hydration_push_secret = ""` in the tfvars. Fill in the
version before any untargeted plan: while it is empty Terraform plans to
**remove** the existing `nwf-hydration` job and its schedules. Target it with
`terraform apply -target='google_secret_manager_secret.slot["hydration/hydration_push_secret"]'`.

`nwf-backup` copies Neon to CockroachDB at 17:30 New York whether or not
hydration ran. Enable it with `backup_live = true`; it needs no cutover.

Keep `hydration_live = false` and `hydration_schedules_active = false` for the
first manual dry run. Verify the image digest, intended market session, coverage,
and zero writes. Enable `hydration_live` separately for a manual write canary
with all schedules paused, outside the old writer's execution window. Verify
Neon and backup readback. When ready for cutover, set `HYDRATION_HOST=cloud-run`
to fence both automatic GitHub workflows, confirm no old run is in progress, then
set `hydration_schedules_active = true`. Schedules are 9:50, 12:20 and 16:20
New York on exchange weekdays. On rollback, pause schedules, stop Cloud Run
writes, then restore the GitHub variable. Do not overlap writers.

The script requires an explicit slot, checks for existing enabled versions,
and does not print credential values. It writes only the secrets each slot
declares: `hydration` gets three, `core` gets the two Alpaca values. All
slots use `ttb-lang1` but distinct
secret names. The temporary shadow slot uses `ttb-lang1 shadow`. Do not run either command before its
secret containers exist.

## Deployable foundation

1. Use the existing billed `ttb-lang1` project, as enforced by the Terraform
   project guard. Record it in a local, ignored `terraform.tfvars` based on
   `terraform.tfvars.example`. Do not target a different project without a
   reviewed code change.
2. Use the pre-existing `nwf-tfstate-ttb-lang1-new-pipeline` GCS state bucket,
   created on 2026-10-17 with uniform bucket-level access, public access
   prevention, and versioning. Verify these controls before each plan. Put its
   name in a local, ignored `backend.hcl` based on `backend.hcl.example`; keep
   the `nwf/new-pipeline/terraform` prefix distinct from every other state.
3. Confirm the trusted GitHub repository and owner numeric IDs, default
   branch, region, bucket name, project APIs, permissions, and billing. Five
   required APIs are already enabled; the applied state added STS, and the pending plan adds Run, Scheduler and Monitoring.
4. From `infra/slots/new-pipeline`, run:

   ```bash
   terraform fmt -check -recursive ../../
   terraform init -backend-config=backend.hcl -input=false
   terraform validate
   terraform plan -input=false -out=phase1.tfplan
   terraform show phase1.tfplan
   ```

   The foundation was applied on 2026-10-17. The current pending plan
   (2026-10-24) has 10 creates, 0 changes, and 0 destroys, all in
   `ttb-lang1`. Earlier plans (17 creates single-slot, 30 two-slot) are
   historical. Review the whole saved plan for deletion, replacement, IAM
   scope, and project identity before an authorized `terraform apply
   phase1.tfplan`. The backend uses state locking and bucket versioning for
   recovery. Never commit state, plans, backend configuration, or populated
   tfvars.

The foundation grants GitHub's trusted numeric repository ID on the chosen
branch permission to impersonate only that slot's deploy service account. Each
deploy service account can write only its slot's image repository. Each
runtime identity can read only its own slot's secret containers: seven for
`hydration` (Alpaca key and secret, OpenRouter key, the source, hydration and
CockroachDB database URLs, and the hydration push secret; five of them are
injected into the job), two for `core`. The backup identity can read only the
source and CockroachDB URLs. No identity receives a
role on an existing `gcp3-backend` resource. All grants are within the shared
project and apply to newly named resources. Project administrators and shared
quotas remain common to both slots. The hydration job and its three schedulers
are created only when `hydration_image_digest`, `hydration_secrets_ready`, and
all five pinned secret versions are set. `nwf-backup` needs only the image and
its two database versions.
Terraform creates alert email notification channels, but this PR does not
create alert policies or a watchdog. Firestore and the remaining slot 2
features are not yet connected.

The new image repository has immutable tags. Builds must use a unique tag for
each image, and deployments must pin the tested digest. The hydration job
uses `hydration_image_name` (default `hydration-worker`) between the repository
URI and digest to form the full Cloud Run image reference. Set it to the name
used when pushing the image. Its cleanup policy is
in dry-run mode: it retains the two newest versions per package and proposes
deleting untagged versions older than one day. Review the dry-run findings
before allowing deletion; tagged historical images are outside that delete
rule. The artifact bucket and credential containers retain `prevent_destroy`;
rollback needs an explicit reviewed Terraform change before removing them.

## Local checks already run

`terraform init -backend=false`, `terraform validate`, and
`terraform fmt -check -recursive infra` succeeded with Terraform 1.5.7 and
Google provider 7.46.1. This checks configuration shape only; it does not
verify a cloud plan, provider permissions, or application behavior.

## Health-check addendum - November 9, 2026

The [NWF health baseline, homebase #82](https://github.com/adamaslan/homebase/pull/82) records a 13:12 ET production `/api/health` response with HTTP 200, overall ok and six dependency fields ok. This is reachability/configuration and newest-card-date evidence, not a successful hydration job, model completion, billing E2E, per-ticker coverage, backup restore or alert-delivery proof. The response may be cached for 60 seconds; degraded JSON still returns HTTP 200.

Owner clarification on November 9: #309 is unapplied. Treat older apply/foundation statements above as dated historical claims, not current cloud inventory or permission. No real plan refresh, state mutation, IAM grant, secret operation or infrastructure apply was performed for the health work. Eleven isolated mocked-provider plan tests passed, exercising default-off and missing-prerequisite gates, full-input job/scheduler counts, wrong-project refusal and pinned-version validation. These do not prove current cloud permissions, enabled secrets, quota, image startup or deployed state.

[Homebase #57](https://github.com/adamaslan/homebase/pull/57) stays status/tracking; [#81](https://github.com/adamaslan/homebase/pull/81) is the calendar/run-ledger/cutover design proposal. Inventory actual triggers and writers before enabling another scheduler or Modal adapter. Keep this as the single implementation PR; merging code does not authorize applying it. Inspect convenience-command effects: local-check and nulogdash can include schema/data writes and are not automatically read-only checks.

<!-- model-stamp: Claude Opus 5.6 (claude-opus-5-6) | session 01Sh4FFX | 2026-12-23 | editor -->
