# New pipeline shadow rollout — 2026-10-15

The `new-pipeline` canary runs beside the current NWF pipeline. It reads Alpaca market data and OpenRouter analysis, writes only a sanitized outcome in an isolated Google Cloud Storage bucket, and leaves portal caches, Firestore, production traffic, and orders untouched. This implementation has not been deployed.

## Phase 1 — isolated outcome contract

`tools/new-pipeline/` owns the canary CLI, versioned result schema, fixed goal thresholds, provider adapters, and offline fixtures. Manual runs default to fixture mode. Live mode requires an explicit Alpaca feed and OpenRouter model, validates outputs locally, and exits nonzero when a required goal fails. The first scope is AAPL and MSFT; expanding to the full eligible universe requires a reviewed symbol source and measured provider quota.

The initial daily spend guard is intentionally conservative: an atomic create-only GCS marker reserves the entire configured daily budget before provider calls. This allows one live execution for each market session. A failed attempt consumes that reservation, so an operator must review recovery before another paid run. Result objects are separate for each run attempt and retain the failure history.

## Phase 2 — GitHub Actions execution

`.github/workflows/new-pipeline-shadow.yml` provides a manual fixture run and a 22:47 UTC weekday canary schedule. The schedule remains inert until repository variable `NWF_SHADOW_ENABLED=true` is configured after infrastructure and notification drills. Live runs use GitHub OIDC and a scoped Google publisher identity. The workflow writes a GHA summary and uploads only `artifacts/result.json`; the live outcome is also written under `outcomes/new-pipeline/eod-analysis/<session>/<run>-<attempt>.json` in the dedicated bucket.

The workflow reads existing `ALPACA_API_KEY`, `ALPACA_API_SECRET`, and `OPENROUTER_API_KEY` secrets. It needs new variables `NWF_SHADOW_ALPACA_FEED`, `NWF_SHADOW_OPENROUTER_MODEL`, optional `NWF_SHADOW_OPENROUTER_FALLBACK_MODELS`, `NWF_SHADOW_WIF_PROVIDER`, `NWF_SHADOW_SERVICE_ACCOUNT`, and `NWF_SHADOW_BUCKET`. Do not put their values in this document. A missing model, feed entitlement, or credential fails the canary and produces a sanitized reason code.

## Phase 3 — independent Google observer

`infra/new-pipeline/` creates a separate versioned outcome bucket, service identities, private Cloud Run watchdog, five-minute authenticated Scheduler invocation, Monitoring metric and email alert policy. Terraform parameters select the **existing** Google project, region, bucket name, immutable watchdog image digest, alert recipient, and restricted GitHub WIF principal. It does not import current resources or change their schedules or writers.

The watchdog checks the expected trading session even when GHA never starts. It reports missing, failed, stale or malformed outcomes as unhealthy and emits a heartbeat metric. The first deployment requires a valid initial sample and an absence drill before relying on missing-heartbeat alerts. Email delivery, warning, failure, and recovery receipt must be verified in the chosen inbox; Terraform validation cannot prove delivery.

## Local checks and activation gate

```bash
cd /Users/adamaslan/code/nuwrrrld-portal-new-pipeline
PYTHONPATH=tools/new-pipeline mamba run -n base python -m pytest tools/new-pipeline/tests -q
mamba run -n base python -m unittest discover -s infra/new-pipeline/tests -v
terraform -chdir=infra/new-pipeline fmt -check
terraform -chdir=infra/new-pipeline init -backend=false
terraform -chdir=infra/new-pipeline validate
```

Expected: all offline tests and Terraform checks pass without provider calls or Google writes.

Activation requires read-only inventory of the current project, a separately secured Terraform backend, a reviewed no-destroy plan, an existing WIF provider restricted to this repository's trusted `main` ref, a built watchdog image digest, provider entitlements, the owner's chosen alert inbox, and explicit approval for the cloud apply and notification drills. Keep `NWF_SHADOW_ENABLED` unset until these checks pass. Promotion to production publication is a later decision based on five successful trading sessions and a tested rollback; no production writer is configured here.
