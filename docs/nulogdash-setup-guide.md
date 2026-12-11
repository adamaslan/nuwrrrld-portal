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

This controls who can open `/dashboard/nulogdash`. It edits only the one line,
and leaves every other value in `.env.local` untouched.

```bash
cd ~/code/nuwrrrld-portal
perl -i -pe 's/^NULOGDASH_ADMIN_EMAILS=$/NULOGDASH_ADMIN_EMAILS=chillcoders\@gmail.com/' .env.local
```

Verify:

```bash
grep -E '^NULOGDASH_ADMIN_EMAILS=' .env.local
```

Expect `NULOGDASH_ADMIN_EMAILS=chillcoders@gmail.com`.

## Step 4 — set the session cookie

🖱 **Dashboard:** no CLI equivalent. The cookie only exists in a signed-in
browser.

1. Open http://localhost:3000 and sign in as a dedicated test user.
2. DevTools → Application → Cookies → `localhost` → copy the value of `__session`.
3. Put it in `.env.local` without printing it. This reads from the clipboard (macOS):

```bash
cd ~/code/nuwrrrld-portal
COOKIE="$(pbpaste)" perl -i -pe 's/^NULOGDASH_SESSION_COOKIE=.*$/"NULOGDASH_SESSION_COOKIE=".$ENV{COOKIE}/e' .env.local
```

Verify (prints only the length, never the value):

```bash
awk -F= '$1=="NULOGDASH_SESSION_COOKIE"{print length($0)-length($1)-1" chars"}' .env.local
```

Expect a number well above 0 (a Clerk JWT is several hundred characters).
The cookie expires quickly, so redo this step if auth features go back to `blocked`.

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
