# nulogdash setup guide — get from "all blocked" to a real sweep

`/nulogdash` calls every feature in `docs/nulogdash-inventory.json` against the
local dev server. Without a session cookie, every auth-required feature reports
`blocked`. This guide covers the three things the sweep needs.

## Step 1 — preflight

```bash
cd ~/code/nuwrrrld-portal
curl -s -o /dev/null -w "dev server: %{http_code}\n" --max-time 5 http://localhost:3000
grep -oE '^(NULOGDASH_SESSION_COOKIE|NULOGDASH_ADMIN_EMAILS)=.+' .env.local | cut -d= -f1
```

Expect `dev server: 200`. The second command prints the names of the variables
that already have a value. An empty result means neither is set.

## Step 2 — start the dev server (if step 1 printed `000`)

```bash
cd ~/code/nuwrrrld-portal && npm run dev
```

Leave it running in its own terminal. Expect `Ready` and `localhost:3000`.

## Step 3 — set the admin email

This controls who can open `/dashboard/nulogdash`. It replaces or appends only
that one line, using your git email. The address must be the verified primary
email of the account you sign in with.

```bash
cd ~/code/nuwrrrld-portal
ADMIN="$(git config user.email)" perl -i -ne 'if (/^NULOGDASH_ADMIN_EMAILS=/) { print "NULOGDASH_ADMIN_EMAILS=$ENV{ADMIN}\n"; $f=1 } else { print } END { exit 0 }' .env.local
grep -q '^NULOGDASH_ADMIN_EMAILS=' .env.local || printf '\nNULOGDASH_ADMIN_EMAILS=%s\n' "$(git config user.email)" >> .env.local
```

Verify:

```bash
grep -E '^NULOGDASH_ADMIN_EMAILS=' .env.local
```

Expect one line with your email.

## Step 4 — let the sweep mint its own session

The sweep mints and refreshes a session from `CLERK_SECRET_KEY` and
`E2E_CLERK_TEST_EMAIL` (a dedicated test user). A `NULOGDASH_SESSION_COOKIE`
value overrides this and is never refreshed, so clear any stale one.

```bash
cd ~/code/nuwrrrld-portal
perl -i -pe 's/^NULOGDASH_SESSION_COOKIE=.*$/NULOGDASH_SESSION_COOKIE=/' .env.local
grep -cE '^(CLERK_SECRET_KEY|E2E_CLERK_TEST_EMAIL)=.+' .env.local
```

Expect `2`. Setting `NULOGDASH_SESSION_COOKIE` by hand (the `__session` cookie
from a signed-in browser) is only for diagnosing a minting failure.

## Step 5 — run the sweep

Regenerate the inventory (it reports drift):

```bash
cd ~/code/nuwrrrld-portal
npm run nulogdash:inventory
```

Run the full sweep:

```bash
node --env-file=.env.local scripts/nulogdash.mjs
```

Or one feature while debugging (slugs are in `docs/nulogdash-inventory.json`):

```bash
node --env-file=.env.local scripts/nulogdash.mjs --feature <slug>
```

The full sweep takes more than 5 minutes when most features are exercised.
Expect a final line like `N of M features not run end-to-end this pass`.

Count the results:

```bash
node -e "const r=require('./.nulogdash/latest.json');const f=r.features||r.results||[];const c={};for(const x of f)c[x.status]=(c[x.status]||0)+1;console.log(c)"
```

## Step 6 — view the matrix

http://localhost:3000/dashboard/nulogdash (needs Step 3 and a signed-in admin).

## Known drift (as of 2026-10-11)

`npm run nulogdash:inventory` reports six routes with no `FEATURE_META` entry in
`scripts/nulogdash-inventory.mjs`:

- `GET /api/paper/[account]`
- `GET /api/paper/[account]/nav`
- `GET /api/paper/[account]/orders`
- `GET /api/paper/[account]/watchlist`
- `GET /api/paper/accounts`
- `POST /api/pipeline/paper-portfolios`

Add an entry for each so they get a proper name and category instead of a
default one.
