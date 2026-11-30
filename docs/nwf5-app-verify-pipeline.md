# Pipeline 5 (`nwf5`): 1 PM hydrate, verify and email

**Status:** code shipped in this PR. Not yet deployed. Setup steps are in §4.
**Audience:** the owner/developer.
**Last updated:** 2026-10-09

A Modal app that runs **weekdays at 13:00 America/New_York**. It checks the whole app, refreshes the data that is correct to refresh mid-session, checks again, emails users their digest, and emails the owner a report through Resend. It is the first slice built cloud-only from the start, per [`cloud-only-mode.md`](cloud-only-mode.md): config comes from Modal Secrets, every target is the portal's public HTTPS surface, nothing is read from local files, it never calls yfinance, and `PORTAL_URL` has no default.

Related: [`fin-api-and-4th-aws-modal-pipeline.md`](fin-api-and-4th-aws-modal-pipeline.md) §4 lists pipelines 1–4.

---

## 1. Where it fits

| # | Pipeline | Runs on | Owns |
|---|---|---|---|
| 1 | GitHub Actions | GitHub runners | universe hydration (nightly cards), paper portfolios, followed tickers, precompute, backups, CI |
| 2 | GCP | Cloud Run + Firestore | gcp3 `/signals`, holdfold, mcp-finance1 |
| 3 | Modal | Modal | free-model refresh, homebase apps |
| 4 | AWS-Modal (`nwf4`) | Modal + DynamoDB + Neon | Alpaca news ingest and scoring, live-price poller |
| **5** | **App verify (`nwf5`)** | **Modal, cron 13:00 ET, Mon–Fri** | **App-wide verification, midday live-price hydration, the owner report email, and the user digest fan-out** |

## 2. What one run does

| Step | Call | Notes |
|---|---|---|
| 1. Verify (before) | `GET /api/pipeline/app-verify` (Bearer `CRON_SECRET`) | Read-only Neon pass graded by `lib/app-verify.ts`. Checks: card freshness in trading days, card coverage of the active universe, live-price age, precompute-ai, signal digest cache, paper runs, grounding pack. Monday runs allow 48 extra hours for the weekend. |
| 2. Dependencies + pages | `GET /api/health`, 8 public pages, 3 protected pages | Public pages must not return 4xx or 5xx. Protected pages only need to avoid 5xx, because a redirect to sign-in is correct. |
| 3. Hydrate | Alpaca `/v2/stocks/snapshots` (`feed=iex`, 150 symbols per call), then `POST /api/signals/live` (Bearer `PORTAL_PUSH_SECRET`) | Covers every active ticker in `ticker_universe`, about 1,033 today, where nwf4's poller covers about 250. `BRK-B` is sent to Alpaca as `BRK.B` and stored back as `BRK-B`. If Alpaca fails, the run fails closed with no fallback vendor. |
| 3b. Cards | none | **Deliberately not re-run.** `scripts/hydrate-local.mjs` fetches daily bars with no `end` date, so at 13:00 it would build every card from today's unfinished bar. Stale cards are reported and left for the 18:30 ET run (`hydrate-universe.yml`). |
| 4. Verify (after) | same as step 1 | The report email lists the checks that hydration fixed. |
| 5. User emails | `POST /api/pipeline/email-digest` | Sends `"daily"` every run and `"weekly"` on Mondays. Recipients come from Clerk `retentionPrefs.emailDigest`; an unset preference counts as weekly. It uses Resend's batch endpoint (100 emails per call). **Nothing is sent until `USER_EMAILS_ENABLED=true`** is set on Vercel. Until then it reports how many users are eligible. |
| 6. Report | `POST /api/pipeline/app-report` | Writes a `pipeline_run_log` row (`pipeline = 'app-verify'`) and sends a Resend email to `OPS_REPORT_EMAILS`, falling back to `NULOGDASH_ADMIN_EMAILS`. |

The Modal run is marked **failed** if any after-hydration check, page or dependency is `fail`, or if the report could not be delivered. That happens after the email goes out, so a red run shows up both in the inbox and in `modal app logs nwf5`.

**What the container holds:** `PORTAL_URL`, `CRON_SECRET`, `PORTAL_PUSH_SECRET` and the Alpaca data key. It never holds a database URL or the Resend key. Email is sent from Vercel, where `RESEND_API_KEY` lives, the same way hydration writes through the portal.

## 3. Verified before shipping

All checks were run locally and read-only (see `exhaust-local-first`):

- `readAppSnapshot()` + `evaluateSnapshot()` ran against **prod Neon, read-only** on 2026-10-09 12:17 ET. Results:
  - cards 1008/1033 (98%)
  - live prices: 251 tickers
  - precompute 10h old
  - signal digest **41h old (warn)**
  - grounding pack **empty (0 rows)**. This was a real finding. It is graded `warn`, not `fail`, so the pipeline isn't red every day over a known gap.
- `_alpaca_snapshots()` from the Modal module ran against **live Alpaca** with `AAPL, BRK-B, SPY, ZZZZQ`. Three returned prices, `BRK-B` came back under its hyphenated name, and `ZZZZQ` was reported missing.
- The `PORTAL_URL` loopback guard was tested and rejects `http://localhost:3000`.
- Unit tests: 14 in `__tests__/app-verify.test.ts` (thresholds, the Monday allowance, report parsing and escaping, digest cadence, recipient parsing).

**Not verified:** the three new portal routes against a deployed Vercel build, a real Resend send, and a real Modal cron fire. Those need §4.

## 4. Setup (terminal-ready)

Do these steps in order **after this PR merges and Vercel has deployed it**.

**Step 1: preflight.**

```bash
cd ~/code/nuwrrrld-portal
export PATH="/opt/homebrew/Caskroom/miniforge/base/bin:$PATH"
modal --version && modal secret list | grep -E 'nuwrrrld-market|nuwrrrld-verify'
vercel env ls production 2>&1 | grep -E 'RESEND_API_KEY|CRON_SECRET|PORTAL_PUSH_SECRET|OPS_REPORT_EMAILS|USER_EMAILS_ENABLED'
grep -cE '^(CRON_SECRET|PORTAL_PUSH_SECRET)=.+' .env.local
```

Expect: a Modal version, a `nuwrrrld-market` row (no `nuwrrrld-verify` yet), `CRON_SECRET` and `PORTAL_PUSH_SECRET` listed on Vercel (`RESEND_API_KEY` **not** yet listed as of 2026-10-09), and `2` from the last line.

**Step 2: create the Resend key and verify the sending domain.**

🖱 **Dashboard:** https://resend.com/domains → **Add domain** → `financial.nuwrrrld.com` → add the DNS records it shows (SPF/DKIM) at your DNS host and wait for **Verified**. Then go to https://resend.com/api-keys → **Create API key** with **Sending access**, and copy it. Don't paste it into chat.

Push it to Vercel production. The value is never echoed or stored in history:

```bash
cd ~/code/nuwrrrld-portal
read -rs "RK?Paste Resend API key (hidden): " && echo && printf %s "$RK" | vercel env add RESEND_API_KEY production && unset RK
```

**Step 3: optionally set the report recipients.** If you skip this, the report goes to `NULOGDASH_ADMIN_EMAILS`.

```bash
cd ~/code/nuwrrrld-portal
read -r "OPS?Report recipients (comma-separated): " && printf %s "$OPS" | vercel env add OPS_REPORT_EMAILS production && unset OPS
```

The new env vars take effect after the next deploy:

```bash
cd ~/code/nuwrrrld-portal && vercel --prod
```

**Step 4: create the `nuwrrrld-verify` Modal Secret.** It is built from `.env.local` through a private temp file and never printed.

```bash
cd ~/code/nuwrrrld-portal
export PATH="/opt/homebrew/Caskroom/miniforge/base/bin:$PATH"
umask 077 && TMP=$(mktemp) && \
  { echo "PORTAL_URL=https://financial.nuwrrrld.com"; echo "NWF_RUNTIME=prod"; \
    grep -E '^(CRON_SECRET|PORTAL_PUSH_SECRET)=' .env.local; } > "$TMP" && \
  modal secret create nuwrrrld-verify --from-dotenv "$TMP"; rm -f "$TMP"
```

Expect `Created secret nuwrrrld-verify`. If the local `CRON_SECRET` or `PORTAL_PUSH_SECRET` differs from Vercel production's, Step 6 shows `HTTP 401` rows. In that case, re-run with the production values and `--force`.

**Step 5: deploy.**

```bash
cd ~/code/nuwrrrld-portal
export PATH="/opt/homebrew/Caskroom/miniforge/base/bin:$PATH"
modal deploy deploy/app-verify/modal_app.py
```

Expect `App deployed` and a `run` function with schedule `0 13 * * 1-5` in `America/New_York`.

**Step 6: dry run.** This makes no writes and sends no user email. It does send the owner report.

```bash
cd ~/code/nuwrrrld-portal
export PATH="/opt/homebrew/Caskroom/miniforge/base/bin:$PATH"
modal run deploy/app-verify/modal_app.py --dry-run
```

Expect a final dict with `overall` and `report: {status: 200, logged: true, email: {sent: true, ...}}`. The report email should arrive with `(dry run)` in the subject.

**Step 7: verify the run log row.** This is a read-only query.

```bash
cd ~/code/nuwrrrld-portal && node --env-file=.env.local -e "
const {neon}=require('@neondatabase/serverless');const sql=neon(process.env.DATABASE_URL);
sql\`SELECT run_at, dry_run, summary->>'overall' AS overall FROM pipeline_run_log WHERE pipeline='app-verify' ORDER BY run_at DESC LIMIT 3\`.then(r=>console.table(r))"
```

Expect at least one row with `dry_run = true`.

**Step 8: turn on user digest emails.** Do this when you're ready for real users to receive mail.

```bash
cd ~/code/nuwrrrld-portal && printf true | vercel env add USER_EMAILS_ENABLED production && vercel --prod
```

Verify on the next run (or `modal run deploy/app-verify/modal_app.py`). The report's **User emails** rows should read `sent N/N` instead of `not sent (USER_EMAILS_ENABLED is not true)`.

## 5. Caveats

- **The shared Alpaca rate budget is not reserved.** The market-data rule says every Alpaca caller should reserve tokens from DynamoDB `nwf_rate_budget`, but no shared reservation helper exists in any pipeline yet (nwf4 only declares the table). nwf5 makes about 7 snapshot calls per run, 0.4 s apart. When nwf4 ships the helper, nwf5 should use it.
- **`live_prices` has no `source`/`feed` column**, so rows from nwf5 (Alpaca IEX snapshots) can't be told apart from nwf4 or Finnhub WS rows. Adding the column is a migration that needs its own confirmation-gated PR (see fin-api doc §3.1).
- **The user fan-out scans Clerk with `getUserList`** (500 per page, capped at 2,000 users). That's fine at founding-user scale. Past that it needs a queue.
- **Trial-nudge and launch-reminder emails are not part of this pipeline yet.** Trial nudges need the trial-end date, which lives in Stripe/Clerk and isn't joined anywhere. This is a follow-up.
- **`NWF_RUNTIME=prod`** is written into the secret to declare intent, but nothing enforces it yet. The guard from `cloud-only-mode.md` §3.3 is still a proposal. nwf5 does enforce its own loopback check on `PORTAL_URL`.
