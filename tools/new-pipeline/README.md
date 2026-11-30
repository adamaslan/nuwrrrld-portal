# Phase 1 shadow runner

This runner writes one local sanitized result. It contains no database, publishing,
order, trading, or current-slot client. Default execution reads the committed fixture
and makes no network calls. The fixture is specifically for session 2026-10-14.

From the repository root:

```bash
mamba env create -f tools/new-pipeline/environment.yml
PYTHONPATH=tools/new-pipeline mamba run -n nwf-shadow python -m shadow_pipeline run \
  --config tools/new-pipeline/config/pipeline-goals.json \
  --output /tmp/nwf-shadow-unique-result.json \
  --session 2026-10-14 --symbols AAPL,MSFT --dry-run
# Expected: success, exit 0; requested output must not already exist.
PYTHONPATH=tools/new-pipeline mamba run -n nwf-shadow python -m pytest tools/new-pipeline/tests
# Expected: fixture tests pass without credentials or provider calls.
```

From this directory, omit PYTHONPATH and use `--config config/pipeline-goals.json`.
`config/symbols.txt` is an intentionally bounded two-symbol canary, not the production
eligible universe. Missing symbols remain in the denominator; no implicit exclusions.
Wrong sessions, duplicates, invalid OHLC, missing critical symbols, and insufficient
analysis coverage fail deterministically and exit nonzero. Market and analysis
coverage independently require 99% for success; 95% through below 99% is warning
(exit 0), and below 95% is failed (exit 1). Missing critical symbols always fail.

`--execute` remains shadow/read-only. It requires ALPACA_API_KEY,
ALPACA_SECRET_KEY, and OPENROUTER_API_KEY. Credentials never enter result JSON.
Before provider calls, the runner reserves the entire daily cap using a create-only
GCS marker and `gcloud storage cp --if-generation-match=0`. Set NWF_SHADOW_BUCKET
and an environment credential reference (CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE,
GOOGLE_APPLICATION_CREDENTIALS, or CLOUDSDK_AUTH_ACCESS_TOKEN). Set required
OPENROUTER_MODEL and optional comma-separated OPENROUTER_FALLBACK_MODELS (at most
three models total). Job budget must not exceed daily_budget_usd.

The UTC execution day is locked at `budget/new-pipeline/YYYY-MM-DD.json`; when
the market session differs, a second session lock is created under `sessions/`.
Duplicate attempts fail `daily_budget_already_reserved`. Failures consume the
reservation; same-day retries require an explicit operational review and cannot
run automatically. This sacrifices retry capacity for a shared conservative cap.
All participating runners must use this same bucket and immutable daily policy;
external OpenRouter consumers are outside this cap. Marker writes are the sole
additional shadow infrastructure write. The adapters can be tested independently with injected clients;
there is no live-provider acceptance claim. Models must be explicitly benchmarked
and configured before enabling paid execution. No fallback data provider exists.

Alpaca reads explicitly select feed/adjustment, follow pagination, stop immediately
on entitlement errors, and bound page and retry counts. OpenRouter requests strict
JSON schema and validates symbol/evidence references locally, bounds model attempts
and reserved per-attempt costs, and records missing usage as unknown.

NYSE sessions and early closes use pinned exchange-calendars. Closed dates emit
`skipped_expected` before credentials, reservation, or provider calls. Execution
requires the actual session close plus settlement_margin_minutes (default 90).
ALPACA_DATA_FEED explicitly overrides the configured feed and is validated/recorded.

Phase 1 does not claim persisted watermarks,
provider cache, durable leases, reconciled spend accounting, actual publication/readback,
Google delivery, or production freshness validation. Supply an explicit market
session; dry-run results must never satisfy a live session's watchdog expectation.
Result files use exclusive creation to avoid overwriting existing data.
