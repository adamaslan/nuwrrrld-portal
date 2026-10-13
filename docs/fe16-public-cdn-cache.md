# FE16 public GET CDN caching

Only successful responses on these existing public, unauthenticated reads use
`lib/public-cache.ts`. Browser `max-age` stays zero; shared caches use `s-maxage`
and a bounded `stale-while-revalidate` window. Fresh and module-memory cache hits
receive the same headers. Error responses remain unchanged.

| Route | Shared TTL | Stale window | Why public |
| --- | ---: | ---: | --- |
| `/api/council/sample` | 21600s | 300s | Fixed MOO simulation for the landing page, identical for every visitor; explicitly exempted from council protection in proxy |
| `/api/paper/accounts` | 300s | 60s | Aggregate simulated-account leaderboard |
| `/api/paper/arena` | 300s | 60s | Comparison of the same fixed simulated accounts |
| `/api/paper/[account]` | 300s | 60s | Book of a fixed, validated simulation account, not a user account |
| `/api/paper/[account]/nav` | 300s | 60s | Simulation NAV series keyed by account pathname |
| `/api/paper/[account]/orders` | 120s | 60s | Public simulation orders keyed by account pathname and limit/offset query |
| `/api/paper/[account]/watchlist` | 1800s | 60s | Simulation candidate pool, identical for all visitors to that account |

Shared TTLs match the existing module-memory TTLs. No selected handler or its
read dependencies derives data from a session, request cookies, or request
headers. No auth code, proxy behavior, schemas, or database writes changed.

## Exclusions

- All handlers using `auth()`, `currentUser()`, `cookies()`, or request-dependent
  headers remain unchanged, including portfolio, consent, privacy, retention,
  referral, subscription, followed-tickers, backtest, holdfold, and protected
  signal reads. Non-GET handlers are outside scope.
- `/api/health` must report current operational status rather than cached health.
- `/api/paper/version` is polled to confirm deployment readiness; stale commit
  identifiers would defeat that check.
- `/api/signals/live` prioritizes real-time price freshness and shares a file
  with a bearer-authenticated write handler; its caching needs a separate policy.
- `/api/engine/[ticker]` is feature-flagged and shipped dark; avoid extending the
  lifetime of enabled results after the switch is disabled.
- Pipeline GETs and signal refresh/drain GETs are operational endpoints with
  credential checks or side effects, not public data reads.
- `/api/council/public` is a POST demo with caller quota behavior.
- `/api/signals/card` already has a public one-hour image cache policy;
  `/api/og/verdict/[ticker]` uses ImageResponse's separate image caching behavior.
  Neither belongs to the module-memory JSON cache change.

## Validation and remaining limits

Focused handler tests mock I/O and exercise all seven routes on cold cache,
memory-cache hit, TTL expiry, and upstream error. They also cover unknown and
unseeded accounts, account separation, and order pagination.

Checks run: the focused Vitest suite passed all 20 tests, targeted ESLint passed,
and `git diff --check` passed. `tsc --noEmit --incremental false` failed only in
unchanged files: alpaca-live-prices, paper-policy, and seed-paper-portfolios tests,
plus unresolved firebase-admin imports in `lib/firestore-admin.ts`; no changed
file had a diagnostic. No build was run because this project's prebuild executes
a database migration. Dependencies were accessed through a local ignored
node_modules symlink to the existing checkout (Next 16.2.9); no packages changed.

Execution took approximately 7 minutes; token usage is unavailable. Changes are
the helper, seven route files, the focused test file, and this report (10 files).
Claude verification is owned by the coordinator after this build phase.

Module-memory caching remains in place: an edge response can originate from an
almost-expired memory entry, so data age can approach two module TTLs plus the
stale window. A CDN must key by full pathname and query string, honor these
directives, and avoid caching responses with session cookies. Actual deployed
CDN behavior (including Clerk middleware headers) remains unverified; no deploy
or production request was performed. The helper does not infer whether a route
is safe: future uses require the same public-data audit.
