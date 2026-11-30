# NWF local SQL write path — session note

**Checked:** 2026-10-23  
**Scope:** local NWF signal runs, SQL persistence, and whether the resulting data is used by the Vercel portal.

## Summary

There are two distinct local workflows in the docs and code:

1. The homebase `locrun.py` runner writes signal results to Firestore, can push a digest to the portal's `/api/signals/refresh` endpoint, and generates a local HTML report. Its visible storage/push code does not write to SQL directly.
2. The portal's `/api/signals/refresh` endpoint receives that digest on the deployed portal, puts it in an in-process cache, and attempts a durable insert into the portal's Neon/Postgres `signal_digest_cache` table. After a cold start, the read path can use that row as fresh only while it is under 15 minutes old; otherwise it tries the live gcp3 backend and then may serve an older row marked degraded. This is a local runner causing a remote SQL write through Vercel; it is not a local SQL database write.

By default, `locrun.py --push` targets `https://financial.nuwrrrld.com`, so it targets production unless `EXPO_PUBLIC_PORTAL_URL` is set to another portal. The local runner's Firestore write is on by default unless `--no-firestore` is passed; portal push is opt-in via `--push`.

The portal repository also has a local SQLite backup tool, but that creates a read-only snapshot from Neon. The app does not read or write that SQLite file. A live SQLite-backed local dev server is documented as scoped, not implemented.

## Claim ledger

| Claim | Evidence | Status / limit |
|---|---|---|
| `locrun.py` is a local signal pipeline and has Firestore and portal-push stages. | [`locrun.py`](../../homebase/nwf-frontend-automation-docs/locrun.py) documents the stages and CLI flags; see `write_firestore`, `push_portal`, and the main flow. | Code is present; this does not prove a particular run completed successfully. |
| The local runner's Firestore write and portal push are separate operations. | `locrun.py` has distinct Firestore batch commit and portal POST functions. [`refresh-signals.py`](../../homebase/nwf-frontend-automation-docs/refresh-signals.py) exposes separate `--firestore` and `--push` flags. | In `locrun.py`, Firestore runs by default unless disabled; portal push is opt-in. In `refresh-signals.py`, both are opt-in. A Firestore write does not establish a successful portal push. |
| The portal push endpoint attempts to persist the posted digest in Neon/Postgres. | [`app/api/signals/refresh/route.ts`](../app/api/signals/refresh/route.ts) validates the request, warms `globalDigestCache`, and calls `saveDigest`. [`lib/digest-cache-db.ts`](../lib/digest-cache-db.ts) inserts into `signal_digest_cache`. | `saveDigest` catches database errors; the endpoint still responds with `cached: true`. Each successful insert adds a row; it is not an upsert. A response alone is not proof of SQL persistence. |
| The Vercel portal has a read path for the durable digest row. | [`lib/digest-cache.ts`](../lib/digest-cache.ts) loads a global Neon digest if it is within the 15-minute TTL, fetches live gcp3 data if needed, saves successful fetches, and falls back to stale Neon data marked degraded. [`app/api/signals/digest/route.ts`](../app/api/signals/digest/route.ts) and [`app/dashboard/signals/page.tsx`](../app/dashboard/signals/page.tsx) use that shared function. | A pushed row older than 15 minutes is not served as fresh. This is not exclusively a read-after-local-push path. |
| Local SQLite is not currently the portal's live SQL store. | [`docs/local-sqlite-backup-and-offline-dev.md`](local-sqlite-backup-and-offline-dev.md) §0–1 states the SQLite backup is a point-in-time Neon export the app never reads, and §4 says a live SQLite-backed local dev server is not built. | This describes the portal app. It does not cover unrelated local SQLite files in other projects. |
| Workflow-shaped local reproductions can target a local/preview portal and a dev Neon branch. | `docs/local-sqlite-backup-and-offline-dev.md` §2.2 describes running the documented GHA workflow routes/scripts against a local dev server or preview and a dev-safe `DATABASE_URL`. | This does not discuss `locrun.py` or prove that its `/api/signals/refresh` target is configured that way. Do not interpret it as a local disk SQL write; the DB is a Neon branch. |

## Direct answer

If “local SQL write” means “does the local NWF runner write into a local SQL database?” — the source inspected here does not show that. `locrun.py` writes Firestore and optionally POSTs the digest to the portal. That POST can cause a **remote Neon write** in the deployed portal. If “local” means running the Next.js portal locally, a local route can write to the Neon database named by `DATABASE_URL`; the local SQLite snapshot is not wired as that database.

## What would prove a particular run end to end

For one identified run, collect evidence for each separate boundary:

1. `locrun.py` output showing the Firestore batch commit (when enabled).
2. Portal POST response and Vercel function logs for `/api/signals/refresh`.
3. A read-only SQL query against the intended Neon branch showing the matching `signal_digest_cache.generated_at` and payload.
4. A read of `/api/signals/digest` or the rendered dashboard showing the same digest timestamp/content.

None of those per-run artifacts was examined for this note, so this document describes code paths, not proof that a particular local run traversed them. In particular, `locrun.py` logs non-2xx portal responses instead of raising, and the portal's SQL save is best-effort; verify the SQL row independently.

## Independent claim check

Claude Sonnet reviewed the cited source files read-only on 2026-10-23. It found no flatly inaccurate claim, and recommended the caveats now included above: the 15-minute fresh-read TTL, the production URL default, Firestore's default-on behavior in `locrun.py`, and the best-effort/non-deduplicating SQL insert. It also confirmed that the SQLite reproduction guide is not specific to `locrun.py`. No live run, SQL query, or Vercel log was checked in that review.

## Live SQL spot check

**Checked:** 2026-10-23 19:07 UTC. A read-only query against the Neon production/default branch selected only timestamps, source labels, period labels, and signal counts from `signal_digest_cache`.

- Newest row overall: `2026-10-07T23:27:13.959Z`, source `alpaca-sip-local`, 53 signals.
- Newest row with the homebase runner's `yfinance-local` source marker: `2026-07-15T13:18:03.564Z`, 9 signals.
- The matching source marker confirms a stored digest shaped like the local runner's payload, but it does not distinguish `locrun.py` from `refresh-signals.py` or identify a particular invocation. No newer `yfinance-local` row appeared in the 10 newest rows.
- This row is far outside the 15-minute fresh-read window. It proves a historical matching row exists; it does not prove a recent run, recent Vercel POST, or current frontend display. Vercel runtime logs were not checked because the CLI's `vercel logs` view only streams current logs for up to five minutes; a historical dashboard log query remains unchecked.

## Related docs

- [`docs/local-sqlite-backup-and-offline-dev.md`](local-sqlite-backup-and-offline-dev.md) — backup vs live local DB and how workflow-shaped data can be reproduced.
- [`docs/modal-pipeline-status.md`](modal-pipeline-status.md) — current Neon/Firestore roles and gaps for pipeline outputs.
- [`docs/wiki-portal/entity-signal-data-plane.md`](wiki-portal/entity-signal-data-plane.md) — portal signal read path and UI consumers.
- [`../../homebase/nwf-frontend-automation-docs/signals-app-architecture.md`](../../homebase/nwf-frontend-automation-docs/signals-app-architecture.md) — proposed consolidated signals architecture; treat as a plan, not live implementation evidence.
