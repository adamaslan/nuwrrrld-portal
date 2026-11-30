# Fresh-session brief (auto-fresh1)

**Project lock:** work ONLY in /Users/adamaslan/code/.worktrees/nuwrrrld-portal/csv-quoted-parser (branch `feat/csv-quoted-ticker-parser`, head `cee02d4`, 0 unpushed, no open PR). Never `git checkout` here; stage by explicit path.

**Goal:** Client dedupe fix so a lot-level holdings export imports into the watchlist: dedupe symbols in `app/dashboard/portfolio/PortfolioClient.tsx` (file picker handler, ~line 185-200) BEFORE the size and row checks, raise or drop the 64 KB cap, add tests.
**Stop when:** the real CSV (`/Users/adamaslan/Downloads/holdings-2026-11-22.csv`) yields 161 unique symbols (101 format-valid) through the parser path and `npx vitest run --project unit` watchlist tests + `npx tsc --noEmit` (filtered to watchlist/PortfolioClient) pass on this branch.
**Handoff count:** 1
**Max handoffs:** 10

## Established (do not redo)
- 3 existing test files pass: `watchlist-csv.test.ts`, `watchlist-import.test.ts`, `watchlist-import-route.test.ts` (58 tests). tsc clean on watchlist files.
- Real CSV: 127,058 bytes, 1,583 data rows, 5 accounts (roth2 has 1,274), header `Account,Symbol,Description,...`. Parser reads `Symbol` col with no error. 161 unique; `classifyFormat` -> 101 candidates, 60 invalid (59 padded OCC option symbols like `AEM   260220C00280000`, 1 CUSIP `46438R105`).
- Blockers today: `MAX_CSV_FILE_BYTES = 64*1024` in `lib/watchlist-csv.ts:6` (UI msg "File too large (max 64 KB)."), used at `PortfolioClient.tsx:191`; `tickers.length > 500` check at `:196` runs on RAW (undeduped) rows. Server caps in `lib/watchlist-import.ts`: MAX_IMPORT_ROWS 500, MAX_IMPORT_BODY_BYTES 32768, MAX_RAW_TICKER_LENGTH 16, MAX_WATCHLIST_SIZE 1500.
- Design constraint (docs/watchlist-csv-upload-plan.md): server re-validates everything; client parse is convenience only. Do not weaken server caps.

## Negative knowledge
- vitest swallows console.log in this repo config; write probe output to a file instead.
- Server universe check (`unknown_symbol`) is NOT tested: needs Neon + Clerk. Do not claim live verification.
- Worktree had no node_modules; I symlinked `node_modules` -> main checkout's (git-ignored, leave it).

## Standing limits
- No push/PR without owner ask. Fixes are new commits. Scratch harnesses go in the scratchpad or are removed before commit.
- Consider whether dropping option rows client-side is wanted: NOT decided; leave to server rejection unless owner says otherwise.

## Carried forward
- Bookkeeping: none dirty in this worktree. Foreign files: none.

## Next step
Edit `PortfolioClient.tsx` handler: dedupe `tickers` (Set) right after parse, then apply the 500 check to deduped count; relax the byte cap (pick a justified value, e.g. tied to rows not bytes) in `lib/watchlist-csv.ts`; add a vitest case using a synthetic lot-level CSV fixture (not the owner's real file).

Predecessor: orca-session eba6cf54-6c49-4ff0-b7ef-159f7bead4a9 (structured)
