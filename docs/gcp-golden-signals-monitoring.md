# GCP golden-signal monitoring for NWF

Requested 2026-12-14: track the four golden signals on GCP with native
metrics first, no custom instrumentation.

## What actually runs on GCP

| Surface | Where | Golden signals apply? |
|---|---|---|
| `gcp3-backend` Cloud Run service (live signal API) | project `ttb-lang1` | Yes: request count, request latencies, container CPU/memory utilization |
| `nwf-hydration` Cloud Run job (new pipeline) | same project, gated off until a tested image digest and Neon endpoint ID exist | Jobs emit execution metrics, not request metrics; it gets a failed-execution alert instead of a four-signal dashboard |
| Modal backends (`deploy/modal-backend`, `deploy/precompute-ai`, free-model refresh) | Modal, not GCP | No: not covered by `run.googleapis.com` metrics |
| Firestore | same project | Out of scope of this change |

Source: `docs/gcp-remaining-surface.md`, `infra/README.md`,
`docs/modal-vs-gcp-signal-coverage.md`.

## What this adds (infra/slots/new-pipeline/golden-signals.tf)

- **One dashboard**, all four signals on a shared timeline, so a latency
  spike can be lined up against traffic, 5xx and CPU/memory.
  - Traffic: `run.googleapis.com/request_count`, rate, grouped by response
    code class.
  - Errors: `request_count` filtered to `response_code_class="5xx"`.
  - Latency: `run.googleapis.com/request_latencies`, per-series p95 and p99, filtered to
    `response_code_class="2xx"` so failed responses do not distort the
    user-experience percentile.
  - Saturation: `container/cpu/utilizations` and
    `container/memory/utilizations`, p99 max.
- **Three opt-in alert policies** for the backend. The default
  `golden_signal_alerts_enabled = false` adds the dashboard but no new
  policies. Enabling the switch uses the existing email channels:
  - 5xx share of requests above 5% for 5 minutes (PromQL; no alert for zero traffic).
  - p99 latency of successful requests above 2s for 5 minutes. The 2s budget
    is a starting point, not a measured SLO; tune it against observed p99
    before treating a firing alert as user-facing.
  - Container CPU or memory utilization p99 above 90% for 10 minutes.
- **One opt-in alert for the hydration job** (also requires the gated job):
  any failed execution in a 15-minute lookback, with no sustained hold.

Metric type strings verified 2026-12-14 against Google's
cloud-run-alert-configuration reference (google/skills repository,
references/services.md) and the Cloud Run monitoring docs, which list
request count, request latencies, container CPU utilization and container
memory utilization as built-in service metrics.

## Scope guardrails

- This root still does not manage the `gcp3-backend` service itself
  (`infra/README.md`). The dashboard and alert policies only READ its
  metrics; nothing here changes the service, its deploys, or its traffic.
- Charts and alerts filter metrics to the target project and service/job.
- Before applying with defaults, the owner must confirm the saved plan adds
  exactly one dashboard and no other resources, updates or deletions.
- Nothing is applied by this change alone. `terraform apply` for
  `ttb-lang1` stays with the existing owner, same as the rest of this root.

## Operating notes (from the request, kept as guidance)

- Keep all four charts on one dashboard so spikes line up visually.
- When latency spikes without CPU or memory saturation, use Cloud Trace to
  find the downstream RPC, query or external call holding up the request.
- Native GCP service metrics can take 1-4 minutes to appear in charts and
  alert evaluations; that delay is a property of the metrics, not a bug.
- When an SLO for the backend is set, replace the fixed latency threshold
  with burn-rate alerts tied to that SLO.

## Not verified live

These resources are reviewed Terraform only. No dashboard, alert, or trace
has been created in `ttb-lang1`; that happens at `terraform apply` by the
existing owner. After applying, verify in Cloud Monitoring that all four
charts show data for `gcp3-backend` and that each alert policy is in
"enabled" state.
