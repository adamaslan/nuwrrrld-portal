# LangSmith Council attempt traces

The Council provider fallback loop can emit one content-free LangSmith run per
model attempt. This is an optional diagnostic mirror; the application's
existing Council attempt records remain the source of truth.

## Enablement

Tracing is off unless all three settings are present:

- `NWF_LANGSMITH_TRACING=true`
- `LANGSMITH_API_KEY`
- `LANGSMITH_API_URL`

The endpoint must be set explicitly. This keeps the code from silently choosing
LangSmith Cloud before the project decides whether to use a hosted or
self-hosted service. The trace project is `nuwrrrld-council-attempts`.

To turn tracing off, unset the flag. No database or provider behavior depends on
LangSmith availability.

## Recorded fields

The trace records seat, model, attempt number, whether the model was primary,
answer-only mode, HTTP status, finish reason, reasoning-token count, visible
content length, and whether visible content was present.

Prompts, completions, tickers, caller identifiers, authorization headers, and
provider error text are excluded. The SDK applies allowlists to run metadata and
outputs, removes run inputs and runtime metadata, and replaces serialized error strings with a fixed redaction marker. Finish reasons
are restricted to known enum values rather than arbitrary provider strings. The
SDK still sends its structural run fields, fixed tags and SDK runtime identifiers;
this is not a promise that every possible SDK field is removed. A failed LangSmith client setup falls back to the provider
call without tracing. A trace failure after a provider call does not repeat that
call.

Do not enable this against real traffic until the owner has selected and
configured the LangSmith endpoint and reviewed the applicable data-retention
terms. No hosted or self-hosted trace ingestion was performed for this change.


## Guardrails

Two per-instance controls keep tracing inside the free plan and off the
request path's critical list. They are best-effort: serverless instances count
independently, so the account-side free-plan cap remains the enforcement of
last resort.

- **Daily run budget.** `NWF_LANGSMITH_MAX_RUNS_PER_DAY` caps runs created per
  UTC day, default 150 (~4.5k/month per instance, under the free plan's 5,000
  base traces/month). Set it to `0` to disable tracing without removing the
  key or flag. When the budget is exhausted the model operation still runs
  once, untraced; the budget resets at UTC midnight.
- **Failure circuit breaker.** After 3 consecutive failed trace posts, tracing
  pauses for 5 minutes, then retries. A dead endpoint or revoked key therefore
  adds no latency to user requests beyond the first few failures. The model
  operation is never repeated and never fails because of tracing.

Cost math for the free plan: 5,000 base traces/month is ~166/day. The default
budget of 150/day per instance stays under that with headroom. LangSmith
rate-limits past the cap when no card is on file (HTTP 429), so even a
misconfiguration cannot produce charges; tracing simply degrades until the
month resets. Source: https://docs.langchain.com/langsmith/billing

## Operations runbook

- **Enable:** set `NWF_LANGSMITH_TRACING=true`, `LANGSMITH_API_KEY`,
  `LANGSMITH_API_URL`. Runs appear in project `nuwrrrld-council-attempts`.
- **Disable temporarily:** set `NWF_LANGSMITH_MAX_RUNS_PER_DAY=0`.
- **Disable fully:** unset `NWF_LANGSMITH_TRACING`. No database or provider
  behavior depends on LangSmith availability.
- **Verify arrival:** the tracing key is write-only, so check the LangSmith UI
  for new `council.run_seat` / `council.model_attempt` runs after enabling in
  a preview or production environment.
- **429s or missing traces near month-end:** the free-plan monthly cap was
  reached; tracing resumes on the monthly reset. Lower the daily budget to
  spread volume.
- **Key rotation:** create a new write-scoped key, update `LANGSMITH_API_KEY`,
  redeploy. The circuit breaker covers the gap.

## Offline verification boundary

Enabled-tracing tests exercise the actual Council `runSeat` fallback with mocked
provider responses and real pinned SDK serialization intercepted before transport.
They cover empty-then-answer, retired primary, unavailable chain, provider errors
and observer failure, preserving returned answers/errors and provider call counts.
Prompts, answer text, authorization sentinels, error strings and arbitrary finish
reason text are checked for absence from captured payloads. Metadata seat/model
values are intentional diagnostics and must not be used to carry private content.
No real model call or trace ingestion is part of these tests. Passing them does
not establish production endpoint retention, data residency or live delivery.
