# Cloud-only mode — running a slice (or all) of NuWrrrld with no laptop in the loop

**Status:** design + rollout plan. Nothing in §4–§6 is built yet; §2 and §3 describe what exists today.
**Audience:** the owner/developer.
**Last updated:** 2026-10-08

**One-line goal:** be able to say "this slice runs in cloud-only mode" and have it be *structurally true* — no `.env.local`, no `localhost`, no local files, no local SQLite, no laptop-triggered writes — with a check that fails loudly when it stops being true.

Related: [`nuwrrrld-modal-architecture.md`](nuwrrrld-modal-architecture.md), [`fin-api-and-4th-aws-modal-pipeline.md`](fin-api-and-4th-aws-modal-pipeline.md) (§4 four pipelines, §5 the AWS-Modal pipeline), [`modal-deployment-and-local-triggering.md`](modal-deployment-and-local-triggering.md), [`local-sqlite-backup-and-offline-dev.md`](local-sqlite-backup-and-offline-dev.md), [`dev-data-hydration.md`](dev-data-hydration.md).

---

## 1. What "cloud-only" means here

A slice is cloud-only when **all five** hold:

| # | Property | Violated by |
|---|---|---|
| 1 | **Config comes from the host**, never a file on disk. Modal Secrets, Vercel env, GitHub secrets. | reading `.env.local`, `os.path.expanduser`, `--env-file` |
| 2 | **Network targets are cloud URLs.** No `localhost`, `127.0.0.1`, tunnels. | `--local` in `local-trigger.mjs`, `next dev` as an upstream |
| 3 | **State lives in cloud stores**: Neon, DynamoDB, Modal Volumes/Dict/Queue. | local SQLite backups, `tmp/`, `backups/` |
| 4 | **Triggers are cloud-scheduled** (`modal.Cron`, GitHub `schedule:`, Vercel cron). A laptop may *observe*, never *drive* the steady state. | a pipeline that only runs when someone types a command |
| 5 | **It has its own data**, seeded and migrated from code, not copied from a laptop. | "works because my dev DB happens to have the rows" |

Local stays valuable for development. The point is to make the boundary explicit so a cloud slice can't silently depend on the local side.

---

## 2. Where each piece lives today

Grounded in the repo as of this date.

| Piece | Where it runs | Config source | Already cloud-pure? |
|---|---|---|---|
| Next.js app + `/api/*` routes | Vercel | Vercel env (`lib/env.ts` zod schema) | Yes (prod). `next dev` is the local twin. |
| `deploy/aws-modal-news` (app `nwf4`, 4th pipeline) | Modal | Modal Secrets `nuwrrrld-market`, `nuwrrrld-db`, `nuwrrrld-aws` | **Yes.** No local paths; Neon via `DATABASE_URL`, DynamoDB via boto3, Volumes `nwf4-raw` / `nwf4-models`. |
| `deploy/universe-hydration` | Modal (`modal.Cron("5 0 * * *")`) | Secret `nuwrrrld-hydration` | **Yes.** Holds no DB URL; POSTs to the portal (`PORTAL_URL`, `PORTAL_PUSH_SECRET`). |
| `deploy/precompute-ai` | Modal, no schedule (GHA owns the cron today) | Secret `nuwrrrld-precompute` | Yes, but trigger is GitHub Actions. |
| `deploy/free-model-refresh` | Modal (`Mondays 09:00 UTC`) | Secret `free-model-refresh` | Mostly: `add_local_file` bakes a script in at *build* time only. |
| `.github/workflows/*.yml` (hydrate, precompute, paper, backup, CI…) | GitHub runners | GitHub secrets | Yes. |
| Neon Postgres | Neon | `DATABASE_URL` | Cloud, but one shared database — see §3 gap A. |
| `scripts/local-trigger.mjs`, `hydrate-dev.mjs`, `hydrate-local.mjs`, `nulogdash*.mjs`, `local-signal-report.mjs` | Laptop | `.env.local` | **Local by design.** |
| `scripts/backup-to-sqlite.mjs` + `lib/db/schema.sqlite.sql` | GHA artifact / laptop | — | Cloud-produced, local-consumed. |
| `lib/*-local.ts` (`portfolio-health-local`, `signal-chat-local`) | Vercel runtime | Neon | Not "local" in the sense here — these are *portal-local fallbacks* for upstream routes that gcp3 never deployed. Cloud-pure. |

**Takeaway:** the Modal apps are already ~cloud-only. The leaks are (a) shared database, (b) ad-hoc laptop triggering, (c) no declared mode, so nothing checks any of it.

### Gaps that stop "all the data in cloud only"

- **A. One Neon database for everything.** `pipeline-db-guard.ts` tries to keep local live-runs off prod via `PRODUCTION_DB_HOST`, but it is **opt-in and inert when unset**. There's no dedicated cloud-only dataset to point a slice at.
- **B. No mode concept.** `lib/env.ts` validates *presence* of vars, not *where they point*. Nothing says "this process must not touch localhost."
- **C. Seeding is laptop-flavored.** `hydrate-dev.mjs` (synthetic data) and `seed-*.mjs` run from a checkout with `.env.local`. There's no one-command "bring up a fresh cloud dataset."
- **D. Triggering is laptop-flavored.** `local-trigger.mjs` Path C/D and `modal run` from a terminal are how slices get exercised.

---

## 3. Design

### 3.1 Three planes, one rule

```
LOCAL PLANE            CLOUD PLANE (cloud-only slices)        SHARED, READ-ONLY
-----------            ---------------------------------      ------------------
next dev               Modal apps (nwf4, hydration, ...)      Alpaca / Finnhub APIs
.env.local             Modal Secrets (purpose-scoped)         OpenRouter
hydrate-dev.mjs        Neon branch  `cloud`  (own data)       Clerk (identity)
local SQLite           DynamoDB nwf_* tables
nulogdash admin        Modal Volumes / Dict / Queue
                       Vercel Preview env (points at `cloud`)
```

**The rule:** the cloud plane never imports from, reads from, or calls into the local plane. The local plane may *call* the cloud plane (to observe or to trigger a dry-run), but through the same public/HTTPS surface any client uses.

### 3.2 A declared mode: `NWF_RUNTIME`

One env var, three values, one module that owns the meaning:

| `NWF_RUNTIME` | Meaning | Where it's set |
|---|---|---|
| `local` (default when unset) | Laptop dev. Today's behavior, unchanged. | nowhere (default) |
| `cloud` | Cloud-only slice. Guards below are enforced, not advisory. | Modal Secret, Vercel Preview env, GHA workflow `env:` |
| `prod` | The real thing. Same guards as `cloud` plus prod-DB write permission. | Vercel Production env, Modal prod secrets |

Add `NWF_RUNTIME` to the zod schema in `lib/env.ts` as `z.enum(["local","cloud","prod"]).default("local")`, and mirror it in Python as one small helper shared by the Modal apps (the repo already keeps per-app helpers; a copy per app avoids a cross-app import, matching the "purpose-scoped" convention).

### 3.3 What `cloud` mode enforces (fail closed, not warn)

A single guard module — extend `lib/pipeline-db-guard.ts` rather than adding a second one — exposing `assertCloudOnly(context)`:

1. **No loopback targets.** Every configured URL (`PORTAL_URL`, `MCP_BACKEND_URL`, `SIGNALS_ENGINE_URL`, `DATABASE_URL` host) must not resolve to `localhost`, `127.0.0.1`, `::1`, or `*.local`.
2. **Database is the cloud branch.** `DATABASE_URL` host must equal `CLOUD_DB_HOST`. In `cloud` mode it must **not** equal `PRODUCTION_DB_HOST` (this makes the existing opt-in guard structural for cloud slices instead of habit).
3. **No local-file config.** In Python: refuse if `NWF_RUNTIME=cloud` and any of `.env`, `.env.local` is present in the working directory of the container (it shouldn't be; the check catches an image that accidentally baked one in).
4. **Market data: Alpaca only.** Per the global `market-data-fallback` rule: on cloud hosts, skip yfinance; if Alpaca can't serve a ticker, mark it missing.
5. **Writes are idempotent and tagged.** Rows written in `cloud` mode carry the runtime (`source` / `runtime` column or `meta` JSON) so cloud-only data is distinguishable from prod and from local-seeded rows.

`local` mode keeps today's behavior. `assertCloudOnly` is a no-op unless `NWF_RUNTIME` is `cloud` or `prod`.

### 3.4 Cloud-only data: a dedicated Neon branch

Neon branches are copy-on-write, so a `cloud` branch is cheap and isolated:

- **`main`** — production (`PRODUCTION_DB_HOST`).
- **`cloud`** — the cloud-only dataset. Created from a *schema-only* state (see §5 step 2) so it starts empty and is filled by the pipelines themselves, not by copying prod rows. That keeps property #5 honest: the slice proves it can produce its own data.
- **`dev`** (optional) — what laptops use. Keeping it separate from `cloud` means local experiments can't pollute a cloud slice.

Non-relational state is already cloud: DynamoDB `nwf_*` tables (use a distinct `NWF_DYNAMO_TABLE_PREFIX`, e.g. a `cloud_` prefix, so a cloud slice has its own cursors/locks/rate budget), and Modal Volumes (`nwf4-raw`, `nwf4-models` — name a separate Volume per runtime if you want isolation; models are read-only weights and can be shared).

**Rate budget is the one thing that must stay shared:** all pipelines use one Alpaca key (~200 req/min). Do not give a cloud slice its own `nwf_rate_budget` counter — that would double-spend the key. Share the counter; isolate everything else.

### 3.5 Which slice first

Start with the **4th pipeline (`nwf4`, `deploy/aws-modal-news`)**. Reasons:

- It's the newest, so least entangled with laptop habits.
- Its three dependencies (Alpaca, DynamoDB, Neon) are all cloud services reachable from Modal with purpose-scoped secrets already defined.
- Its own docs already describe it as "alongside, not in place of" the others, so a runtime split doesn't contradict anything.
- Only the `smoke` job exists today; ingest/scoring/poller jobs are "one job per PR." Each new job can be born cloud-only instead of being retrofitted.

Second: `universe-hydration`, which is already schedule-driven and holds no DB URL (it posts through the portal), so it only needs the portal side pointed at the `cloud` branch (a Vercel Preview deployment) to be fully isolated.

Leave `precompute-ai` for last — its cron deliberately lives in GHA to avoid double-scheduling, and moving it is a separate decision.

---

## 4. Boundaries to enforce in code review

Put these in the PR checklist for anything under `deploy/` or touching `lib/env.ts` / the guard:

- [ ] No `localhost` / `127.0.0.1` / `os.path.expanduser` / `Path.home()` in `deploy/**` (the grep in §6 automates this).
- [ ] New secret names are purpose-scoped; a job gets only the Modal Secrets it uses.
- [ ] A new Modal job reads config via `os.environ[...]` (KeyError on missing), never `os.environ.get(..., "<localhost default>")`. Note `PORTAL_URL` defaults to the prod hostname in `universe-hydration` and `precompute-ai` today — in `cloud` mode that default is a hazard (a cloud slice silently posting to prod). §5 step 6 removes the default when `NWF_RUNTIME=cloud`.
- [ ] Anything that writes is idempotent (upsert keyed on natural key), so a cloud re-run is safe.
- [ ] Nothing in `deploy/**` imports from `scripts/` (those are laptop tools).

---

## 5. Rollout — terminal-ready steps

Each step is one paste, with the expected result. Commands were checked against the repo's own docs/scripts; the two that touch Neon/Modal account state are marked **account change**. Do steps in order; each leaves the system working.

### Step 1 — preflight (read-only)

```bash
cd ~/code/nuwrrrld-portal
git branch --show-current
grep -oE '^(DATABASE_URL|PRODUCTION_DB_HOST|ALPACA_API_KEY|ALPACA_API_SECRET)=' .env.local | sort -u
modal --version
modal secret list
```

Expect: your working branch; the four variable *names* present (values are never printed); a Modal version; and secrets including `nuwrrrld-market`, `nuwrrrld-db`, `nuwrrrld-aws`, `nuwrrrld-hydration`. (Per the Modal env note in `deploy/aws-modal-news/modal_app.py`, only the `main` Modal environment exists — don't pass `--env`.)

### Step 2 — create the `cloud` Neon branch (account change, additive)

🖱 **Dashboard:** https://console.neon.tech → your project → Branches → **Create branch** → name `cloud`, parent = production, **"Schema only"** (so no prod rows are copied). Copy the pooled connection string for `cloud` — don't paste it into chat.

Then store it without it passing through the terminal history or chat — create a *new* Modal Secret so existing `nuwrrrld-db` (prod) is untouched:

```bash
read -rs "CLOUD_DB?Paste cloud-branch DATABASE_URL (hidden): " && echo
modal secret create nuwrrrld-db-cloud DATABASE_URL="$CLOUD_DB" NWF_RUNTIME=cloud
unset CLOUD_DB
```

Expect: `Created secret nuwrrrld-db-cloud`. (zsh syntax; this is your shell per the environment.)

Verify the schema exists on the new branch without printing the URL:

```bash
modal run deploy/aws-modal-news/modal_app.py::smoke
```

> That run still uses `nuwrrrld-db` (prod) until Step 5 repoints it — so treat this as the *baseline* before the switch, not a cloud-branch check.

### Step 3 — add the mode + guard (code change, one PR)

Branch off `origin/main` (the working tree has unrelated uncommitted files — use a worktree per `one-session-one-worktree`):

```bash
cd ~/code/nuwrrrld-portal
git fetch origin main
git worktree add ../nuwrrrld-portal-cloud-mode -b feat/cloud-only-mode origin/main
cd ../nuwrrrld-portal-cloud-mode
```

Then implement (one commit each, in order):

1. `lib/env.ts` — add `NWF_RUNTIME` (`local|cloud|prod`, default `local`) and `CLOUD_DB_HOST` (optional).
2. `lib/pipeline-db-guard.ts` — add `assertCloudOnly(context)` per §3.3 items 1–2; no-op unless the runtime is `cloud`/`prod`. Keep the "never log connection strings, only hosts" rule the file already states.
3. `deploy/aws-modal-news/modal_app.py` — a small `_assert_cloud_only()` called at the top of each job (items 1–4 in Python); `smoke` calls it too.
4. Tests: `__tests__/pipeline-db-guard.test.ts` cases — cloud mode + localhost URL → throws; cloud mode + prod host → throws; `local` mode → allows everything (regression guard for today's behavior).

Verify:

```bash
npm test -- pipeline-db-guard
npx tsc --noEmit
```

Expect: new cases pass; no type errors.

### Step 4 — migrate and seed the `cloud` branch from code

`db-migrate.mjs` reads `DATABASE_URL` from the environment (`npm run db:migrate` passes `--env-file=.env.local`). To run it against `cloud` **without** putting that URL in `.env.local`, inject it for one command only:

```bash
read -rs "CLOUD_DB?Paste cloud-branch DATABASE_URL (hidden): " && echo
DATABASE_URL="$CLOUD_DB" node scripts/db-migrate.mjs
unset CLOUD_DB
```

Expect: migration output ending without errors. (Re-running is expected to be a no-op, but check the script's own header before running twice — I haven't audited its idempotence here.)

Data seeding is deliberately **not** `hydrate-dev.mjs` (synthetic data, laptop script, refuses cloud hosts without `--force`). For `cloud`, data should come from the pipelines themselves — universe hydration and the nwf4 jobs — so step 5 does that.

### Step 5 — point one Modal app at the cloud dataset (account change)

In `deploy/aws-modal-news/modal_app.py`, swap `db_secret = modal.Secret.from_name("nuwrrrld-db")` for a name chosen from `NWF_RUNTIME` at deploy time, or — simplest and most explicit — deploy a **second app** from the same file with a different app name and secrets (`nwf4-cloud`, `nuwrrrld-db-cloud`, a `cloud_`-prefixed `nuwrrrld-aws-cloud`). Two apps means prod `nwf4` is never at risk.

```bash
modal deploy deploy/aws-modal-news/modal_app.py   # only after the app-name/secret change is merged
modal run deploy/aws-modal-news/modal_app.py::smoke
```

Expect: smoke reports Alpaca, DynamoDB tables, and Neon all reachable, using the cloud secrets.

### Step 6 — remove the silent-prod default

`deploy/universe-hydration/modal_app.py:76` and `deploy/precompute-ai/modal_app.py:56` default `PORTAL_URL` to the production hostname. In cloud mode make it required:

```python
def _portal_url() -> str:
    url = os.environ.get("PORTAL_URL")
    if url is None and os.environ.get("NWF_RUNTIME") == "cloud":
        raise RuntimeError("NWF_RUNTIME=cloud requires PORTAL_URL (no default to production)")
    return (url or "https://financial.nuwrrrld.com").rstrip("/")
```

(Match the exact function shape in each file when implementing.)

### Step 7 — a Vercel Preview that talks only to `cloud`

🖱 **Dashboard:** Vercel → project → Settings → Environment Variables → add `DATABASE_URL` (cloud-branch string), `NWF_RUNTIME=cloud`, `CLOUD_DB_HOST=<cloud branch host>` scoped to **Preview** only. Then verify the scope without printing values:

```bash
vercel env ls preview | grep -E 'DATABASE_URL|NWF_RUNTIME|CLOUD_DB_HOST'
```

Expect: all three listed under Preview, none under Production.

### Step 8 — verify the slice is actually cloud-only

Run the static check from §6, then a trigger that does **not** originate from the laptop:

```bash
node scripts/check-cloud-only.mjs
modal run deploy/aws-modal-news/modal_app.py::smoke
```

Expect: check exits 0; smoke passes with `NWF_RUNTIME=cloud` set by the secret. For the strongest evidence, read the logs of a scheduled run you did *not* start by hand: `modal app logs nwf4-cloud`.

---

## 6. The enforcement script (to build)

`scripts/check-cloud-only.mjs` — static, read-only, exit 1 on any hit. It needs no secrets and can run in CI (`ci.yml`) on every PR so the property doesn't rot.

What it greps, in `deploy/aws-modal-news/**` and any path listed as cloud-only in a small `cloud-slices.json`:

| Pattern | Why |
|---|---|
| `localhost`, `127\.0\.0\.1`, `0\.0\.0\.0` | property 2 |
| `\.env(\.local)?` | property 1 |
| `expanduser`, `Path\.home`, `/Users/` | property 1 |
| `sqlite3?`, `\.sqlite` | property 3 |
| `yfinance`, `import yf` | market-data-fallback on cloud hosts |
| `from scripts`, `import scripts` | cloud code must not depend on laptop tools |
| `os\.environ\.get\(["']PORTAL_URL["'],` with a literal fallback | silent-prod default |

Allowlist by exact `file:line` with a reason in `cloud-slices.json` (comments and doc strings that *mention* these words will otherwise false-positive — `deploy/aws-modal-news/modal_app.py` has a docstring mentioning `.env`-style secrets, for example; confirm on first run).

Initial run against today's code should be the baseline: the quick grep done while writing this doc found no loopback/home-dir/`.env`/sqlite/yfinance hits in `deploy/*/modal_app.py`, only the two `PORTAL_URL` prod-hostname defaults and one build-time `add_local_file` in `free-model-refresh` (not in scope for the first slice).

---

## 7. What stays local, on purpose

| Thing | Why it stays local |
|---|---|
| `next dev`, `.env.local`, Playwright | development loop |
| `hydrate-dev.mjs` | synthetic data so `npm run dev` renders without a live backend; correctly refuses prod |
| `nulogdash*` (admin sweep/report) | dev-only operator tooling (see the nulogdash docs) |
| `local-trigger.mjs` | an *observer/driver for dev*; in cloud mode it should only ever be used with `--print` or against a Preview URL |
| SQLite backups | a cloud-produced artifact for offline reading; a cloud slice never reads it |

---

## 8. Caveats / not verified

- **Nothing in §3–§6 exists yet.** `NWF_RUNTIME`, `assertCloudOnly`, `CLOUD_DB_HOST`, `check-cloud-only.mjs`, the `nwf4-cloud` app, and the `nuwrrrld-db-cloud` secret are proposals.
- I did not run any command in §5; they were checked by reading the repo's scripts and docs, not executed. `scripts/db-migrate.mjs` idempotence and its exact env handling should be read before Step 4.
- `neonctl` could do Step 2 from the terminal, but I didn't confirm it's installed or authenticated here, so Step 2 is a dashboard step.
- The Neon "schema only" branch option and its availability depend on your plan/project settings; if unavailable, create the branch normally and truncate data tables — but that is destructive-adjacent on the *new* branch only and should be confirmed before doing it.
- A separate DynamoDB table prefix assumes the IAM policy on `nuwrrrld-aws` can be extended to the new prefix; the current credential is scoped to exactly the six `nwf_*` tables, so a `cloud_`-prefixed set needs new tables **and** a policy change (🖱 AWS console / `NWF1a` admin profile).
- The DynamoDB free tier cap (≤25 RCU/WCU total, provisioned) is shared: a second set of tables spends from the same 25. Budget before creating them.
- Clerk has no cloud/dev split here beyond the existing dev-vs-prod instance ([`clerk-dev-to-prod.md`](clerk-dev-to-prod.md)); Preview deployments inherit whichever Clerk instance Vercel's Preview env names.
