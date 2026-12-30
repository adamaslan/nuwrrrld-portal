---
date: 2026-12-03
type: concept
tags: [design, landing, css, mobile, style-guide]
sources: [../../app/landing.css, ../../app/page.tsx, ../../components/landing/PreLoginShell.tsx, ../../components/landing/TwoAudiences.tsx, ../nwf-style-guide.md]
---

# Concept: Landing Page Styling (pre-signup NWF)

A written description of how the signed-out landing page (`app/page.tsx` +
`app/landing.css`) is styled, taken from the code on `main` and checked
against the live page. Use it as the reference when another public or
semi-public page needs to look like the landing page.

Relationship to other docs: [nwf-style-guide.md](../nwf-style-guide.md) is the
token and principle contract (white, black, gray, square, border weight =
importance). This page describes how the landing page applies that contract:
type scale, layout, components and mobile behaviour. If the two disagree,
fix this page after checking `landing.css`.

Scope: landing styles live in `app/landing.css`, scoped under `.nwf-landing`.
The editorial overrides at the end of that file are the current look; earlier
rules above them (dark gradients, rounded phone mockups, green accents) are
legacy and are neutralised by those overrides and by token remapping.

## 1. Principles in practice

- White canvas, ink `#111` text. No dark mode: `color-scheme: light`, body
  background forced to `#fff`, the app's neon haze pseudo-elements hidden.
- Black, white and gray only. Every legacy accent token (`--green`, `--blue`,
  `--coral`, `--bull`, `--bear` and similar) is remapped to `#111`.
- Square everything: `--radius: 0`, no pills, no circles.
- No shadows, glow or decorative gradients. Hover is a 2px lift on buttons,
  not a glow.
- Hierarchy comes from border weight and type weight, not colour.

## 2. Colour tokens

| Token | Value | Use |
|---|---|---|
| `--ink` / `--text` | `#111` | Text, heavy borders, primary button fill |
| `--muted` / `--text-dim` | `#444` | Secondary copy, captions, eyebrow, footer |
| `--dim` | `#666` | Tertiary labels, step numbers |
| `--panel-solid` / `--surface` | `#f3f3f3` | Raised panels, sample-data panels, table bands |
| example panel | `#f1f1f1` | Product example card, feature example, table head |
| `--line` | `#ccc` | Quiet hairlines |
| divider | `#aaa` | Row dividers inside cards and lists |
| `--line-strong` | `#111` | Strong borders |

Text on white must stay at or above 4.5:1. `#111` and `#444` do. Keep `#666`
for non-essential labels and measure it before using it on a gray panel. See
[concept-composited-contrast](concept-composited-contrast.md) before using any
opacity on text.

## 3. Typography

- Family: `Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont,
  "Segoe UI", sans-serif`. Mono (`SFMono-Regular, Consolas, Menlo`) only for
  tickers and numbers.
- Body: 1rem, line-height 1.55.
- Display size token: `--public-display: clamp(2.8rem, 5.3vw, 5.4rem)`.
  Title size token: `--public-title: clamp(2rem, 4vw, 3.8rem)`.
- Hero h1: `clamp(2.8rem, 4.4vw, 4.6rem)` on desktop (two-column hero),
  `clamp(2.25rem, 6vw, 3.7rem)` at 900px and below. Line-height about 1.01,
  letter-spacing `-0.06em`, left aligned, max width 1080px. Feature page h1
  uses `--public-display`, line-height 1.03, letter-spacing `-0.055em`.
- Section titles: `--public-title`, line-height 1.06, letter-spacing `-0.045em`.
- Card titles: 1.35rem (feature cards), `clamp(1.5rem, 2.5vw, 2.1rem)` (audience
  paths), tracking `-0.035em`.
- Eyebrow / kicker: 0.75rem, uppercase, letter-spacing 0.1em, colour `#444`,
  no border or fill, 20 to 28px below it.
- Hero copy: `clamp(1.05rem, 1.6vw, 1.35rem)` (1.05rem in the two-column hero),
  line-height 1.55, max width 650px.
- Small labels (example headings, table captions): 0.7 to 0.8rem, uppercase
  with 0.08em tracking for headings, sentence case for captions.

## 4. Borders (the weight scale)

| Weight | Where it appears |
|---|---|
| 4px `#111` | Top rule above the product example block and the closing CTA block. The page's primary breaks. |
| 2px `#111` | Top bar bottom edge, footer top edge, example cards, signals preview, pricing card group, audience path top rule, primary button, dropdown menus, directory entries. |
| 1px `#111` | Secondary buttons, form fields, tables inside cards. |
| 1px `#aaa` | Row dividers (feature rows, definition lists, comparison rows). |

Rule from the style guide still holds: the thickest border marks the one
primary block in a view.

## 5. Layout and spacing

- Page container: `.wrap`, `.hero-inner`, `.landing-page`: full width, max
  1408px, centred, side padding `--public-gutter: clamp(20px, 4vw, 64px)`.
- Sections: 96px top and bottom padding on desktop, 72px at 780px and
  below, side padding `clamp(18px, 5vw, 64px)`. Hero top padding is 48px on
  desktop and 24px at 900px and below.
- Hero is two columns on desktop: copy column `1.15fr`, example card `1fr`,
  48px column gap. Below 900px it is one column and the example card moves
  under the call to action.
- Cards are separated by hairlines rather than gaps. Feature rows are a
  numbered list: two columns (`1fr / 1.3fr`, 32px gap), counter `01`, `02`
  at the left in 0.75rem.
- Pricing: three cells inside one 2px border, 1px `#aaa` between cells.

## 6. Components

- **Top bar** (`.topbar`): not sticky. 20px by gutter padding, 2px `#111`
  bottom border, white. Brand is a 36px square mark (`#111` fill, white
  letters, 30px on phones) plus a 900-weight wordmark. Nav links 0.9rem, 700
  weight, `#444`, current page underlined with 5px offset. Secondary links
  sit in a dropdown with a 2px border.
- **Primary button** (`.btn.primary`, `.hero-cta`, `.nav-action`): `#111`
  fill, white text, 2px `#111` border, min height 52px (44px in the nav),
  900 weight, square. Hover lifts 2px.
- **Secondary button** (`.btn.secondary`): white fill, 1px `#111` border,
  `#111` text.
- **Example card** (`.editorial-example`, `.feature-example`): `#f1f1f1`,
  2px `#111` border, padding `clamp(20px, 4vw, 48px)`, small uppercase
  header row, large title, then a definition list with 1px `#aaa` row rules
  (label column 1fr, value column 1.5fr, values at 650 weight).
- **Audience paths** (`TwoAudiences`): two columns, 2px `#111` top rule each,
  24px padding, large title, `#444` detail copy.
- **Comparison table** (`.signal-comparison`): full width, 1px `#aaa` row
  rules, `#f1f1f1` header band. On phones it becomes stacked cards: each row
  a grid with a 2px `#111` top rule, the row title across, and each cell
  labelled by its `data-label`.
- **Closing CTA** (`.landing-cta-block`): left aligned, 4px `#111` top rule,
  40px padding.
- **Footer**: flex row, space between, 32px by gutter padding, 2px `#111` top
  rule, `#444` text; stacks to a column below 780px.
- **Focus**: `3px solid #111`, 5px offset, on links, buttons, summaries and
  inputs. Never colour only.

## 7. Mobile behaviour

Breakpoints in use: 1060, 1000, 900, 780, 640, 600px.

- 1000px: inline nav links collapse into a `details` menu (square 44px
  trigger, 2px bordered panel, max width `100vw - 40px`).
- 900px: hero goes to one column, smaller h1, example card under the CTA.
- 780px: grids go single column, comparison table becomes stacked cards,
  footer stacks, section padding 72px.
- 640px: feature rows go single column with 40px left padding for the number,
  pricing cards stack with 1px `#aaa` between them, brand mark shrinks to
  30px, definition lists stack label over value.
- 600px: when the cookie banner is showing, the open nav menu is capped to
  the space above it and scrolls.
- Touch targets are at least 44px (nav links, summaries, buttons).
- No horizontal overflow at 390px; the root uses `overflow-x: clip` so sticky
  and scroll behave. Wide content scrolls inside its own container, never the
  page.
- Reduced motion: button and link transitions are switched off and the
  scroll-reveal council lines show fully.
- Motion on the landing page (smooth scroll, reveal, counters) is progressive
  enhancement only. Content is visible without it.

## 8. Using this on another page (signal-groups chart page)

The graph page at `/scans/universe/signal-groups` follows this reference:
2px bottom-bordered top bar with the square NWF mark, 900-weight uppercase
kicker, large tight h1, `#f3f3f3` notice panel with a 2px border, square
2px-bordered chips with 44px tap height, ruled table band, family sections
with a 2px top rule, 2px chart card with a header row, and a 2px footer rule.
The one deliberate departure: charts stay dark inside their card (approved by
the product owner), with the page chrome around them white.

## 9. Checklist for a new public page

1. Wrap in `.nwf-landing` or reuse the same tokens, do not invent new colours.
2. Gutter `clamp(20px, 4vw, 64px)`, max width 1408px.
3. Heaviest border for the single primary block, 2px for cards, 1px `#aaa`
   for dividers.
4. h1 uses the display token, tracking about `-0.06em`.
5. Square corners, no shadows.
6. Check at 390px: no horizontal page scroll, 44px tap targets, tables
   restack or scroll inside their own container.
7. Add the desktop and phone screenshots to the PR (style guide section 8).

## Stat counters render their real value (2026-12-30, PR #537)

`StatCounter` used to start at 0 and count up only after JavaScript ran. Server HTML, link previews and crawlers therefore read "0 Specialist AI seats". It now renders the real value on the server and on first paint. Only a counter that is below the fold at mount resets to 0, which the reader can't see, and counts up when scrolled into view. Rule for new public pages: never server-render a placeholder number.

