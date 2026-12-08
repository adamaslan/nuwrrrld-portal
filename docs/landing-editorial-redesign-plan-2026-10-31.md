# Landing Page — Editorial Redesign Plan (MoMA-inspired)

**Date:** 2026-10-31 · **Status:** plan, nothing built yet · **Owner:** adamaslan
**Scope:** signed-out landing only — `app/page.tsx` + `app/landing.css` + `components/landing/*`.
Signed-in users already `redirect("/dashboard")`. **No new pages. No auth/Clerk/URL changes.**

## 1. Goal

Make the pre-sign-in page read as clean, professional and credible, using the editorial
approach of moma.org: generous whitespace, strong typography, a restrained palette, a
disciplined grid. Success = **more sign-ups** and **more credibility**.
We borrow the *approach*, not MoMA's branding, wordmark, photography or exact layouts.

Content comes from what already exists: the real charts/visuals the product already
produces, plus related existing imagery. **No generated images** (ask first, per house rule).

## 2. Approval path

Instinct reviews and approves the PR via the standing multi-agent issue log
(`/sinct1`, which polls an issue, cross-model reviews, and merges only through its gate).

> ⚠️ **Open item — confirm the issue number.** `#24` in `nuwrrrld-portal` is a **merged PR**
> ("ask-anything chat for a signal"), not a standing thread. The open items are
> #252, #282, #305, #310, #314, #315, #317. #317 mentions "Instinct-comment verification"
> but is a CI task, not a log. Before the PR opens, name the real thread (repo + number).
> Cross-model rule: Claude authors → Codex/Instinct verifies; record author and verifier
> in the PR body.

## 3. What exists today (audited 2026-10-31)

| Fact | Evidence |
|---|---|
| Landing is one 509-line server component + 1,309-line stylesheet | `app/page.tsx`, `app/landing.css` |
| Sections: hero → `#product` → `#engine` → `#council` → `#access` (CTA) | `app/page.tsx:129–490` |
| Dark theme, own `:root` tokens; accents repointed to app neon palette | `app/landing.css:8–24`, `LANDING-REVAMP.md` §0.1 |
| Fonts: Inter/system on landing, Geist loaded in layout | `landing.css:35`, `app/layout.tsx:8` |
| Motion stack already installed: `framer-motion`, `lenis` | `package.json` |
| Existing components: Reveal, StatCounter, MagneticCTA, ParallaxStage, CouncilScrollDebate, RiskSpotlight, HowItWorks, PublicCouncilDemo | `components/landing/` |
| Real data fetched server-side: top signals, council sample, track record, coverage | `app/page.tsx` `fetchLandingData` |
| `public/` holds only Next.js default SVGs — **no brand imagery yet** | `ls public` |
| Prior copy/jargon diagnosis already done | `LANDING-REVAMP.md` §0.4 |
| Chart generator exists (Python) | `tools/nwf-lab/nwf_lab/charts.py` |
| Prior visual artifacts | `docs/local-signal-report.html`, `docs/landing-page-facts.html` |

## 4. Decisions to make (recommendation first)

| # | Decision | Recommendation | Why |
|---|---|---|---|
| D1 | Light or dark? | **Light editorial surface** for the landing only (off-white `#faf9f6`, near-black ink), charts kept dark-on-light | MoMA's feel *is* the white page. A dark neon page will read as "crypto dashboard", not "institution". Cost: landing diverges from the dark app behind login — mitigate by using the app's blue as the single accent. |
| D2 | Typeface | Pair a **serif display** (e.g. Newsreader or Fraunces via `next/font`) with the existing Geist/Inter for UI + Geist Mono for numbers | Editorial feel comes from type contrast. All free, no budget. |
| D3 | Accent | One accent only (app blue); no gradients, no glow, no amber/coral outside charts | Restraint is the credibility signal. |
| D4 | Motion | Keep Reveal/Lenis, **remove** MagneticCTA, ParallaxStage and gradient glows | Subtle > showy. Fewer effects also helps TTFB/LCP. |
| D5 | Honesty | Every number on the page stays sourced from `fetchLandingData` — nothing asserted that the engine can't back | Credibility is the goal; a stale or invented stat defeats it. |

If D1 is wrong for you, say so before Phase 2 — it is the one decision that reshapes everything else.

## 5. Page structure (existing sections only, re-composed)

1. **Masthead** — slim nav: wordmark left, 3 links, "Sign in" text link + one filled "Get started". Hairline rule beneath.
2. **Hero** — large serif headline stating the user outcome (no jargon, per LANDING-REVAMP §0.4), one-line deck, one primary CTA, "Free to start · no card required". Right or below: one hero chart, full-bleed with a caption.
3. **Proof strip** — 3–4 measured numbers (coverage, tracked symbols, track record) in mono, hairline-separated. Comes from live data; hidden if data is null rather than faked.
4. **Product** — editorial two-column rows: small-caps label, serif heading, short paragraph, one chart or screenshot each. Alternate sides. Captions in the museum-label style ("Fig. 1 — …").
5. **How it works** — three numbered steps in a ruled grid.
6. **Council** — the six-seat debate as the signature section (the thing nobody else has); keep `CouncilScrollDebate`, restyle only.
7. **Closing CTA** — one sentence, one button, generous space.
8. **Footer** — multi-column, hairline top rule; Privacy / Terms / Cookie preferences (all three routes exist in `app/`).

## 6. Assets plan

- Inventory first: collect candidate charts from `docs/local-signal-report.html`, `docs/landing-page-facts.html`, `tools/nwf-lab` output, and other repos' prior reports. List them with source path in a table; the owner picks 4–6.
- Prefer **live-rendered SVG/React charts** from real data over static PNGs (crisp, themable to the light surface, no stale numbers). Fall back to exported SVG/PNG into `public/landing/` with alt text.
- Anything that needs a new image: **stop and ask**, don't generate.

## 7. Phases (one branch, one PR, ≤ 3 open PRs per repo)

Branch: `feat/landing-editorial` cut from `origin/main`, in its own worktree because the main checkout currently has uncommitted changes and other agents have live worktrees.

### Phase 0 — Isolate

```bash
cd ~/code/nuwrrrld-portal
git fetch origin main
git worktree add ../nuwrrrld-portal-landing-editorial -b feat/landing-editorial origin/main
cd ../nuwrrrld-portal-landing-editorial
ln -s ~/code/nuwrrrld-portal/node_modules node_modules
cp ~/code/nuwrrrld-portal/.env.local .env.local
git branch --show-current
```
Expect: `feat/landing-editorial`. (Copies the env file, never regenerates it. If `npm run build` misbehaves with the symlink, run `npm ci` in the worktree instead.)

### Phase 1 — Baseline (no code changes)

```bash
cd ~/code/nuwrrrld-portal-landing-editorial
npm run dev
```
Then capture "before" screenshots at 1440, 768 and 390 px wide and a Lighthouse run on `/` (signed out). Record LCP, CLS, JS size. Those numbers are the regression budget.

### Phase 2 — Foundations
Tokens (light surface, ink, hairline, one accent), `next/font` serif + mono, spacing scale on a 12-col grid, type scale. Scoped under `.nwf-landing` so the app's `globals.css` is untouched.

### Phase 3 — Sections
Rebuild masthead → hero → proof strip → product rows → how-it-works → council → CTA → footer per §5. Delete the effects dropped in D4. Rewrite copy to outcomes, not plumbing.

### Phase 4 — Graphs and imagery
Implement the chosen 4–6 visuals per §6 with captions and alt text.

### Phase 5 — Verify

```bash
cd ~/code/nuwrrrld-portal-landing-editorial
npm run lint && npm test && npx tsc --noEmit
npx playwright test e2e/frontend
```
Expect: all green. Then re-run Lighthouse and compare to the Phase 1 baseline. Check by hand: keyboard focus order, contrast ≥ 4.5:1 for body text, `prefers-reduced-motion`, 390 px width with no horizontal scroll, signed-out only (signed-in still redirects).
Note: `e2e/frontend` assertions may reference old copy or selectors — update them in the same PR, don't skip them.

### Phase 6 — Ship

```bash
cd ~/code/nuwrrrld-portal-landing-editorial
git add app/page.tsx app/landing.css components/landing public/landing docs/landing-editorial-redesign-plan-2026-10-31.md
git commit -m "feat(landing): editorial redesign — light surface, serif display, ruled grid"
git push -u origin feat/landing-editorial
gh pr create --fill
```
Then: wiki ingest (`docs/wiki-portal/` exists — follow its `SCHEMA.md`, append the central log line at `~/code/homebase/wiki-logs/portal/log.md`, and refresh the parity pages in both wikis per the mobile↔web sync rule). Stage by explicit path only; run the secret scan on the diff. Post the PR link to the approval thread (§2) and wait for Instinct's verification. Merge after approval with `gh pr merge --squash --delete-branch`, then in the same step `git worktree remove ../nuwrrrld-portal-landing-editorial && git worktree prune`.

## 8. Risks

| Risk | Mitigation |
|---|---|
| Light landing → dark app feels like two products | Keep the app's blue accent and wordmark identical; consider a short transition note in the plan review |
| Charts built for a dark UI look wrong on white | Render live charts themed to the surface; only use static exports that survive on white |
| Data null at render (council sample, track record) leaves holes | Sections collapse cleanly when data is null; never show placeholder numbers |
| Rewrite regresses TTFB (previous work in #43/#269/#281/#285) | Phase 1 baseline + Phase 5 comparison; keep the existing timeouts in `fetchLandingData` |
| e2e specs break on copy changes | Update specs in the same PR |
| Using MoMA's look too literally | Borrow structure and restraint only; own wordmark, own imagery, no MoMA assets or type |

## 9. Out of scope

New pages, pricing/signals page restyle, mobile (`gcp3-mobile`) parity (follow-up), auth/Clerk changes, new copy for legal pages, image generation.

## 10. What I need from you

1. The real approval thread (repo + issue number) — §2.
2. Confirm **D1 (light surface)**, or say keep dark.
3. Pick 4–6 visuals once the Phase 4 inventory table is posted.
