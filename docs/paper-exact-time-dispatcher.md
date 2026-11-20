# Paper portfolios — exact-time dispatcher (runbook)

Status: **documented, not deployed.** No Cloud Scheduler or Modal job exists yet.
Owner decision D4 approved documenting and enabling dispatch only; creating the
external scheduler is a separate, infrastructure-changing step.

## Why

`.github/workflows/paper-portfolios.yml` runs on GitHub's `schedule:` cron.
GitHub often starts those runs 1–5 hours late. The gate
(`.github/actions/market-gate/gate.mjs`) refuses any trading slot started more
than 15 minutes after its scheduled time, so a late cron run correctly does
nothing. Trading therefore needs an external trigger that fires at the exact
minute.

## Slots (America/New_York, weekdays)

| Slot | Time | Trades? |
|---|---|---|
| preopen | 09:00 | yes |
| midday | 12:30 | yes |
| preclose | 15:45 | yes |
| settle | 16:30 | no (mark-to-market only) |

## Manual dispatch (works today)

Preflight — confirm `gh` is logged in and the workflow exists:

```bash
gh auth status && gh workflow list --json name -q '.[] | select(.name|test("Paper")) | .name'
```

Expect: `gh` logged in and the line `Council Paper Portfolios (4x daily)`.

Dry run — runs the gate, slot, secrets and deploy checks, and skips the POST:

```bash
gh workflow run paper-portfolios.yml -f slot=preopen -f dry_run=true
```

Real run (trades, when the window is open):

```bash
gh workflow run paper-portfolios.yml -f slot=preopen
```

Verification — the newest run should show the slot you dispatched:

```bash
gh run list --workflow paper-portfolios.yml --limit 3
```

Expect: a row created within a minute of the dispatch, status `in_progress` or `completed`.

## External scheduler (not yet created)

When the owner approves the scheduler, it should call the same
`workflow_dispatch` at the four times above. Fallback for a missing scheduler:
the manual commands above, run at the slot time.

Dispatching a slot outside its window is refused by the gate unless `force=true`
is passed. Do not pass `force` from the scheduler.

## Open

- Scheduler creation: owner approval required (D4 follow-up).
- Confirm one on-time dispatch lands inside the window before relying on it.
