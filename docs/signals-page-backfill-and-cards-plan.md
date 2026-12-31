# Signals page: one-year backfill, richer cards, and a daily summary with three graphs

Written by Claude Opus 5.6 (claude-opus-5-6), 2026-12-30.

Page: `/dashboard/signals`. **Nothing here is built or written to a database yet.** The numbers come from a local, read-only test on 2026-12-30: live gcp3 signals, plus two years of Alpaca prices for the 54 funds and SPY. This plan adds to [`signals-page-10x-plan.md`](signals-page-10x-plan.md) and uses the same nightly job and storage.

## 1. The short version

- **Yes, a year can be backfilled.** The signals are simple rules over past returns, so they can be recalculated for any past day. The test rebuilt 251 sessions for all 54 funds: 13,554 signals.
- **The rebuild is accurate.** For Dec 28 it matched 52 of the 54 live signals, to the exact score. The other two, SOXX and ITA, are wrong on the live site (section 2).
- **"54 withheld" has a simple cause.** gcp3 sends the 1-year return but not its dates or price basis, so the page refuses to rank it. Calculating returns from our own prices fixes this: all 54 passed the page's existing check.
- **Fix the source first.** Live signals are two sessions old and labelled fresh. Richer cards would make wrong data more convincing.
- **The backfill is history, not proof.** Over the year, "bullish" funds beat SPY over the next five sessions 49% of the time.

### Status

| Item | State |
|---|---|
| Verified returns (B1) | Already in open [PR #529](https://github.com/adamaslan/nuwrrrld-portal/pull/529), which computes them from Alpaca bars. It needs a review by a different model. Do not build a second version. |
| Split repair (B4) | Built on `feat/signals-backfill`, not deployed |
| Replay engine | Built: `signals_page/replay.py`, with rules copied into `gcp3_score.py` |
| Price backfill, storing snapshots, nightly run | Not done |
| New cards, summary and graphs | Not started |

## 2. What is wrong today

| # | Problem | Evidence | Fix |
|---|---|---|---|
| B1 | Every return ranking is empty | `adaptReturns` needs start date, end date, `price_basis` and `verified`. gcp3 sends none of them. | Calculate returns from `daily_bars` |
| B2 | Live signals are two sessions old but look fresh | All 54 funds best match Dec 28 closes. The page shows an update time of Dec 30 and trading day Dec 31. | Show the last price date, not the job's run time |
| B3 | **SOXX and ITA show false bearish signals** | Both split 3-for-1 on Nov 5. gcp3 did not adjust older prices, so it reports 1-year returns of -53% and -65%. For the same day the correct figures are +40% and +4%. | Calculate from split-adjusted bars |
| B4 | Our own `daily_bars` can break the same way | The nightly job refetches only 7 days, so older rows keep pre-split prices. The local database copy shows this break on Oct 28 for both funds. Production was not checked, but it runs the same code. | Refetch a ticker's full history when it splits |
| B5 | `price` is 0 and RSI, MACD and ADX are empty for all 54 | Live gcp3 response | Use `daily_bars` and the indicator code |

Do not fix B1 by labelling gcp3's returns as verified. They come from a different price series, and two of them are wrong.

**Recommendation:** make our own calculation the page's main source, using the same rules, and keep gcp3 as the fallback. Otherwise a card could show Dec 30 prices beside a Dec 28 direction.

## 3. The one-year backfill

### How much price history is needed

A signal dated one year ago needs its own 1-year return, so a year of signals needs **two years of prices**. Fetching 800 calendar days covers that with some margin. For 55 tickers that is 30,195 rows, confirmed with a dry run.

The local database copy starts on 2025-10-23 for the `sip` feed, which is enough for today's 1-year ranking but not for past ones. Check production's depth in PR 1.

### How it works

```
Alpaca bars, 800 days, split-adjusted  ->  daily_bars
        |
for each of the last 251 sessions:
   keep only prices up to that day      (no look-ahead)
   calculate 1d, 1w, 1m, 3m, 6m and 1y returns and the 52-week range
   rank the 54 funds by 1-day return
   run the same gcp3 scoring rules
        |
precomputed_ai: one signal_snapshot row per session
```

1. **Copy the scoring rules unchanged.** Move `_score_etf` from gcp3's `technical_signals.py` into `deploy/modal-backend/nuwrrrld/core/signals_page/replay.py`. The test ran that exact function.
2. **Use one function for past and future.** The backfill loops over dates, and the nightly job calls it once for the newest session.
3. **Label rebuilt rows.** Store `source: "replay"` and the rules version. Users never saw these signals, so the page should say "Rebuilt from price history".
4. **Never overwrite a row recorded live** with a rebuilt one.

Storage is about 1 MB for the year, in the existing table with no migration. Each fund needs only this per day:

```json
{"BOAT": {"direction": "bullish", "confidence": "medium", "score": 0.38, "r1d": -6.82}}
```

### What the year of data shows

| Finding | Number | What it means for the page |
|---|---|---|
| Bullish / neutral / bearish | 5,666 / 5,825 / 2,063 | A reasonable spread |
| Chance that a fund's label changes on a given day | 29.5% | Signals are jumpy, so show how long each has held |
| Bullish funds beating SPY over 5 sessions | 48.9% of 5,560 | No sign of predictive value; do not show it as a selling point |
| Funds tied at the lowest score, -1.00, on Dec 30 | 10 of 54 | Score alone cannot choose "most impressive" |

The beat-SPY figure measures from the next day's close, ignores costs, and uses overlapping periods. It also uses today's fund list, so any funds dropped earlier are missing.

The jumpiness comes partly from the rules: several depend on a single day's move or rank. Changing them is a separate decision. Backfill the current rules first, then compare a new version against them.

### What cannot be backfilled

- **AI text.** Today's models know what happened later. Use templates for past dates.
- **News.** It is not part of these signals.

## 4. Cards that say more before they are opened

Today a closed card shows the ticker, direction, confidence and one line of returns. This is the proposed closed card, with real Dec 30 values:

```
BOAT  Shipping                                  $49.62   -6.82% today
BULLISH  +0.38 medium   (was +1.00 yesterday)   held 10 sessions

Still bullish, but much weaker. It fell 6.8%, about 3.4 times its
normal daily move, and ranked last of 54 funds today.

1 day -6.8%    1 month +3.2%    1 year +56.4%     [60-day price line]
52-week range  $31.42 [===============----] $55.20   77% of the way up
Evidence       4 bullish, 2 bearish, 1 neutral

Prices through Dec 30          Share    + Watchlist    Details
```

| Part | Source | Status |
|---|---|---|
| Price, returns, 60-day line | `daily_bars` | New: small calculation |
| Score change since yesterday | Two snapshots | New: needs the backfill |
| Sessions held | `streak` in `digest.py` | Function in progress in this worktree |
| 52-week position | `range_pos` in `bars.py` | Function in progress in this worktree |
| Size of today's move | Today's return divided by the 20-day standard deviation | New: small calculation |
| Evidence counts | `signalCounts` | Already on the page data; shown only when opened |
| Summary | Template first, AI later (A01 in the 10x plan) | New |

**The summary is a template to start with.** It is free, always available and cannot invent a number. It has up to three parts, and skips any that do not apply:

1. Direction, and whether it is stronger, weaker or new since yesterday.
2. The most unusual fact today: a large move, a top or bottom rank, or a new 52-week high or low.
3. The main evidence against the signal, if there is any.

**Opened cards** keep today's content and add a one-year price line, with a strip below it coloured by each day's direction. This is where the backfill is most visible.

On phones, stack the rows and keep the summary, returns and price line. Direction always has a word as well as a colour.

## 5. The daily summary and three graphs

I read this request as one panel at the top of the page, covering the day's standout signals. Each card also gets its own summary and price line.

### Summary, using Dec 30 values

> **12 bullish, 18 bearish, 24 neutral.** Bearish signals rose from 12 to 18 as SPY fell 0.9%.
> **Biggest surprise:** BOAT fell 6.8%, about 3.4 times its normal daily move.
> **Longest-running:** URA has been bearish for 59 sessions and HACK bullish for 34.

### The three graphs

Each answers a different question, so the same few funds are less likely to fill all three.

| Graph | Question | Form | Dec 30 example |
|---|---|---|---|
| 1. Strongest signals | Where does the evidence agree most? | Horizontal bars from -1 to +1: top 5 bullish, top 5 bearish | HACK +1.00, ESPO +0.86, PEJ +0.80 |
| 2. Most unusual moves | What was out of character today? | Horizontal bars of today's move divided by normal daily move; top 8 | BOAT -3.4x, INDS -2.8x, IYR -1.8x |
| 3. Year behind the leaders | How did the top signals get here? | Three small line charts, each fund and SPY starting at 100, with a direction strip | HACK, ESPO and URA |

**How standouts are chosen.** Code picks them, so the result is repeatable:

- **Graph 1:** strongest score, then longest streak, then highest dollar volume. The streak matters because 10 funds tied at -1.00.
- **Graph 2:** largest move relative to that fund's own prior 20 sessions.
- **Graph 3:** the top two from the more extreme side of Graph 1 and the top one from the other. If both sides are equally extreme, take two bullish.
- **Exclude** stale funds and any with a suspect price jump.

Clicking a bar opens that fund's card. Build the graphs as inline SVG, as the repo already does elsewhere; no chart library is needed. Each graph needs a text alternative and an empty state.

## 6. Build order

| PR | Contents | Done when |
|---|---|---|
| 1 | 800-day price backfill, split repair (B4), returns with dates and basis (B1) | "1 year: Gainers" ranks funds; SOXX and ITA returns are correct |
| 2 | `replay.py`, 251 snapshots, nightly run, our signals as the main source (B2, B3) | Replay matches the saved gcp3 sample, except the known split errors |
| 3 | New closed card, template summary, 60-day line | A card with missing data still renders cleanly |
| 4 | Top summary and three graphs | Same data always picks the same funds |
| 5 | One-year chart and direction strip in opened cards | Strip matches the stored snapshots |

PR 1 alone fixes the message you pasted. PRs 3 and 4 depend on PR 2 for score changes and streaks.

Another session is adding `signals_page/` and `fast-scans.ts` in this worktree. Land that first, or build this in a separate worktree.

### Tests that matter most

- **No look-ahead:** adding later prices never changes an earlier signal.
- **Known day:** the Dec 28 replay equals the saved gcp3 result for 52 funds.
- **Split:** a 3-for-1 split changes neither returns nor direction.
- **Mixed dates:** a fund missing the latest price is left out, because one mismatched date makes the page withhold the whole ranking.
- **Backfill twice:** the second run changes nothing.

### Split repair

Each night, ask Alpaca's corporate-actions endpoint for splits in the last 10 days, then refetch 800 days for those tickers. One request covers many tickers.

## 7. Run the price backfill

`daily_bars` is a production table, so step 2 needs your approval. It inserts missing days and updates rows whose values changed; it deletes nothing.

**Step 1: dry run.** Writes nothing. I ran this command.

```bash
cd ~/code/nuwrrrld-portal && node ~/orca/workspaces/nuwrrrld-portal/penguin/scripts/engine-bars.mjs --backfill-days=800 --dry-run --symbols=SPY,BOAT,BOTZ,CARZ,CLOU,DBA,ESGU,ESPO,FDN,FINX,FTXR,HACK,IBB,IBUY,ICLN,IGV,IHF,IHI,INDS,IPAY,ITA,ITB,IYR,JETS,KBE,KIE,KRE,LIT,LUXE,MOO,MSOS,PAVE,PAWZ,PBJ,PEJ,PFM,REM,ROBO,SLX,SOCL,SOXX,UFO,URA,VHT,VOX,XHB,XLB,XLE,XLK,XLP,XLU,XLV,XME,XPH,XRT
```

Expect about 30,195 rows fetched and `written=0`.

**Step 2: write to production.** Not run. It needs the local `PORTAL_PUSH_SECRET` to match production, which I did not check; a mismatch gives a 401 and writes nothing.

```bash
cd ~/code/nuwrrrld-portal && PORTAL_URL=https://financial.nuwrrrld.com node ~/orca/workspaces/nuwrrrld-portal/penguin/scripts/engine-bars.mjs --backfill-days=800 --symbols=SPY,BOAT,BOTZ,CARZ,CLOU,DBA,ESGU,ESPO,FDN,FINX,FTXR,HACK,IBB,IBUY,ICLN,IGV,IHF,IHI,INDS,IPAY,ITA,ITB,IYR,JETS,KBE,KIE,KRE,LIT,LUXE,MOO,MSOS,PAVE,PAWZ,PBJ,PEJ,PFM,REM,ROBO,SLX,SOCL,SOXX,UFO,URA,VHT,VOX,XHB,XLB,XLE,XLK,XLP,XLU,XLV,XME,XPH,XRT
```

Expect `rejected=0` and `written` equal to `fetched`.

**Step 3: verify.** Run the step 2 command again. The totals should match, and unchanged rows are left alone. The signal backfill itself has no command yet; PR 2 adds it.

## 8. Decisions for you

1. **Approve the production price backfill** (step 2)?
2. **Make our own calculation the main source, with gcp3 as fallback?** I recommend yes. It changes what users see: for Dec 28, SOXX would go from bearish to bullish, and ITA from bearish to neutral.
3. **Is the top-of-page panel what you meant by "three graphs"?** The alternative is three graphs inside every card, which would be crowded across 54 cards.

<!-- model-stamp: Claude Opus 5.6 (claude-opus-5-6) | session 01Sh4FFb | 2026-12-30 | author -->
<!-- model-stamp: Claude Sonnet 5.6 (claude-sonnet-5-6) | session 01Sh4FFb | 2026-12-30 | editor -->
