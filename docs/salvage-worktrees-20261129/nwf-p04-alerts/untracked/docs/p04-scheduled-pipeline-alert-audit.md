ARCHIVED: 2026-12-08
REASON: Preserved from an idle worktree as a historical alerting audit; consult current pipeline docs before reuse.

# P04 — Scheduled pipeline alert audit

- **Audit date:** 2026-10-21 (evidence taken 16:40–17:05 UTC)
- **Auditor:** Claude Code (Opus 5.5), worktree `nwf-p04-alerts`, branch `adamaslan/nwf-p04-alerts` at `e2b7ba9` (= `origin/main`)
- **Update (same day):** the owner widened P04 from an audit to an implementation. Section 6 lists what changed in this worktree. Nothing is committed, pushed, or deployed.
- **Scope:** P04 only. The audit method was read-only: repo source, `gh run`/`gh issue` reads, one unauthenticated `GET /api/health`. I triggered no jobs and changed no schedules, secrets, infrastructure, or production data.
- **Source TODO:** `docs/nwf-consolidated-todo-2026-10-20.md` line 42. This file is **not tracked in git**. It exists only as an untracked file in the main checkout (`~/code/nuwrrrld-portal`), so I read it there. It is absent from this worktree.

## TL;DR

1. **There is a live outage that nothing alerts on as stale data.** Hydration has failed on **10 consecutive scheduled runs** (2026-10-14 18:59 through 2026-10-21 00:46 UTC). Production cards are frozen at `bar_date 2026-10-14`. `/api/health` reports `cards: degraded, 5 trading days old`. The freshness workflow was **green** through 2026-10-20. The only signal is comments on issue #282.
2. **The three staleness thresholds disagree.** PR #299's health check degrades at ≥2 sessions, counting today. The alerting workflow fires only above 3 sessions, excluding today. That is about 5 sessions in health terms, and it skips holidays differently.
3. **`/api/health` has no alert path.** A degraded result returns HTTP 200. No scheduled workflow polls it.
4. **Deduplication is mostly fixed, but 14 legacy dated issues are still open.** One of them, #268, is for a pipeline that has been green since 2026-10-18.
5. **Slot 2 (#296) is code only.** It is not scheduled or deployed, and it writes `pipeline_run_log` on the `nwf-hydration` Neon branch, so it is invisible to production health.

## 1. Alert mechanisms inventory

| Workflow | Schedule (UTC) | Alert path | Recovery auto-close | Phone push (ntfy) | Dedupe key |
|---|---|---|---|---|---|
| backup-to-sqlite | `0 3 * * *` | `scripts/upsert-workflow-failure-issue.sh` | yes (schedule only) | yes | exact title + label `pipeline-failure` |
| compile-grounding-pack | `23 6 * * *` | upsert script | yes | yes | same |
| precompute-ai | `10 0 * * *` | upsert script | yes | yes | same |
| paper-portfolios | 4× weekdays | upsert script, title per slot | yes | yes | same |
| track-followed-tickers | `30 16 * * 1-5` | upsert script | yes | yes | same |
| judge-followed-tickers | `0 16 * * 6` | upsert script | yes | yes | same |
| select-followed-tickers | `0 14 1 * *` | upsert script | yes | yes | same |
| refresh-free-models | `17 6 * * 1` | upsert script | yes (schedule only) | yes | same |
| afternoon-pipeline | **none** (paused, `workflow_dispatch` only) | upsert script | yes | yes | same |
| **hydrate-universe** | `30 22 * * 1-5`, `0 15 * * 1-5` | inline `github-script`, label `hydration-failure` | **no** (manual close by design) | **no** | first open issue with label |
| **signal-freshness-check** | `0 13 * * 1-5` | inline `github-script`, label `stale-signals` | **no** | **no** | first open issue with label |
| engine-nightly | `workflow_run` after hydration | **none** | — | — | — |
| live-smoke, sync-corpus, model-usage-report | weekly | **none** (red run only) | — | — | — |

There is a wiring test, `scripts/test-workflow-alert-wiring.py`. It covers the upsert-script users, not the two inline `github-script` alerts.

### Shared upsert script (`scripts/upsert-workflow-failure-issue.sh`): how it behaves

- **Failure:** comments on the oldest open exact-title match. If there is none, it falls back to a legacy `"<title> YYYY-MM-DD"` match, and creates an issue only if both miss. ntfy fires on the **first** failure only, not on repeats.
- **Recovery:** closes the matched issue only if the issue was last updated before this run started. This guards against out-of-order runs. ntfy fires on close.
- **Gap:** a repeated failure never re-pages. A pipeline red for a week produces one push.
- **Gap:** ntfy is best-effort, and a missing `NTFY_TOPIC` skips the push silently. Delivery is unverified in this audit because I did not read secret values.

## 2. Measured findings

### F1 — Hydration outage: alerted as a failure, never as stale data (open, severity high)

- Runs, all `schedule` and all `failure`:
  [38619877766](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38619877766) (10-14 18:59) ·
  [38661660388](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38661660388) ·
  [38787991152](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38787991152) ·
  [38830268679](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38830268679) ·
  [38947597937](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38947597937) ·
  [38987499183](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38987499183) ·
  [39317817802](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39317817802) ·
  [39351792752](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39351792752) ·
  [39477747255](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39477747255) ·
  [39523318736](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39523318736) (10-21 00:46).
  The last success was [38495088573](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38495088573) on 2026-10-14 01:19.
- The latest failure ends `##[error]hydration completion status is fail`. Root cause is **out of scope** for P04; it belongs to P06 and the hydration diagnosis.
- Alert delivered: [#282](https://github.com/adamaslan/nuwrrrld-portal/issues/282), opened 2026-10-13, with 10 comments. The last comment is dated 2026-10-21 00:46, so deduplication is working. There is no phone push and no auto-close.
- `engine-nightly` is `skipped` after every red hydration run because of the `workflow_run.conclusion == 'success'` gate, and it raises no alert of its own. This is correct gating, but it means a downstream miss is silent.

### F2 — Freshness check green while data was 4 sessions stale (open, severity high)

- [39469405478](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39469405478) on 2026-10-20 logged `ranked universe is fresh — latest bar_date=2026-10-14 staleTradingDays=3 threshold=3` and passed.
- The freshness endpoint (`app/api/pipeline/hydrate-universe/route.ts:500`) counts weekdays **strictly between** the bar date and today, ignores holidays, and fails only when the count is **greater than** 3. Data must be about 5 sessions old before this alert fires.
- The run started at 17:49 UTC against a cron of `0 13`, nearly 5 hours late. The 2026-10-21 run had not appeared at the time of audit.
- **Silent skip path:** if the Alpaca calendar is `unavailable`, the job writes a warning and sets `is_trading_day=false`. The run is then **green**, with no issue. That is a missing-run state reported as a pass.

### F3 — PR #299 deployed: impact and threshold (verified)

- [PR #299](https://github.com/adamaslan/nuwrrrld-portal/pull/299) merged 2026-10-20 02:34 UTC. It added `checkCardFreshness` with `CARDS_STALE_TRADING_DAYS = 2` (`app/api/health/route.ts`). The count uses `nyseSessionsBetween`, which nets out holidays and **includes today**. The PR also removed the hard-coded MCP fallback host.
- Live `GET https://financial.nuwrrrld.com/api/health` at 2026-10-21T16:48:20Z returned **HTTP 200**, `status: degraded`:
  - `cards`: degraded — `latest bar 2026-10-14 is 5 trading days old` → the #299 check is deployed and correctly detects F1.
  - `mcp`: degraded, `unreachable`. `MCP_BACKEND_URL` is therefore still set in production and points at a host that does not answer. This is the slot-1 retirement in progress, and it holds the overall status at degraded independently of the cards.
  - `stripe`: `not_configured` (webhook secret placeholder). Already tracked elsewhere and out of scope.
- **Impact gap:** `degraded` returns 200. Only `down` returns 503. No workflow or monitor polls `/api/health`; `scripts/nulogdash.mjs` reads it only when run manually. So #299 made staleness *visible* but not *alerting*.
- **Threshold mismatch:** health degrades at 2 inclusive sessions (about 1 strictly between). The workflow alerts at more than 3 strictly between. One unit of work should pick a single definition and a single helper, preferably `nyseSessionsBetween`.

### F4 — Deduplication: legacy dated issues remain open (open, severity medium)

Open `pipeline-failure` issues with old dated titles:
#268 #259 #251 #244 #238 #232 #228 #222 #216 #212 #210 #208 (`Scheduled grounding-pack compile failed YYYY-MM-DD`), #146 #131 (`Weekly grounding-pack …`, a retired title that will never match), and #252 (`Afternoon pipeline failed 2026-10-10`).

- Grounding-pack has been green since [39123172356](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39123172356) on 2026-10-18. **Root cause, found on re-read:** recovery closes only **one** matched issue per green run, the oldest. The 2026-10-21 notify step ([39596722959](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39596722959)) logged `✓ Closed issue …#205 (Scheduled grounding-pack compile failed 2026-09-30)`. At one per day, the remaining 12 would need 12 more green days. #131 and #146 use a retired title (`Weekly …`) and will never match. Fixed in section 6, item 3.
- Other pipelines (precompute, backup, track) closed their legacy issues on 2026-10-12 and use undated titles now (for example #289 was closed on recovery on 2026-10-17). So the de-duplication fix works for issues created under the new titles.
- Inline alerts (hydration, freshness) dedupe by label with `per_page: 1`. This is fine, but they are a second, divergent implementation.

### F5 — Partial coverage that still reports green (open, severity medium)

- Grounding-pack run [39596722959](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/39596722959) is **success** with `extract_calls=40 … extract_failures=35`: 87.5% of extractions timed out (`This operation was aborted`). There is no threshold that turns partial extraction red. Open PR [#304](https://github.com/adamaslan/nuwrrrld-portal/pull/304) ("fail grounding compile on extraction errors") owns this fix. P04 does not touch it.
- Hydration's last green run ([38495088573](https://github.com/adamaslan/nuwrrrld-portal/actions/runs/38495088573)) served 1008 of 1033 symbols (97.6%; 25 unservable). The failing runs report `post-failures=1033`: the portal rejected every write. That root cause belongs to P06.
- Hydration handles this better: `status=partial|degraded` is only a warning, while `written=0`, more than 50 unservable symbols, or `status=fail` fail the run. A partial run is still green, and no coverage ratio is alerted.

### F6 — Missing-run detection (open, severity high)

- No workflow detects that a scheduled run **did not happen**. GitHub can delay or drop crons; we observed delays of 4–5 hours on freshness and hydration. A disabled workflow or a paused schedule (afternoon-pipeline since about 2026-10-13) produces silence, not an alert.
- `pipeline_run_log` exists (it is used by the slot 2 worker), but nothing checks expected-versus-actual runs against it.

### F7 — Slot 2 health inclusion (not included, severity medium)

- PR #296 (`e2b7ba9`, merged 2026-10-20) added `deploy/hydration-job/main.ts` (`npm run hydrate:slot2`). It is not referenced by any workflow, scheduler, or deploy config in this repo. It writes `pipeline_run_log` and `ticker_cards` only to the `nwf-hydration` Neon branch, guarded by `HYDRATION_NEON_BRANCH_NAME` and the endpoint ID check.
- `/api/health` reads the production `ticker_cards` and has no slot 2 dependency. A slot 2 outage, once it is scheduled, would be invisible. Health needs a `hydration_slot2` dependency that reads the latest `pipeline_run_log` row on that branch read-only, and possibly a freshness check on the branch cards. Add it when slot 2 gets a schedule.

## 3. Gaps not verified in this session

- ntfy delivery for any alert. This needs the subscriber's device. I did not read `NTFY_TOPIC`.
- ~~Why grounding-pack recovery did not close the legacy issues (F4).~~ Resolved: it closes one per run (#205 on 2026-10-21); fixed in section 6.
- The 2026-10-21 freshness run. Expected to fail at 4 sessions strictly-between; not yet run at audit time, and per the user's instruction I did not poll for it.
- Whether a production monitor such as Vercel or an uptime service polls `/api/health`. Nothing in the repo does; I did not check dashboards.

## 4. Acceptance checklist (status after section 6)

Legend: ✅ done in this worktree and tested · ⏳ implemented, waiting on a named merge or approval · ⛔ open, needs a human or external gate.

- ✅ **One freshness definition.** `lib/shared/card-freshness.ts` is used by `/api/health` and `?meta=freshness`, and by `check-card-freshness.mjs` through that endpoint's `sessionsBehind`/`threshold`. The count is holiday-aware and includes today; it is stale at ≥2. A test pins 2026-10-14 → 2026-10-20 at 4 sessions, stale. *The threshold of 2 was already deployed in `/api/health` by #299; extending it to the workflow is an owner-visible behavior change (alerts after one missed nightly run).*
- ⏳ **Freshness alert fires within 2 sessions.** The code is done. It takes effect after merge and deploy. Proving it end to end needs a `workflow_dispatch` with `staleSessionsThreshold=0`, which this session was not allowed to trigger.
- ✅ **Calendar-unavailable is not green.** On an ET weekday the check now runs anyway: the portal applies the NYSE calendar itself. Weekends and confirmed closures still skip. Covered by the market-gate workflow tests.
- ⏳ **Health is alerting.** `scripts/check-portal-health.mjs` is done and tested (it alerts on the live 2026-10-21 response). The scheduler is `docs/p04-pending/pipeline-watch.yml`, which is **not active**. Activating it adds a live cron and a workflow file, so it waits for owner approval and for #301 to merge.
- ⏳ **Missed-run detector.** `scripts/check-missed-runs.mjs` is done and tested: cron parsing, New York timezone across DST, OR semantics for day fields, and grace and lookback windows. It runs from the same pending workflow. It judges each workflow on its latest slot already past the grace window, however old: daily, weekly and monthly alike (review fix, 2026-10-21; an earlier 72 h lookback silently skipped weekly and monthly schedules). ⛔ The 6 h grace is a default based on one observation (~5 h delay on 2026-10-20) and needs owner sign-off.
- ✅ / ⏳ **Hydration and freshness move to the upsert script.** Freshness is done. The hydration change is in `docs/p04-pending/hydrate-universe-alert-and-coverage.patch`; it was checked to apply cleanly on top of #301's version of the file and waits for #301 to merge. Both keep their existing issue titles and labels (#282 continues to collect comments).
- ✅ **Repeat-failure re-page.** The upsert script re-pages on every third consecutive failure (`REPAGE_EVERY`, default 3), counting both the current and older comment wordings. Mock tests cover this. ⛔ Actual ntfy delivery is unverified (it needs the subscriber's device).
- ⏳ **Partial-coverage thresholds.** Grounding is owned by #304, and P04 made no change to it. Hydration has a 0.9 served-coverage floor in the pending patch (waiting on #301). ⛔ The 0.9 value is a default derived from a 97.6% baseline and needs owner sign-off.
- ⛔ **Slot 2 in health.** Not implemented. The slot 2 worker (#296) writes `pipeline_run_log`/`ticker_cards` only to the `nwf-hydration` Neon branch and has no schedule or deployment. The portal has no approved read-only credential for that branch. Adding one is a production env and credential change that needs owner approval, and the worker needs a schedule first.
- ✅ **Recovery closes every owned issue.** One green run now closes the exact-title issue and every legacy dated issue for that alert, each with its own freshness guard and a single push. The tests include a #208/#268-shaped case. ⛔ Closing the currently open #208–#268 happens only when the next green grounding run executes this code after merge. #131, #146 and #252 still need P06 (no issue was closed in this session).
- ⛔ **MCP dependency decision.** No change. Unset `MCP_BACKEND_URL` after slot 1 is retired, or keep `mcp` out of the gating list (the health watcher already excludes it by default).

## 5. Evidence commands (read-only, re-runnable)

```bash
curl -s https://financial.nuwrrrld.com/api/health | jq '{status, cards, mcp}'
```

```bash
gh run list -w hydrate-universe.yml -L 12 --json createdAt,event,conclusion,url
```

```bash
gh run list -w signal-freshness-check.yml -L 5 --json createdAt,conclusion,url
```

```bash
gh issue list --state open --label pipeline-failure -L 50 --json number,title,updatedAt
```

```bash
gh run view 39596722959 --log | grep -A20 'Update pipeline alert'
```

## 6. Implementation (2026-10-21, uncommitted, this worktree only)

### Changed files

| File | Change |
|---|---|
| `lib/shared/card-freshness.ts` (new) | `CARDS_STALE_SESSIONS = 2`, `cardFreshness()` and `toIsoDate()`: the single freshness rule, based on `nyseSessionsBetween` |
| `app/api/health/route.ts` | The `cards` dependency uses the shared rule; the message format is unchanged |
| `app/api/pipeline/hydrate-universe/route.ts` | Only the `?meta=freshness` branch: returns `sessionsBehind`, `threshold`, `stale`, and `staleTradingDays` as an alias. The local weekday-only `tradingDaysBetween` was removed. Auth (`requirePushSecret`) is untouched |
| `scripts/check-card-freshness.mjs` | Uses the portal's verdict. Falls back to `staleTradingDays + 1` against an older deployment. `STALE_SESSIONS_THRESHOLD` replaces `MAX_STALE_TRADING_DAYS`. No side effects on import |
| `scripts/upsert-workflow-failure-issue.sh` | `ISSUE_LABEL` (default `pipeline-failure`); recovery closes **all** matched issues; repeat pages every `REPAGE_EVERY` (3) failures; comments read `Failed again (failure N):` |
| `scripts/test-upsert-workflow-failure-issue.sh` | Mocks `gh issue view`; covers label, re-page cadence, fail-closed comment counts, and close-all with a per-issue guard |
| `.github/workflows/signal-freshness-check.yml` | Calendar-unavailable runs the check; alert moved to the upsert script (`stale-signals`, same title) with recovery; `cancel-in-progress: false`; `actions: read`; input `staleSessionsThreshold` |
| `.github/actions/market-gate/workflows.test.mjs` | Freshness tests updated, plus a new test for the alert lifecycle |
| `scripts/check-portal-health.mjs` (new) | `/api/health` → exit 1 when a gating dependency (`neon,cards` by default) is degraded, or any dependency is down |
| `scripts/check-missed-runs.mjs` (new) | Checked-in crons (with timezone) compared against Actions `schedule` runs. Each schedule is judged on its latest due slot with no lookback limit (the search stops at the first match, capped at 400 days). Disabled workflows, and crons that never fire, count as missed |
| `__tests__/p04-pipeline-alerting.test.ts` (new) | 31 tests across all of the above, including missed weekly and monthly runs, the grace window, and a New York DST weekly slot |
| `docs/p04-pending/hydrate-universe-alert-and-coverage.patch` (new, inactive) | Hydration alert moved to the upsert script, a 0.9 coverage floor, and a `skipped` outcome so a clock-gated skip never counts as recovery |
| `docs/p04-pending/pipeline-watch.yml` (new, inactive) | The scheduler for the health watcher and missed-run detector |

### Coordination with open PRs

- **#304** owns `scripts/compile_grounding_pack.mjs`, `scripts/lib/grounding-compile-status.mjs` and `compile-grounding-pack.yml`. A first-draft grounding-coverage edit was removed from this worktree, so `git diff` shows no change to that file. The upsert-script changes are backward compatible with #304's alert job (same default label and title matching).
- **#301** edits `hydrate-universe.yml` (AWS budget removal, lines ~130–145). The P04 hydration change was moved out of the file into the pending patch. That patch touches different hunks (permissions, Summarize, alert step) and was dry-run against #301's head with `patch -p1 --dry-run`. Apply it only after #301 merges:

```bash
git apply --check docs/p04-pending/hydrate-universe-alert-and-coverage.patch && git apply docs/p04-pending/hydrate-universe-alert-and-coverage.patch
```

- **#302** owns `refresh-free-models.yml`. It was not touched. `#301`'s `__tests__/u3-route-budget.test.ts` was not touched either; its freshness assertion (`staleTradingDays: 0` for 2026-10-12 → 2026-10-12) still passes under the new rule.

### Checks run (local, 2026-10-21)

```bash
npx vitest run --project unit
```
Result: **96 files passed, 2 skipped; 1201 tests passed, 9 skipped, 0 failed.**

```bash
node --test .github/actions/market-gate/*.test.mjs
```
Result: **28 passed, 0 failed.**

```bash
bash scripts/test-upsert-workflow-failure-issue.sh
```
Result: `upsert-workflow-failure-issue mock tests passed`.

```bash
npx vitest run --project components app/dashboard/HealthBanner.test.tsx
```
Result: 1 passed.

```bash
npx eslint app/api/health/route.ts app/api/pipeline/hydrate-universe/route.ts lib/shared/card-freshness.ts scripts/check-card-freshness.mjs scripts/check-portal-health.mjs scripts/check-missed-runs.mjs __tests__/p04-pipeline-alerting.test.ts .github/actions/market-gate/workflows.test.mjs
```
Result: clean.

```bash
npx tsc --noEmit -p .
```
Result: 20 errors, **none in a P04 file**. They are in `__tests__/alpaca-budget-wait.test.ts`, `paper-policy.test.ts`, `seed-paper-portfolios.test.ts`, `engine-bars.test.ts`, `alpaca-live-prices.test.ts` and `lib/firestore-admin.ts`. They predate this change; the worktree used a symlinked `node_modules` from the main checkout, whose lockfile differs.

```bash
/opt/homebrew/Caskroom/miniforge/base/bin/python scripts/test-workflow-alert-wiring.py
```
Result: **fails on `refresh-free-models`, and fails identically on unmodified `origin/main`.** Its notify job alerts on manual-run failures, while the test table marks it schedule-only. This is pre-existing and in #302's area, so it is not fixed here.

### Check-in re-validation (2026-10-21, later the same session)

- `git diff --check`: clean. The 7 modified and 6 new paths are all P04's.
- Targeted vitest (`p04-pipeline-alerting`, `u3-route-budget`, `nyse-calendar`): 45 passed. Market-gate node tests: 28 passed. Upsert mock tests: pass. eslint on touched files: clean. `bash -n` on the upsert script: ok.
- No diff against `origin/main` in any file owned by #301, #302 or #304.
- The pending hydration patch passes `git apply --check` on `main` and a dry run on #301's head.
- Acceptance status in section 4 is unchanged: no pending item can move without the gates below.
- **Review fix (2026-10-21):** `check-missed-runs.mjs` searched only a 72 h lookback, so weekly and monthly schedules whose latest slot was older than that were never reported. It now walks back from `now − grace` to each schedule's latest due slot (offset looked up once per UTC hour; capped at 400 days, and a cron that never fires is reported). `MISSED_RUN_LOOKBACK_HOURS` was removed from the script and from the inactive pending workflow. There are 8 new tests. The pending workflow was **not** activated.

### External gates still open

1. Owner approval to activate `docs/p04-pending/pipeline-watch.yml` (a new live cron) and sign-off on its 6 h grace window.
2. #301 merges, then apply the hydration patch, then sign off on the 0.9 coverage floor.
3. #304 merges (grounding partial coverage).
4. Deploy, then one `workflow_dispatch` of *Signal freshness check* with `staleSessionsThreshold=0` to prove the alert path. This needs the owner, because it opens or updates a real issue and sends a push.
5. ntfy delivery is confirmed on the subscriber's device.
6. A read-only, branch-scoped credential for `nwf-hydration`, plus a slot 2 schedule, before slot 2 can join health.
