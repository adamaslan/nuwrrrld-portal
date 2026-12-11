# CI/CD and Test Guide

Written for: engineers new to this repo who need to know what runs, where, and why.

Status as of 2026-11-05. The branch this was written on is `feat/deluxe-nulogdash-report`.
Sources are the files under `.github/workflows/`, `package.json`, `vitest.config.ts`,
and `playwright.config.ts`. Where a claim could not be checked from those files, the
text says so.

---

## 1. The short version

There are three test layers and two kinds of automation:

| Layer | Tool | Where it lives | Needs real services? | Runs in CI? |
|---|---|---|---|---|
| Unit | Vitest (`node`) | `__tests__/*.test.ts` | No | Yes, `ci.yml` `test` job |
| Components | Vitest (`jsdom`) | `components/**`, `app/**` `*.test.tsx` | No | Yes, same job |
| DB parity | Vitest (`node`, Node 22) | `__tests__/db-parity/` | Optional (Neon) | Yes, `ci.yml` `db-schema-parity` job |
| Integration | Vitest against Neon | `__tests__/signal-queue.integration.test.ts` | Yes, ephemeral Neon branch | Yes, `integration-tests.yml`, PRs touching queue/DB files |
| Live | Vitest against model providers | `__tests__/live/*.live.test.ts` | Yes, real OpenRouter calls | **No.** Manual only |
| E2E (Playwright) | Playwright + Chromium | `e2e/` | Yes, real Clerk, real backend, real DB | Yes, `e2e-resiliency.yml` on PRs and `main` pushes |

Automation is either a **test or check** that gates a PR, or a **scheduled pipeline**
that runs a data or ops script on a cron. Only the first kind is "CI" in the strict
sense. The second kind is "CD-adjacent" automation (data refreshes, reports, and
paper-trading runs). It is covered in section 6.

---

## 2. Vitest suites (`vitest.config.ts`)

`vitest.config.ts` defines five projects. `npm test` runs only two of them.

### 2.1 `unit` (node environment)

- **Include:** `__tests__/**/*.test.ts`
- **Exclude:** `__tests__/live/**` and `__tests__/db-parity/**`. Both are their own projects.
- **What it covers:** pure logic and route handlers. Examples: signal policy and
  crypto, paper-trading engine core and metrics, rate limiting, Stripe checkout,
  subscriptions and entitlements, followed-tickers policy, council verdict
  validation, OpenRouter fallback, universe policy, SSE, and the portal's
  attribution rules.
- **Guard test worth knowing:** `entitlement-gate-coverage.test.ts` checks that gated
  routes actually enforce entitlement. A new gated route that skips the gate will
  fail here.
- **Run:** `npm run test:unit`

### 2.2 `components` (jsdom environment)

- **Include:** `components/**/*.test.tsx` and `app/**/*.test.tsx`
- **Setup:** `test/setup.ts`. `test/reducedMotion.ts` is a helper for animation tests.
- **Includes an accessibility check:** `components/a11y.test.tsx` uses `jest-axe`.
- **Run:** `npm run test:components`

`npm test` runs `unit` and `components` together. This is the command CI runs.

### 2.3 `live` (not in `npm test`)

- **Include:** `__tests__/live/*.live.test.ts`
- **Files:** `council-verdict`, `model-chain`, `openrouter-resilience`,
  `portfolio-health`, `streaming`. Shared harness in `__tests__/live/_harness.ts`.
- **Why it is separate:** these make real model calls against free-tier quota. They
  are slow and legitimately flaky. The config sets `fileParallelism: false` to avoid
  manufacturing 429s, `retry: 1`, and a 120-second timeout.
- **Run:** `npm run test:live`. Only run it when you are checking provider behavior.

### 2.4 `db-parity` (Node 22)

- **Include:** `__tests__/db-parity/**/*.test.ts`
- **What it does:** runs every exported function in `lib/*-db.ts` against both a Neon
  branch and an in-memory SQLite database built from the generated schema. It then
  asserts that the two return the same shape.
- **Why Node 22:** it uses `node:sqlite`. Node 20 cannot load it. That is why the
  `unit` project excludes this directory. Otherwise Node 20 would crash on import.
- **Postgres half is optional.** If `DATABASE_URL` points at a Neon branch, the
  Postgres side runs. Otherwise that half is skipped. Skipped is not failed.
- **Read first:** `__tests__/db-parity/README.md`
- **Run:** `npm run test:db-parity`

### 2.5 Integration test (run by its own script)

- **File:** `__tests__/signal-queue.integration.test.ts`
- **Script:** `npm run test:integration`
- **What it covers:** the enqueue, claim, drain, and cache path of the signal queue,
  against a real Postgres. Before this existed, that path was type-checked only.
- **Self-skips** when `DATABASE_URL` is unset, so `npm test` never needs a database.

---

## 3. Playwright E2E (`playwright.config.ts`, `e2e/`)

### 3.1 How the projects depend on each other

```
preflight ──> health ──────────────────┐
          └─> auth-setup ──> frontend  │  (depends on auth-setup)
preflight-billing                       │  (not run in CI)
ci                                      │  (independent: no browser)
```

| Project | Files | Browser? | Purpose |
|---|---|---|---|
| `preflight` | `e2e/preflight/credentials.spec.ts` | No | Checks that core keys are present, well-formed, and accepted by their providers. Fails early and clearly on bad config. |
| `preflight-billing` | `e2e/preflight/billing.spec.ts` | No | Stripe keys only. Known to fail until `docs/stripe-todo.md` values are supplied. **Excluded from CI on purpose.** |
| `ci` | `e2e/ci/*.spec.ts` | No | Tests the CLI contract of `scripts/*.mjs` and the shape of the workflows that run them. |
| `auth-setup` | `e2e/auth.setup.ts` | Yes | Signs in a dedicated Clerk test user and saves the session to `playwright/.auth/user.json`. Tracing and video are off so the password is never recorded. |
| `health` | `e2e/health/dependencies.spec.ts` | Yes | Confirms every backend dependency is reachable, within a latency budget, and that the UI degrades sensibly when `/api/health` reports down. |
| `frontend` | `e2e/frontend/*.spec.ts` | Yes (Desktop Chrome) | Page-level behavior, fault injection, and live-backend liveness. Reuses the saved session. |

### 3.2 What the `frontend` specs cover

Specs fall into two groups, and the group matters for how to read a failure.

**Fault-injection specs** mock the network with route handlers and force a failure.
They check how the UI behaves.

- `nuai-fault-injection.spec.ts`: 429 from OpenRouter, a stalled SSE stream, and a 403
  upgrade response.
- `dashboard-brief-fault-injection.spec.ts`: model-chain exhaustion (500), a free-tier
  403, and an empty 200 body.
- `portfolio-health.spec.ts`: 502, 503, and 204 responses, contract drift between the
  backend and the portal, and HTTP-200-but-empty completions.

**Liveness specs** hit the real backend and check that the response is well-formed.

- `portfolio-liveness.spec.ts`, `signals-liveness.spec.ts`: real `/api/portfolio/*`,
  `/api/signals/digest`, and the signal chat proxy.

**Behavioral specs** check specific product behavior.

- `signal-timing.spec.ts`: a ticker's `generatedAt` reflects its own update time, and
  the confluence score in the DOM matches the payload.
- `nulogdash-admin.spec.ts`: the admin console is reachable only for allowlisted
  admins, mutating actions require MFA, and signed-out visitors are sent to sign-in.
  It also includes a meta-test that the suite itself contains no code that clicks a
  mutating control.

### 3.3 Title labels: `DIAGNOSE`, `EXPOSE`, `CONFIRMED`

Many test titles start with one of these labels. The labels are used throughout the
frontend specs. They appear to mark whether a test documents a suspected problem, a
known failure surface, or a confirmed behavior. **This doc did not verify the exact
convention.** Check `docs/wiki-portal/entity-playwright-e2e.md` before relying on the
labels' meaning.

### 3.4 Config behavior in CI

From `playwright.config.ts`:

- `workers: 2` in CI, `1` locally. Shards are used for parallelism instead.
- `retries: 1` in CI. A test that passes on retry is reported as **flaky**, not as a
  pass.
- Reporters in CI: `blob` (for shard merging), `github` (annotations), and `json` to
  `.nulogdash/e2e-raw.json`. The JSON file feeds the nulogdash admin dashboard.
- The `webServer` runs `npm run dev`. CI timeout is 180 seconds because a cold
  `next dev` compiles on the first request. A webServer timeout usually means a boot
  failure, such as a missing env var thrown at module scope. Read the `[WebServer]`
  log lines first.
- Traces, video, and screenshots are kept only on failure. Traces include request
  headers, so they can contain bearer tokens. This is why `auth-setup` turns them off.

---

## 4. The CI workflows

### 4.1 `ci.yml`: "CI" (runs on push to `main` and on PRs to `main`)

Three jobs, all on `ubuntu-latest`.

**`test`** (Node 20)
1. `npm ci`
2. `npm run lint`
3. `npm test` (runs `unit` and `components`)

**`db-schema-parity`** (Node 22)
1. `npm run db:check-sqlite-schema`. Fails if the generated SQLite schema is out of
   date with `lib/db/schema.sql`. Regenerate with `npm run db:gen-sqlite-schema`.
2. `npm run test:db-parity`. `DATABASE_URL` is set from the `NEON_BRANCH_DATABASE_URL`
   secret, but **only on trusted refs**: pushes, or PRs from this repo. Fork PRs get
   an empty string, so the Postgres half is skipped there.

**`shared-drift-check`**
- Checks out this repo, and also checks out `adamaslan/gcp-expo1` into `gcp3-mobile/`.
- Runs `node scripts/check-shared-drift.mjs`, which checks that the shared core
  (`gcp3-mobile/lib` and the portal's copy) has not drifted apart.

### 4.2 `integration-tests.yml`: "Integration tests (Neon branch)"

- **Triggers:** PRs that touch `lib/signal-queue.ts`, `lib/shared/signal-lookup.ts`,
  `lib/shared/signal-policy.ts`, `lib/live-price-db.ts`, `lib/db/schema.sql`, the
  integration test, or this workflow. Also `workflow_dispatch`.
- **Steps:**
  1. Create an ephemeral Neon branch named `ci-integration-<run_id>`
     (`neondatabase/create-branch-action@v5`).
  2. Run `node scripts/db-migrate.mjs` against that branch.
  3. Run `npm run test:integration`.
  4. Delete the branch. This step runs with `if: always()`, so the branch is cleaned up
     even when the test fails.
- **Secrets:** `NEON_API_KEY`, `NEON_PROJECT_ID`.

> **Observation (not fixed here):** the workflow comment says the job "skips cleanly on
> forks / when Neon secrets aren't configured." The `if:` condition does not do that.
> It is `github.event_name == 'workflow_dispatch' || github.repository_owner != ''`.
> `repository_owner` is never empty, so the job always runs. A fork PR would run, fail
> to get the secrets, and go red. Fixing this is a workflow change. Decide with the
> owner before editing.

### 4.3 `e2e-resiliency.yml`: "E2E Resiliency" (PRs and `main` pushes)

This is the Playwright workflow. It has four jobs.

```
auth ──> e2e (matrix: shards 1–4) ──> report
```

**`auth`** (timeout 25 min)
- Installs Chromium (step timeout 8 min, or 5 min on cache hit).
- Runs `npx playwright test --project=auth-setup` with the dev-instance Clerk keys
  (`E2E_CLERK_PUBLISHABLE_KEY`, `E2E_CLERK_SECRET_KEY`). These are deliberately
  separate from the production Clerk secrets. Production keys are domain-locked and
  break `localhost` sign-in.
- Uploads `clerk-storage-state` (`playwright/.auth/user.json`) with 1-day retention.
  It is a session token, not a report.
- Skipped on fork PRs, because forks get no secrets.

**`e2e`** (timeout 30 min, fail-fast off, matrix `shard: [1,2,3,4]`)
1. Restores `clerk-storage-state`.
2. Runs `npx playwright test --project=preflight --project=health --project=frontend --shard=N/4`.
   `continue-on-error: true` lets the upload steps run even when tests fail.
3. Uploads `blob-report-N` (1-day retention) on every run that was not cancelled.
4. On failure only, uploads `traces-shard-N` from `test-results/` (7-day retention).
5. Fails the job at the end if tests failed.

**`report`** (runs if the run was not cancelled)
1. Downloads every `blob-report-*` into `all-blob-reports/`. Continues on error, since
   the artifacts are absent when `auth` failed.
2. Checks for blob reports. If there are none, it does not fail. It records the state
   and lets the PR comment explain it.
3. Runs `npx playwright merge-reports --reporter=html,json ./all-blob-reports`.
4. Uploads `playwright-report-merged` (HTML plus `consolidated-summary.json`,
   7-day retention).
5. On PRs, creates or updates a single PR comment, identified by the hidden marker
   `<!-- e2e-resiliency-bot -->`. The comment reports passed, failed, flaky, and
   skipped counts, and links the run.

**How to read the pasted upload log**

The log in the session that prompted this doc is the output of step 3 in the `e2e`
job for shard 1:

- `Uploaded bytes 5336822`, `Artifact blob-report-1 has been successfully uploaded`:
  shard 1 produced a Playwright blob report, 5.3 MB, retained for 1 day.
- **The upload succeeding says nothing about the tests passing.** The upload step runs
  whenever the run was not cancelled, so it runs after a failed shard too. Shard
  pass or fail is decided by `Run Playwright tests` (outcome) and by the final
  `Fail the job if tests failed` step.
- To see pass or fail for the shard, open the run and read that job's test step, or
  open the merged report in `playwright-report-merged`.

### 4.4 Scheduled automation (not PR gates)

These run on a cron or by hand. They are not tests and do not gate PRs. Each job
usually has a `notify` job that reports failure. Cron times are UTC.

| Workflow | Schedule (UTC) | What it runs or does |
|---|---|---|
| `afternoon-pipeline.yml` (Afternoon Pre-Close Pipeline) | Mon–Fri 19:15 and 20:15 (EDT/EST pair) | Gate job, pre-close pipeline, uploads an artifact, notifies. |
| `backup-to-sqlite.yml` (Backup Neon to SQLite) | Daily 03:00 | `node scripts/backup-to-sqlite.mjs`, uploads a backup artifact. |
| `compile-grounding-pack.yml` | Mondays 06:23 (also on push) | `node scripts/compile_grounding_pack.mjs`. Runs after the model refresh. |
| `hydrate-universe.yml` (Nightly universe hydration) | Mon–Fri 22:30 | `node scripts/hydrate-local.mjs`. Needs `ALPACA_API_KEY` and `ALPACA_API_SECRET`. |
| `judge-followed-tickers.yml` | Saturdays 16:00 | Weekly judging of followed tickers. Has a `dry_run` dispatch input and uploads an artifact. |
| `model-usage-report.yml` | Mondays 05:00, and 1st of month 05:10 | `node scripts/model-usage-report.mjs`. Opens a PR with the report via `peter-evans/create-pull-request`. |
| `paper-portfolios.yml` (Council Paper Portfolios) | Mon–Fri, eight cron entries (EST/EDT pairs), four slots a day | Gate job, then a slot job, uploads an artifact, notifies. |
| `precompute-ai.yml` (Nightly AI precompute) | Daily 00:10 | Precomputes AI outputs. Notify job lists the usual causes of failure, including `PORTAL_PUSH_SECRET` unset and OpenRouter quota. |
| `refresh-free-models.yml` | Mondays 06:17 | `node scripts/refresh-free-models.mjs`. Opens a PR with the updated free-model chain. |
| `select-followed-tickers.yml` | 1st of month 14:00 | Monthly cohort selection. Has a `dry_run` dispatch input. |
| `signal-freshness-check.yml` | Mon–Fri 13:00 | `node scripts/check-card-freshness.mjs`. Reports stale signal cards via `github-script`. |
| `track-followed-tickers.yml` | Mon–Fri 19:30 and 20:30 (EDT/EST pair) | Daily tracking of followed tickers. Has a `dry_run` dispatch input and a concurrency guard. |

Note: the `Engine nightly` workflow shows in `gh run list` for this repo, but there is
no file for it in this checkout's `.github/workflows/`. It may live on another branch.
This doc did not inspect it.

---

## 5. Which tests run where

| Trigger | What runs |
|---|---|
| Any PR to `main` | `ci.yml` (`test`, `db-schema-parity`, `shared-drift-check`), and `e2e-resiliency.yml`. `integration-tests.yml` only if a listed path changed. |
| Push to `main` | Same as PR, minus the PR comment step. |
| Local, before pushing | `npm test` (unit and components). `npm run test:e2e:preflight` for config. `npm run test:e2e` for the full Playwright suite. |
| Manual | `npm run test:live`, `npm run test:integration` (needs `DATABASE_URL`), `npm run test:e2e:login` (headed sign-in to refresh the session). |

---

## 6. Running tests locally

Use the project's own scripts rather than calling Vitest or Playwright directly.

```bash
cd ~/code/nuwrrrld-portal

# Fast default suite (what CI runs)
npm test

# Subsets
npm run test:unit
npm run test:components
npm run test:db-parity

# Needs DATABASE_URL pointing at a throwaway Neon branch
npm run test:integration

# Playwright
npm run test:e2e:preflight   # credential gate only
npm run test:e2e             # full suite
npm run test:e2e:ui          # interactive runner
npm run test:e2e:login       # refresh the Clerk session (headed)

# Model-calling tests (costs quota; not part of the default run)
npm run test:live
```

The Playwright config loads `.env.local` through `dotenv`, so the local run uses the
same values the app uses. CI supplies env vars directly instead.

---

## 7. Known gaps and observations

These are facts about the current setup. Each one is a candidate for a fix, not a
fix in itself.

1. **`integration-tests.yml` skip condition does not skip.** See section 4.2. Fork PRs
   that touch the listed paths will run and fail.
2. **`preflight-billing` is excluded from CI.** Its tests are known to fail until
   `docs/stripe-todo.md` values are set, so billing has no CI gate yet.
3. **Blob-report upload success is not a test result.** See section 4.3.
4. **Live tests have no CI job.** Model-provider regressions are caught only when
   someone runs `npm run test:live`.
5. **Frontend liveness specs depend on the real backend.** A backend outage shows up
   as a red E2E run even when the portal code is fine. Read the `health` project first
   when a liveness test fails.
6. **The `DIAGNOSE` / `EXPOSE` labels are not defined in this file.** See section 3.3.

---

## 8. Where to look next

- `docs/wiki-portal/entity-playwright-e2e.md`: the E2E entity page. The Playwright
  config links to it.
- `__tests__/db-parity/README.md`: how the parity suite works.
- `docs/manual-setup-todo.md`: secrets and one-time setup the workflows depend on.
- `docs/stripe-todo.md`: why billing preflight is not in CI.
- `docs/clerk-dev-to-prod.md`: why E2E uses the dev Clerk instance.
