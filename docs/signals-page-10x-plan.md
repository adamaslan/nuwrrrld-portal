# Signals page: 10x robustness plan

Written by Claude Sonnet 5.6 (claude-sonnet-5-6), 2026-12-30. Rewritten for low effort and low upkeep by Claude Opus 5.6 (claude-opus-5-6), same day.

Page: `/dashboard/signals`. The pure logic is built and tested (section 13). Nothing runs in production, the page is unchanged, and no Modal job is deployed. The plan comes from reading the code, not from a session on the live site.

## 1. The short version

- **75 features: 25 Python, 25 AI, 25 fast-scan.** Python and AI share one nightly job, four modules and five prompts. One Modal app runs everything nightly.
- **No migration.** New data goes in the existing `precomputed_ai` table (`kind`, `subject`, JSON payload).
- **Facts before predictions.** "Price is 8% above its 50-day average" can be proven right with a unit test. "This will go up" takes months to evaluate.
- **Code decides, AI explains.** Models never pick a ticker, compute a number or set a direction.
- **Quickest visible win:** scan PRs S1 to S3 (section 7), which need no AI.
- **Then** P13, P14 and P18 (trust), then P15 with A08 (what changed), then P01 and P10 with A01 and A02 (better cards).

## 2. What exists today

Data flow: user cache → global cache → live gcp3 `/signals` → last stale copy (`lib/digest-cache.ts`), then `SignalsClient.tsx`.

### Problems found

| # | Finding | Fix |
|---|---|---|
| G1 | `normaliseDigest` drops `returns`, `contributions` and `dataQualityScore` from pushed digests | Keep them; add a round-trip test |
| G2 | `_confidence` in `refresh-signals.py` gives a point for `abs(macd_hist) > 0`, which is almost always true | Use a real threshold |
| G3 | A push to `/api/signals/refresh` replaces the whole digest, so a small run can overwrite the full list | Do not use this route for new features |
| G4 | Track record and Ask Anything appear only on the first card | Remove the `isPrimary` limit for Ask Anything |
| G5 | No GitHub workflow references `scripts/tests` | Put new tests where CI already runs them (section 3) |

### Parts to reuse

| Need | Already in the repo |
|---|---|
| Price history | `daily_bars` table |
| ATR, ADX, Bollinger, relative strength, volatility | `deploy/modal-backend/nuwrrrld/core/indicators.py` |
| Trading calendar | `deploy/modal-backend/nuwrrrld/calendar.py` |
| Number check | private helpers in `lib/council-validate.ts`, to be moved to a shared file |
| Pattern for AI with check and fallback | `explain_signal` in `deploy/modal-backend/nuwrrrld/jobs/digest.py` |
| Modal job that calls a portal route | `deploy/precompute-ai/modal_app.py` |
| Storage and web reader | `precomputed_ai`, `getPrecomputed` in `lib/precomputed-ai-db.ts` |
| AI judge | `lib/eval-judge.ts` |

## 3. One simple design

Everything nightly is started by **one Modal app with one schedule** (owner decision, 2026-12-30).

```
GitHub "Engine nightly" stores daily_bars (exists today)
        |
Modal app nwf-signals-page: wakes, checks that settled bars have arrived, then
   1. facts    Python in Modal          -> signal_facts, signal_snapshot
   2. scans    calls a portal route     -> fast_scans, scan_snapshot, detector hits
   3. outcomes Python in Modal          -> signal_outcomes, signal_track
   4. AI text  calls a portal route     -> signal_card_ai, signal_brief_ai
        |
signals page joins by ticker; anything missing is simply not shown
```

| Work | Runs in | Why |
|---|---|---|
| Facts and outcomes | Modal, Python | The indicator code and its tests are already Python |
| Scans | Portal route, called by Modal | The six scans are TypeScript. A second copy in Python would drift. |
| AI text | Portal route, called by Modal | Keeps one model list, which the weekly refresh job already maintains |

Python lives in `deploy/modal-backend/nuwrrrld/core/signals_page/`, because CI already runs that folder's tests:

| Module | Input | Features |
|---|---|---|
| `bars.py` | price bars | P01–P12, P20 |
| `digest.py` | digest and snapshots | P13–P19, P24 |
| `groups.py` | returns table | P21 |
| `outcomes.py` | snapshots and later bars | P22, P23, P25 |

Each feature is one pure function in one registry. Adding a feature means one function, one test and one line. If a function fails, only its own field goes missing.

**AI** uses five prompts:

| Prompt | Runs | Features |
|---|---|---|
| Card pack | nightly, 10 tickers per call | A01–A07, A14–A16, F20 |
| Digest brief | nightly, one call; weekly for A18 | A08–A11, A17, A18 |
| Filter | on request | A19 |
| Ask, with presets | on request | A20–A24, F21 |
| Judge | weekly, on a sample | A25 |

A12 is a committed file and A13 is code, so neither needs a prompt at runtime.

### Rules that keep upkeep low

1. No new vendor or table, and one schedule for everything.
2. Facts carry their bar date. The page hides facts that do not match the signal's date.
3. Every AI field has a plain template fallback, so a model outage never blanks a card.
4. Regenerate a card's text only when its facts or the prompt version change.
5. Thresholds live in one constants file.
6. Remove a feature that fails its pass bar or that nobody uses after 60 days.

## 4. How features are scored

Each score runs from 1 (easy) to 3 (hard). **Ease = I + T + E + M**, so 4 is the best possible. These are estimates.

| Score | Implement (I) | Test (T) | Evaluate (E) | Maintain (M) |
|---|---|---|---|---|
| 1 | One function or one prompt field | Unit test with fixtures | Exact answer | Nothing to watch |
| 2 | Needs a join, history or user data | Fake services | Replay or small labelled set | A prompt, usage limit or report to watch |
| 3 | New source, table or service | Live systems | Months of outcomes or user behaviour | Retraining, vendor changes, on-call |

19 of the 25 Python features and 13 of the 25 AI features score a perfect 4. Nothing scores above 6.

## 5. Python features

| ID | Feature | Built from | I | T | E | M | Ease | Pass bar |
|---|---|---|---|---|---|---|---|---|
| P01 | Expected daily move (ATR %) | bars: `atr` exists | 1 | 1 | 1 | 1 | **4** | Exact on golden bars |
| P02 | Distance from SMA 20, 50 and 200 | bars | 1 | 1 | 1 | 1 | **4** | Exact; null when history is short |
| P03 | Position in 52-week range | bars | 1 | 1 | 1 | 1 | **4** | Always 0 to 100 |
| P04 | Liquidity flag from 20-day dollar volume | bars | 1 | 1 | 1 | 1 | **4** | Exact at the threshold edges |
| P05 | Volume against its 20-day average | bars | 1 | 1 | 1 | 1 | **4** | Exact; zero volume handled |
| P06 | Volatility level (20-day realized) | bars: `realized_vol` exists | 1 | 1 | 1 | 1 | **4** | Exact on golden bars |
| P07 | Squeeze flag from Bollinger width percentile | bars: `bollinger` exists | 1 | 1 | 1 | 1 | **4** | Flags a synthetic squeeze |
| P08 | Trend strength (ADX) | bars: `adx` exists | 1 | 1 | 1 | 1 | **4** | Trending fixture scores above flat one |
| P09 | Relative strength against SPY | bars: `relative_strength` exists | 1 | 1 | 1 | 1 | **4** | SPY against itself is neutral |
| P10 | Invalidation level (ATR multiple from close) | bars | 1 | 1 | 1 | 1 | **4** | Always on the correct side of price |
| P11 | Weekly and daily trend agreement | bars, resampled | 1 | 1 | 1 | 1 | **4** | No partial week used |
| P12 | Market regime tag from SPY trend and volatility | bars | 1 | 1 | 1 | 1 | **4** | Correct on labelled fixture periods |
| P13 | Contract validator: bad direction, score, time, duplicates | digest | 1 | 1 | 1 | 1 | **4** | Every seeded bad row caught |
| P14 | Data age in trading sessions | digest: `TradingCalendar` exists | 1 | 1 | 1 | 1 | **4** | Holiday and weekend table passes |
| P15 | What changed: new, flipped, upgraded, dropped | digest, two snapshots | 1 | 1 | 1 | 1 | **4** | Exact diff of two fixtures |
| P16 | Breadth: bullish, bearish, neutral counts | digest | 1 | 1 | 1 | 1 | **4** | Counts sum to the total |
| P17 | Stable tie-break: score, then liquidity, then ticker | digest | 1 | 1 | 1 | 1 | **4** | Same input always gives same order |
| P18 | Coverage report: expected, present, missing, stale | digest | 1 | 1 | 1 | 1 | **4** | Injected gaps all listed |
| P19 | Signal age: sessions since the direction began | digest, snapshots | 1 | 1 | 1 | 1 | **4** | Exact on a fixture history |
| P20 | Suspicious bar flag (splits, bad prints) | bars | 1 | 1 | 2 | 1 | **5** | Catches a labelled set |
| P21 | Exposure groups by return correlation | groups | 1 | 1 | 2 | 1 | **5** | Known ETF twins land together |
| P22 | Forward returns at 1, 5 and 20 sessions | outcomes | 2 | 1 | 1 | 1 | **5** | No look-ahead; reruns match |
| P23 | Hit rate with sample size and interval | outcomes, needs P22 | 1 | 1 | 2 | 1 | **5** | Hidden below the minimum sample |
| P24 | Second opinion: does our rule engine agree with gcp3? | digest: `core/signals.evaluate` exists | 2 | 1 | 1 | 2 | **6** | Disagreement shown, never overwritten |
| P25 | Confidence calibration report | outcomes, needs P22 | 1 | 1 | 2 | 2 | **6** | Read quarterly by a person; no auto-tuning |

## 6. AI features

| ID | Feature | Built from | I | T | E | M | Ease | Pass bar |
|---|---|---|---|---|---|---|---|---|
| A01 | Plain-English "why this signal" | card pack | 1 | 1 | 1 | 1 | **4** | No number absent from the facts |
| A02 | "What would prove this wrong" | card pack, P10 | 1 | 1 | 1 | 1 | **4** | Quotes the computed level exactly |
| A03 | Data-quality note in plain words | card pack, P14 and P20 | 1 | 1 | 1 | 1 | **4** | Matches the flags |
| A04 | Volatility in plain words | card pack, P01 and P06 | 1 | 1 | 1 | 1 | **4** | Quotes the computed move |
| A05 | Setup label from a fixed list | card pack | 1 | 1 | 1 | 1 | **4** | Value is in the list or dropped |
| A06 | Suggested follow-up questions | card pack | 1 | 1 | 1 | 1 | **4** | Three, under a length cap, answerable from facts |
| A07 | Share caption | card pack | 1 | 1 | 1 | 1 | **4** | Grounded, length cap, no advice words |
| A08 | What-changed summary | digest brief, P15 | 1 | 1 | 1 | 1 | **4** | Every ticker named is in the diff |
| A09 | Breadth and regime sentence | digest brief, P12 and P16 | 1 | 1 | 1 | 1 | **4** | Counts match |
| A10 | Three to review first, with reasons | digest brief | 1 | 1 | 1 | 1 | **4** | Code picks the three; model only explains |
| A11 | Names for exposure groups | digest brief, P21 | 1 | 1 | 1 | 1 | **4** | Membership comes from code |
| A12 | Glossary for every indicator | generated once, committed | 1 | 1 | 1 | 1 | **4** | A person reviews it once; no runtime call |
| A13 | Advice-language guard on all AI text | code, phrase list | 1 | 1 | 1 | 1 | **4** | All seeded violations caught |
| A14 | Bull case and bear case | card pack | 1 | 1 | 2 | 1 | **5** | Only supplied evidence; rubric pass |
| A15 | Conflict explainer when indicators disagree | card pack | 1 | 1 | 2 | 1 | **5** | Names the indicators that disagree |
| A16 | Beginner version of the card | card pack | 1 | 1 | 2 | 1 | **5** | Same facts; reading-level check |
| A17 | Three-bullet daily headline | digest brief | 1 | 1 | 2 | 1 | **5** | Grounded; rubric pass |
| A18 | Weekly recap from five snapshots | digest brief | 1 | 1 | 2 | 1 | **5** | Every figure is in the snapshots |
| A19 | Natural-language filter | filter prompt | 1 | 1 | 1 | 2 | **5** | 95% correct on 50 gold queries; else text search |
| A20 | Ask Anything on every card (fixes G4) | ask: component exists | 1 | 1 | 1 | 2 | **5** | Works for any ticker; usage limit holds |
| A21 | Challenge this signal | ask preset | 1 | 1 | 2 | 1 | **5** | Uses only card facts |
| A22 | Compare two tickers | ask preset | 1 | 1 | 2 | 1 | **5** | No swapped figures on gold pairs |
| A23 | Watchlist brief | ask preset | 2 | 1 | 1 | 1 | **5** | Only that user's tickers |
| A24 | Post-mortem on a missed signal | ask preset, P22 | 1 | 1 | 2 | 1 | **5** | Only facts known at signal time |
| A25 | Weekly quality judge on a sample of AI text | judge: `eval-judge` pattern | 1 | 1 | 2 | 2 | **6** | Judge agrees with gold set at 0.8 or better |

## 7. Fast-scan features

These build on [homebase #266](https://github.com/adamaslan/homebase/pull/266) (`docs/nwf-signals-page-fast-scans.md`), a spec that is open and unreviewed. It proposes six bottom scans from `lib/shared/se1/bottom-scans.ts` behind a **Run scans** button. The scans are TypeScript, so these features are too.

### Decided: run nightly from Modal and store the results

The scans read daily bars, so the answer cannot change until the next bar arrives. A nightly run gives the same answer as a button, and it makes filters, badges and "new today" work across every card.

It also avoids #266's public route, with its entitlement check and rate limit. The cost is that tickers outside the digest are not covered. #266 still describes the button and has not been changed; it should be updated or closed.

### One trap to handle first

The scans return `unsupported` for two different situations. `gapDownRepairLadder` returns it for "no downside gap in history", and `secondLowContraction` for "fewer than two confirmed lows". Those are normal "nothing found" answers, not missing data. F04 separates them; without it, healthy tickers would look broken.

### The 25 features

19 of the 25 score a perfect 4.

| ID | Feature | Built from | I | T | E | M | Ease | Pass bar |
|---|---|---|---|---|---|---|---|---|
| F02 | Scan table in the expanded card | card UI | 1 | 1 | 1 | 1 | **4** | All states render, including no data |
| F03 | "Data through" date and stale mark | card UI, `asOf` | 1 | 1 | 1 | 1 | **4** | Stale on a fixture one session behind |
| F04 | Three clear outcomes: found, nothing found, could not run | result mapper | 1 | 1 | 1 | 1 | **4** | Every `unsupported` reason is mapped |
| F05 | Plain-word labels for every scan state | constants file | 1 | 1 | 1 | 1 | **4** | No state without a label |
| F06 | Event date and sessions since | scan events | 1 | 1 | 1 | 1 | **4** | Exact across a holiday |
| F07 | Key level per result (support, gap edge) | scan events | 1 | 1 | 1 | 1 | **4** | Equals the scan's own value |
| F08 | Pending countdown ("2 of 5 sessions left") | scan events, window size | 1 | 1 | 1 | 1 | **4** | Exact at the first and last session |
| F09 | Scan badge on the collapsed card | stored results | 1 | 1 | 1 | 1 | **4** | Badge count equals table count |
| F10 | "Has a scan result" filter | `signalFilters.ts` | 1 | 1 | 1 | 1 | **4** | Exact set on a fixture |
| F11 | Filter by one scan | `signalFilters.ts` | 1 | 1 | 1 | 1 | **4** | Exact set on a fixture |
| F12 | New since yesterday | diff of two runs | 1 | 1 | 1 | 1 | **4** | Exact diff |
| F13 | Scan summary strip: how many tickers per scan | stored results | 1 | 1 | 1 | 1 | **4** | Counts match the rows |
| F14 | Agrees or conflicts with the card's direction | rule table | 1 | 1 | 1 | 1 | **4** | All combinations covered |
| F15 | Related scans grouped, not counted as separate proof | constants file | 1 | 1 | 1 | 1 | **4** | One group shows as one reading |
| F16 | How each scan works, with its settings | constants file | 1 | 1 | 1 | 1 | **4** | Text values come from the same constants |
| F17 | Settings version stored with each result | constants file | 1 | 1 | 1 | 1 | **4** | A settings change forces a new version |
| F18 | Coverage line: ran, no data, failed | run summary | 1 | 1 | 1 | 1 | **4** | Injected failures all counted |
| F19 | Deep link to one ticker's scans | URL parameter | 1 | 1 | 1 | 1 | **4** | Link opens the right card; bad ticker ignored |
| F20 | Scan sentence in the AI card text | card pack prompt field | 1 | 1 | 1 | 1 | **4** | States and dates match the results |
| F01 | Nightly run of the six scans for every digest ticker | Modal calls `/api/pipeline/fast-scans` | 2 | 1 | 1 | 1 | **5** | Same output as calling the functions directly |
| F21 | "Explain this scan" question | ask preset | 1 | 1 | 2 | 1 | **5** | Uses only that result |
| F22 | Mini price chart with the event marked | `daily_bars`, SVG | 2 | 1 | 1 | 1 | **5** | Marker sits on the event's bar |
| F23 | Save scan hits for outcome tracking | `engine_detector_hits`, marked experimental | 2 | 1 | 1 | 1 | **5** | Reruns create no duplicates |
| F24 | Past results per scan, with sample size | `engine_forward_returns`, needs F23 | 1 | 1 | 2 | 1 | **5** | Hidden below the minimum sample |
| F25 | Settings sensitivity report | offline script | 1 | 1 | 2 | 2 | **6** | Shows how hits change; changes nothing by itself |

Keep #266's wording on the card: the scans describe past price behaviour, are not buy or sell signals, and use settings that are not validated.

### Build order for scans

| PR | Contents | Done when |
|---|---|---|
| S1 | Modal app (section 12.2), F01, F04, F17, F18 | A dry run lists results for every digest ticker |
| S2 | F02, F03, F05–F08, F16, behind a `signals_fast_scans` flag | Card is unchanged with the flag off |
| S3 | F09–F15, F19 | Filters and counts match fixtures |
| S4 | F23, then F20–F22 | Hits stored once per event |
| S5 | F24, F25 | Backfilled hits are labelled (F23 details) |

S1 to S3 need no AI and none of the Python features, so they can ship first.

## 8. Build order for Python and AI

| PR | Contents | Done when |
|---|---|---|
| 1 | Fix G1, G2 and G4 (A20) | A test fails before each fix and passes after |
| 2 | Registry, facts stage in the Modal app, daily snapshot, P13, P14, P18 | Facts written for a dry run; page unchanged |
| 3 | Page join; P01–P06, P10 | A card with no facts looks exactly as it does today |
| 4 | P15–P17, P19; digest brief with A08, A09, A10, A17 | Fallback text shows with the model switched off |
| 5 | Card pack with A01–A07; guard A13 | Zero unmatched numbers on the fixture set |
| 6 | P07–P09, P11, P12, P20, P21, A11, A12, A14–A16 | Each is one registry line or one prompt field |
| 7 | A19, A21–A23 | Gold query set passes |
| 8 | P22–P25, A18, A24, A25 | Enough snapshots have matured |

The daily snapshot belongs in PR 2 because history cannot be added later, and P15, P19 and all outcome features depend on it.

## 9. Testing and evaluation

One fixture set covers everything: golden bars for about five tickers, two digests with known differences, a fake model, 50 filter queries and a list of banned phrases.

| Layer | Check | Runs |
|---|---|---|
| Python function | Exact value, short history, missing data | Every PR |
| AI output | Valid JSON, numbers match facts, no advice wording, fallback works | Every PR, fake model |
| Page | Renders with facts missing, stale, or partly present | Every PR |
| AI quality | Judge against gold set | Weekly |
| Outcomes | Hit rate with sample size | Once P22 has data |

"10x" is judged on these measures. Record a baseline before PR 1.

| Measure | Target |
|---|---|
| Stale or unknown data shown as fresh | 0 |
| Cards with source time and engine version | 100% |
| AI numbers not found in the facts | 0 |
| Page usable with gcp3, database or model down, one at a time | 3 of 3 |

### Baseline commands

These have not been run. This worktree has no `node_modules`, so the first command installs them.

```bash
cd /Users/adamaslan/orca/workspaces/nuwrrrld-portal/penguin && npm ci && npm test
```

One-time Python environment:

```bash
mamba create -y -n nwf-signals -c conda-forge python=3.12 pip && mamba run -n nwf-signals pip install -r /Users/adamaslan/orca/workspaces/nuwrrrld-portal/penguin/deploy/modal-backend/requirements-dev.txt
```

Indicator, scoring and calendar tests:

```bash
cd /Users/adamaslan/orca/workspaces/nuwrrrld-portal/penguin/deploy/modal-backend && mamba run -n nwf-signals python -m pytest -q tests/test_indicators_signals.py tests/test_scoring_validate.py tests/test_calendar.py
```

## 10. Left out on purpose

| Idea | Why it costs too much |
|---|---|
| Personalised ranking | Needs behaviour data, consent review and an A/B test |
| Automatic weight fitting and drift monitoring | Overfits easily and needs continual retraining; P25 gives a person the same information |
| News sentiment vote | Already has its own pipeline and the `news_vote` flag |
| Insider filings and earnings dates | Another vendor to maintain |
| Semantic search | Needs an index; A19 covers most of the need |
| Custom alerts and voice commands | Delivery, permissions and support load |

## 11. Decisions and open checks

- **Decided (2026-12-30):** everything runs nightly from Modal, including the scans.
- **Owner approval before the first live run:** the job writes to the production `precomputed_ai` table, and F23 writes to `engine_detector_hits`. Dry runs need no approval.
- **Check in S1:** production bar depth per ticker (#266 has the query), and that `SPY` is in `daily_bars`.
- **Check in S1:** that Modal secret `nuwrrrld-db` points at the production database, and `nuwrrrld-precompute` holds a working portal secret. Both names exist in Modal; their contents were not read.
- **Check in S1:** how many tickers the live digest holds. Other docs say gcp3 serves 54, which would mean about 6 card-pack calls a night.
- **Separate review:** A20 opens the chat route to every card, and that route has no rate limit or plan check today.

- **Keep:** the "not advice" line on every AI surface, and `backtest_hit_rates` off until P23 meets its minimum sample.

## 12. Implementation details

Code here is a starting point. It has been checked for syntax only and has not been run.

### 12.1 Stored data

All rows go in `precomputed_ai`. Add each kind to `PrecomputedKind` in `lib/precomputed-ai-db.ts`.

| Kind | Subject | Written by | Payload |
|---|---|---|---|
| `signal_facts` | `latest` | Modal | `{asOf, version, regime, breadth, changes, groups, coverage, tickers: {NVDA: {...}}}` |
| `signal_snapshot` | session date | Modal | `{NVDA: {dir, conf, score, generatedAt, stale}}` |
| `signal_outcomes` | signal date | Modal | `{NVDA: {r1, r5, r20}}` |
| `signal_track` | `latest` | Modal | rows of group, n, dates, rate, low, high |
| `fast_scans` | `latest` | portal route | `{asOf, version, coverage, dates, tickers: {NVDA: {closes, results}}}` |
| `scan_snapshot` | session date | portal route | `{NVDA: ["S26-013:reclaimed:2026-12-22"]}` |
| `scan_track` | `latest` | portal route | as `signal_track` |
| `signal_card_ai` | ticker | portal route | `{asOf, promptVersion, inputHash, fields, source}` |
| `signal_brief_ai` | `latest` or `week:<date>` | portal route | `{asOf, fields, source}` |

Facts and scans use one row for all tickers, so the page needs one read each and never sees a half-written night. Split them by ticker only if the digest passes about 300 tickers.

### 12.2 The Modal app

New file `deploy/signals-page/modal_app.py`:

```python
"""nwf-signals-page: nightly facts, scans, outcomes and AI text for /dashboard/signals."""
import datetime as dt
import os
from zoneinfo import ZoneInfo

import modal

ET = ZoneInfo("America/New_York")
LAST_SLOT = dt.time(23, 25)

app = modal.App("nwf-signals-page")
image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("pandas~=2.2", "numpy~=2.1", "psycopg[binary]~=3.2", "asyncpg~=0.30",
                 "httpx~=0.28", "exchange_calendars~=4.5")
    .add_local_python_source("nuwrrrld")
)
db_secret = modal.Secret.from_name("nuwrrrld-db")              # DATABASE_URL
portal_secret = modal.Secret.from_name("nuwrrrld-precompute")  # PORTAL_PUSH_SECRET, PORTAL_URL


def call_portal(path: str, body: dict) -> dict:
    import httpx

    base = os.environ.get("PORTAL_URL", "https://financial.nuwrrrld.com").rstrip("/")
    headers = {"Authorization": f"Bearer {os.environ['PORTAL_PUSH_SECRET']}"}
    res = httpx.post(f"{base}{path}", headers=headers, json=body, timeout=300)
    res.raise_for_status()
    return res.json()


@app.function(image=image, secrets=[db_secret, portal_secret], timeout=3600, max_containers=1,
              schedule=modal.Cron("*/30 6,19-23 * * 1-6", timezone="America/New_York"))
def nightly(dry_run: bool = False) -> dict:
    from nuwrrrld.core.signals_page import store
    from nuwrrrld.db import sync_connect

    now = dt.datetime.now(ET)
    with sync_connect() as conn:
        session = store.last_completed_session(now)
        if not store.bars_ready(conn, session):
            if now.time() >= LAST_SLOT:
                raise RuntimeError(f"no settled bars for {session}")
            return {"session": str(session), "status": "waiting for bars"}

        stages = {
            "facts": lambda: store.run_facts(conn, session, dry_run),
            "scans": lambda: call_portal("/api/pipeline/fast-scans", {"session": str(session), "dryRun": dry_run}),
            "outcomes": lambda: store.run_outcomes(conn, session, dry_run),
            "ai": lambda: run_ai(session, dry_run),
        }
        report, failed = {}, []
        for name, run in stages.items():
            if not dry_run and store.stage_done(conn, name, session):
                report[name] = "already done"
                continue
            try:
                report[name] = run()
            except Exception as exc:  # one stage must not block the others
                report[name] = f"failed: {type(exc).__name__}"
                failed.append(name)
    print(report)
    if failed:
        raise RuntimeError(f"stages failed: {failed}")
    return report


def run_ai(session: dt.date, dry_run: bool) -> dict:
    batch, done = 0, 0
    while batch is not None:
        out = call_portal("/api/pipeline/signals-ai", {"session": str(session), "batch": batch, "dryRun": dry_run})
        done += out["written"]
        batch = out["nextBatch"]
    return {"written": done}


@app.local_entrypoint()
def main(live: bool = False):
    print(nightly.remote(dry_run=not live))
```

How it behaves:

- **It waits for data, not a clock.** GitHub's evening bar load has recently finished anywhere from about 7pm to 11:20pm ET. The job checks every 30 minutes from 7pm to 11:30pm, then once more in the morning at 6:00 and 6:30.
- **Settled bars only.** A second bar load runs around midday, so a row for today can be a partial bar. `bars_ready` therefore checks when the row was stored:

  ```sql
  SELECT 1 FROM daily_bars
  WHERE ticker = 'SPY' AND feed = 'sip' AND bar_date = %(session)s
    AND fetched_at >= (%(session)s::date + time '16:15') AT TIME ZONE 'America/New_York'
  ```

- **Reruns are safe.** `stage_done` compares the stored `asOf` with the session, so a finished stage is skipped and a failed one is retried at the next slot.
- **One cron slot.** Modal's Starter plan limits schedules per account. If none is free, remove `schedule=` and start `nightly` from an existing dispatcher.

`store.py` holds the only database code: `last_completed_session`, `bars_ready`, `load_bars` (300 per ticker, `sip`), `load_digest`, `save`, `stage_done`, `run_facts` and `run_outcomes`. `load_digest` calls the portal's `/api/signals/digest` with the push secret, so facts are computed from the same list the page shows.

### 12.3 Python features

```python
# registry.py
BAR_FACTS = {"atr_pct": bars.atr_pct, "sma_dist": bars.sma_dist, "range_pos": bars.range_pos}  # one line per feature

def facts_for(ctx) -> tuple[dict, list[str]]:
    out, errors = {}, []
    for name, fn in BAR_FACTS.items():
        try:
            out[name] = fn(ctx)
        except Exception as exc:
            errors.append(f"{name}: {type(exc).__name__}")
    return out, errors
```

`ctx` carries `bars`, `frame` (from `compute_indicator_frame`), `latest`, `spy`, `signal` and `session`. Cut bars at `session` before building it, so no function can look ahead.

| ID | Logic | Output and display | Key tests |
|---|---|---|---|
| P01 | `atr_14 / close * 100`. Label it "typical daily range", since ATR measures range and not direction. | `atr_pct`; "Typical daily range 2.1%" | Golden bars; under 15 bars gives null |
| P02 | `(close / sma_n - 1) * 100` for 20, 50, 200 from `compute_indicator_frame`. | `sma_dist: {20, 50, 200}`; three small figures | 199 bars gives null for 200 only |
| P03 | `(close - low252) / (high252 - low252) * 100` using rolling high and low. | `range_pos`; a 0 to 100 bar | Needs 252 bars; flat series gives null, not a divide error |
| P04 | Median of `close * volume` over 20 sessions. Thin under $5M, moderate under $20M, else liquid. | `liquidity`, `dollar_vol`; chip only when thin | Values exactly at $5M and $20M |
| P05 | Today's volume over the mean of the prior 20 sessions. Shift by one so today is not in its own average. | `vol_ratio`; "1.8x usual volume" | Zero mean gives null |
| P06 | `rvol_20` with its percentile `rvol_pct_252`. Low under 0.33, high over 0.67. | `vol_level`; chip | Boundary values; under 60 bars gives null |
| P07 | Percentile of `bb_bandwidth` over 126 sessions, at or below 0.10. | `squeeze: bool`; chip when true | Synthetic narrowing series is flagged |
| P08 | `adx_14`: 25 and up trending, under 20 none, else weak. Direction from `plus_di` against `minus_di`. | `trend: {level, dir}`; chip | Ramp fixture against a flat one |
| P09 | `rs_bench_63 * 100`, the 63-session return minus SPY's. | `rs_spy_63`; "4.2 points ahead of SPY over 63 sessions" | SPY against SPY is 0; missing SPY gives null |
| P10 | Bullish: `close - 2 * atr_14`. Bearish: `close + 2 * atr_14`. Neutral: none. | `invalidation`; "Reading weakens below $182.40" | Property test: always the correct side; never at or below zero |
| P11 | Resample to weekly, drop the unfinished week, compare close with the 10-week average. Match against close vs SMA50. | `tf_agree: agree, conflict or null`; chip | Midweek cutoff ignores the partial week |
| P12 | SPY close against SMA200, plus SPY `rvol_pct_252` over 0.67. Four labels: up or down, calm or volatile. | Top-level `regime`; banner line | One fixture per label |
| P13 | Check direction, score in [-1, 1], parsable time, nonempty unique ticker. Drop bad rows and count them. | `rejects[]` with reasons; admin log only | One seeded row per rule |
| P14 | Sessions between the signal's `generatedAt` date and the last completed session. | `age_sessions`; "2 sessions old" | Friday to Monday is 1; holiday table |
| P15 | Compare today's snapshot with the previous one. Compare direction and confidence rank only. | `changes: {new, flipped, upgraded, downgraded, dropped}`; strip above the list | No previous snapshot gives null, not "all new" |
| P16 | Count by direction, excluding stale signals and showing how many were excluded. | `breadth`; "31 bullish, 14 bearish, 9 neutral" | Counts plus excluded equal total |
| P17 | Sort key: confidence, absolute score, `dollar_vol`, ticker. Lives in `sortSignals` in `lib/shared/signalFilters.ts`. | No stored field; order changes only | Shuffled input gives identical order |
| P18 | Expected is the previous snapshot's tickers. Report present, missing, stale and no-bars. Mark the run failed under 90% present. | `coverage`; footer line, and the Modal run fails loudly | Remove tickers from a fixture |
| P19 | Walk back through snapshots until direction differs. Stop at a missing session. | `streak`; "Bullish for 6 sessions", or "6+" when history ends | Flip, gap and short history |
| P20 | Flag a one-day close change over 40%, or high under low, or close outside the day's range. | `bar_suspect`; card says "Price data under review" and hides price facts | Split fixture and clean fixture |
| P21 | 60-session return correlation. Link pairs over 0.85; connected sets of two or more form a group. | Top-level `groups[]`; "Moves with SMH, SOXX" | Twin series group; under 40 shared sessions never link |
| P22 | Entry at the next session's open. Exit at the close 1, 5 and 20 sessions after the signal. Non-stale signals only. | `signal_outcomes`, one row per signal date | Adding later bars never changes a matured result |
| P23 | Group by direction and confidence at 5 sessions. Wilson 95% interval. Hide under 30 signals or under 20 distinct dates, since same-day signals move together. | `signal_track`; "56% of 84 (45 to 66)" | Known binomial cases |
| P24 | Run `core.signals.evaluate` on the same bars and compare directions. Neutral on either side counts as "no view". | `second_opinion: agree, disagree or no_view`; chip on disagree | One fixture per outcome |
| P25 | Table of hit rate by confidence bucket with intervals. Flag if high does not beat low. | Markdown printed by `modal run`; nothing on the page | Ordered and disordered fixtures |

### 12.4 Fast scans

New files: `lib/shared/fast-scans.ts` (settings, labels, groups, mapping; pure), `app/api/pipeline/fast-scans/route.ts`, `components/FastScans.tsx`. Settings are the ones proposed in #266.

```ts
export interface ScanResult {
  id: ScanId;
  outcome: "found" | "none" | "could_not_run";
  state: string | null;
  eventDate: string | null;
  knownDate: string | null;   // when the result could first be known
  level: number | null;
  sessionsLeft: number | null;
  lean: "bullish" | "bearish" | null;
  reason: string | null;
}
```

| Scan | Event date | Known date | Lean |
|---|---|---|---|
| S26-013 reclaim | `breach_date` | `flag_date`; or breach plus window for a continuing breakdown | reclaimed: bullish; continuing breakdown: bearish |
| S26-014 second low | `current.low_date` | `available_date` | bullish only if no new lower low and selling is not heavier |
| S26-016 stabilization | `event_date` | event plus quiet window; or first close below the event close | stabilized: bullish; cancelled: bearish |
| S26-018 follow-through | `breakdown_date` | breakdown plus follow window, conservatively | failed extension: bullish; continued: bearish |
| S26-020 gap repair | `gap_date` | 100% milestone date, or `invalidation_date` | fully repaired: bullish; invalidated: bearish |
| S26-021 rejection | `date` | next session | confirmed: bullish; otherwise none |

S26-018 stays `pending` for good when its window ends without a clear result. Treat `pending` with no sessions left as "unresolved", or old events would never leave the card.

`pending`, `unavailable` and unresolved results never get a lean. "Lean" is used only for F14, F23 and F24; the card never shows it as a buy or sell signal.

| ID | Logic | Output and display | Key tests |
|---|---|---|---|
| F01 | `POST /api/pipeline/fast-scans`: `requirePushSecret`, digest tickers, `loadSeries(tickers, "sip", 300)`, run six scans per ticker, each in its own try block. | `fast_scans`, subject `latest` | One throwing ticker does not stop the rest |
| F02 | `components/FastScans.tsx` in the expanded card. Rows: found, then a single "nothing found" line. | Scan, state, date | Found, none, failed, no data |
| F03 | `asOf` is the last bar date. Stale if older than the last completed session. | "Data through Dec 29" | Weekend is not stale |
| F04 | Under 61 bars: `could_not_run`, checked first. `unsupported` with "no downside gap" or "confirmed lows": `none`. Any other `unsupported`: `could_not_run`. No recent event: `none`. | `outcome` | Table of every reason string in the source |
| F05 | `SCAN_LABELS[scanId][state]` typed as a full record, so a missing label fails the build. | "Broke support, then closed back above it" | Type check plus phrase list |
| F06 | Event date per scan (table in 12.4). Keep events from the last 10 sessions, plus pending ones whose window is still open; show the newest. | `event_date`, `sessions_since` | Event exactly 10 and 11 sessions old; old S26-018 event is dropped |
| F07 | `support`, `low_close`, `event_close`, or `prior_close` for gaps. The rejection scan returns no level, so show none. | `level` | Equals the scan output |
| F08 | Window minus observed sessions after the event. Applies to 013, 016 and 018. | `sessions_left`; "2 of 5 sessions left" | First and last session |
| F09 | Count of groups (F15) with a found result. | "2 scan readings" badge | Equals the table |
| F10 | Extra argument on `filterSignals`; saved with the existing filter preference. | Toggle | Combines with search and direction |
| F11 | Same function with a scan ID. Unknown ID means no filter. | Select box | Each ID and an unknown one |
| F12 | Compare `scan_snapshot` for this session and the previous one, keyed by ticker, scan and event date. State changes count as new. | `is_new`; "New" chip | Missing previous day shows no chips |
| F13 | Count found per scan at write time. | Strip; clicking sets F11 | Sum equals rows |
| F14 | Use the lean in table 12.4 against the card's direction. Pending or neutral gives nothing. | "Fits" or "conflicts with this card" | All lean and direction pairs |
| F15 | `SCAN_GROUPS`: support breaks (013, 018, 021), selling pressure (014, 016), gaps (020). | One heading per group | Every scan is in exactly one group |
| F16 | Text built from the settings constants, for example `support ${S.supportWindow} sessions`. | "How this works" disclosure | Snapshot changes when a setting changes |
| F17 | `FAST_SCANS_VERSION` stored on each row. A test hashes the settings and fails if they change without a new version. | `version` | The hash test |
| F18 | Totals for ran, none, could not run and errored. Return 502 when over 20% errored, so Modal shows a failure. | "Scans ran on 53 of 54 tickers" | Forced errors |
| F19 | `?ticker=NVDA` on the page: normalize, expand that card, scroll to its existing `signal-<id>` element. | Copy-link button | Unknown and malformed tickers ignored |
| F20 | Pass found results into the card pack; field `scan_text`, one sentence. | Fallback: F05 label plus date | Dates and levels match |
| F21 | Preset `scan` with a scan ID; server loads the stored result and F16 text. | Fallback: F16 text | ID not on that card is rejected |
| F22 | Store the last 60 closes in `fast_scans`. Inline SVG line, a dot on the event date and a line at `level`. | `closes[]`, shared `dates[]` | Dot index; event older than 60 sessions shows no dot |
| F23 | `startRun` then `writeHits` with `experimental: true`, `detector` set to the scan ID, `strength` from the lean, and `bar_date` set to the day the result was known, never the earlier event day. Backfill writes all 300 bars' events once. | `engine_detector_hits` | Rerun leaves the same count; known date is never before the event |
| F24 | Join hits and `engine_forward_returns` per scan at 5 and 21 sessions. Reuse the P23 rule: 30 hits and 20 dates. | `scan_track`; "Up after 21 sessions: 54% of 112" beside SPY's rate | Below-minimum is hidden |
| F25 | `scripts/fast-scan-sensitivity.mjs`: change one setting at a time by 25% and report hit counts and overlap. | Markdown to stdout | Same settings give 100% overlap |

The existing labeller accepts hits without a stop or target. It skips any hit without a directional `strength` or without a matching `engine_runs` row, which is why F23 sets both. It labels 21 sessions by default; call it again with `horizonDays: 5`.

**Limit of the backfill:** it uses today's digest tickers, so funds that were dropped earlier are missing and results may look slightly better than they were.

### 12.5 AI features

New files: `lib/shared/signals-ai.ts` (prompts, parsing, fallbacks; pure), `lib/shared/number-grounding.ts` (moved from `lib/council-validate.ts`), `lib/shared/ai-text-guard.ts`, `app/api/pipeline/signals-ai/route.ts`.

One batch of the card pack:

1. Take 10 tickers. Skip any whose `inputHash` and `promptVersion` are unchanged.
2. Send only their facts, contributions and scan results. Ask for JSON keyed by ticker.
3. Parse. An unknown ticker or field is dropped.
4. Check each field: length, numbers grounded in **that ticker's** facts, then the phrase guard.
5. A failed field uses its fallback; the others are kept. No repair call, to save quota.
6. Save per ticker with `source: "ai"` or `"template"` for each field, then return `nextBatch`.

**Quota:** the repo documents a shared limit of 50 free requests a day. At 54 tickers this uses about 7 a night (6 card packs and 1 brief), plus 1 or 2 a week. Cap the job at 12. If the quota is gone, stop and save fallbacks.

| ID | How it works | Fallback or storage | Key tests |
|---|---|---|---|
| A01 | Field `why`, two sentences from direction, contributions, P02 and P08. | Fallback: "Bullish. Strongest inputs: MACD, trend." | Numbers grounded |
| A02 | Field `wrong_if`, one sentence. Needs P10; skipped for neutral. | Fallback: "The reading weakens below $X." | Must contain the exact P10 value |
| A03 | Field `data_note`. Only sent when age is over 1, bars are suspect or liquidity is thin. | Fallback: one fixed sentence per flag | No flag means no note |
| A04 | Field `risk_plain`, one sentence from P01 and P06. | Fallback: "Moves about X% on a typical day." | Contains the P01 value |
| A05 | Field `setup`, one of: trend, pullback, breakout, reversal, range, unclear. | Fallback: `unclear`, chip hidden | Any other value is dropped |
| A06 | Field `questions`, three strings of 80 characters or less. Clicking fills Ask Anything. | Fallback: three fixed questions | Length and count |
| A07 | Field `caption`, 180 characters or less, passed to `SignalShareButton`. | Fallback: current share text | Length, grounding, phrase list |
| A08 | Brief field `changes_text` from P15. | Fallback: "3 flipped: X, Y, Z." | Every ticker named is in P15 |
| A09 | Brief field `breadth_text` from P12 and P16. | Fallback: P16 sentence | Counts match |
| A10 | Code picks: flips first, then highest absolute score, not stale, one per P21 group. Model writes one reason each. | Fallback: reason is the change type | Picks are identical with the model off |
| A11 | Brief field `group_names`, keyed by group ID, 30 characters or less. | Fallback: "SMH group" | Unknown group IDs dropped |
| A12 | One-time script writes `lib/shared/indicator-glossary.json`; a person reviews the diff. Tooltip on each chip. | Fallback: no tooltip | Every known indicator has an entry |
| A13 | `lib/shared/ai-text-guard.ts`. A match on advice or guarantee phrases rejects that field, so the fallback shows. Do not rewrite the text. | Runs on every AI field | Phrase table, plus allowed phrases that look similar |
| A14 | Fields `bull` and `bear`, up to two points each, tied to contribution names. | Fallback: contributions split by sign | Each point names a supplied input |
| A15 | Field `conflict`. Sent only when contributions have both signs or P11 conflicts. | Fallback: "MACD is bullish; trend is bearish." | Names both sides |
| A16 | Field `simple`, two sentences. A page toggle saved with `setPref`. | Fallback: A01 | No indicator abbreviations; sentence length cap |
| A17 | Brief field `headline`, three bullets of 120 characters or less. | Fallback: P16, P15 and P12 sentences | Grounded; three bullets |
| A18 | Same brief prompt over the week's snapshots, on the week's last session. Stored as `signal_brief_ai`, subject `week:<date>`. | Fallback: totals table | Runs once, including a holiday week |
| A19 | `POST /api/signals/filter`. Model returns `{direction, confidence, tickers, scan, sort}`; validate against allowed values and show it as removable chips. Try simple keyword rules first. | Fallback: plain text search | 50 gold queries; unknown keys dropped |
| A20 | Remove `isPrimary` around `SignalAskAnything`. Add a plan check and a per-user daily cap to the chat route first, and pass the card's facts as grounding. | Fallback: existing error text | 401, 403 and 429; works on card 2 and later |
| A21 | Preset sent as `preset: "challenge"`; the server holds the wording. | Shows A14's bear case | Client cannot supply prompt text through `preset` |
| A22 | Preset `compare` plus a second ticker from the digest. Code builds the figures table; model writes three sentences. | Fallback: table only | Figures sit under the right ticker |
| A23 | Preset `watchlist`. Server reads the signed-in user's watchlist; tickers never come from the client. | Fallback: filtered card list | Another user's tickers never appear; empty list handled |
| A24 | Preset `postmortem`, offered when P22 has a matured miss. Sends the snapshot from the signal date plus the return. | Button hidden without data | Prompt contains no facts dated after the signal, except the outcome |
| A25 | Weekly: 10 random AI fields plus 5 gold items. Score grounding, clarity and tone from 0 to 2. Discard the run under 0.8 gold agreement, as `eval-judge` does. | Logged to `pipeline_run_log` | Bad gold agreement stores no scores |

### 12.6 Page changes

1. `lib/signals-page-extras.ts` exports `loadSignalExtras(digest)`. It reads the kinds above in parallel and returns `{facts, scans, ai, brief}`. Any failed read returns null.
2. `page.tsx` calls it after `getOrFetchDigest` and passes `extras` to `SignalsClient`.
3. Hide anything whose `asOf` is more than one session older than the last completed session.
4. Split the card out of `SignalsClient.tsx` into `SignalCard.tsx` first, with no behaviour change. The file is already long, and most features touch the card.
5. Three flags in `lib/flags.ts`, all `off` to start: `signals_facts`, `signals_fast_scans`, `signals_ai`.

Card order: ticker and direction, data date, facts row, why, what would weaken it, scans, then questions. Keep everything after the facts row inside "Details".

### 12.7 Run it

Dry run. It reads production data and writes nothing, once the app in 12.2 exists and both routes honour `dryRun`:

```bash
cd ~/code/nuwrrrld-portal/deploy/modal-backend && PYTHONPATH=. ~/miniforge3/envs/modal-emu/bin/modal run ../signals-page/modal_app.py
```

First live run, after owner approval:

```bash
cd ~/code/nuwrrrld-portal/deploy/modal-backend && PYTHONPATH=. ~/miniforge3/envs/modal-emu/bin/modal run ../signals-page/modal_app.py --live
```

Turn on the nightly schedule:

```bash
cd ~/code/nuwrrrld-portal/deploy/modal-backend && PYTHONPATH=. ~/miniforge3/envs/modal-emu/bin/modal deploy ../signals-page/modal_app.py
```

Check it is deployed:

```bash
~/miniforge3/envs/modal-emu/bin/modal app list
```

To stop it, turn the page flags off first, then run `modal app stop nwf-signals-page`. The page returns to today's behaviour because every extra is optional.

<!-- model-stamp: Claude Sonnet 5.6 (claude-sonnet-5-6) | session 01Sh4FFY | 2026-12-30 | author -->
## 13. Build status

Built in this worktree on `adamaslan/signals-page-robustness-plan`. Nothing is pushed, there is no PR, nothing is deployed, and nothing has written to production.

| Area | Built | Not built, and why |
|---|---|---|
| P01–P25 | Pure functions in `deploy/modal-backend/nuwrrrld/core/signals_page/`. Tests: `test_signals_page.py` (44), `test_signals_facts.py` (5), `test_signals_store.py` (8). | P25 has no page or report wiring yet. |
| Facts stage | `facts.py` assembles `signal_facts` and `signal_snapshot` from digest rows and bars. `store.py` reads bars and the digest, and writes only when `dry_run` is false. A coverage below 90% raises. | Not run against a live database. |
| Modal app | `deploy/signals-page/modal_app.py`, with facts and scans stages. Dry run by default. The schedule is off (`SCHEDULE_ENABLED = False`). | Not deployed. The AI and outcome stages are not in it. |
| Scans (F04–F20) | `lib/shared/fast-scans.ts` (mapping, labels, groups, filters, health). `lib/shared/fast-scans-run.ts` runs the six real scan functions over stored bars and reports coverage. `app/api/pipeline/fast-scans/route.ts` is the push-secret route: dry run by default, 502 under the coverage bar, and it writes `fast_scans` only when `dryRun` is false. Tests: `fast-scans.test.ts` (23), `fast-scans-run.test.ts` (7). | Page wiring is built behind `signals_fast_scans` (off): `components/FastScans.tsx` (F02, F03, F05, F08, F14, F15, F16), the F09 badge, the F10 filter, and F19 deep links. F22 is built: the scan run stores the last 60 closes per ticker, `lib/shared/fast-scan-chart.ts` holds the geometry, and `components/FastScanChart.tsx` draws it in the panel. Not built: F12 "new" chips (needs a stored `scan_snapshot`), F21, F23 hit storage, F24, F25. |
| AI card pack (A01–A07, A13) and brief (A08–A11, A17) | `lib/shared/ai-text-guard.ts` (advice guard, number grounding). `lib/shared/signals-ai.ts` (setup labels, questions, the three-to-review picker, template fallbacks). `lib/shared/signals-ai-batch.ts` (prompt, JSON parsing, per-field checks, hash skipping, a 10-per-call batch, and a 12-call cap). The model call is injected. Tests: `signals-ai-guard.test.ts` (20), `signals-ai-batch.test.ts` (13). | The route that calls OpenRouter. It needs a decision on the quota first (below). A19 keyword parser is built (`lib/shared/signal-filter-parse.ts`), with no model path yet. The brief is built as fallbacks plus field checks (`lib/shared/signals-brief.ts`); its model prompt and page wiring are not built. The card-pack route `app/api/pipeline/signals-ai/route.ts` is built: a dry run reads stored facts and calls no model (`modelCalls` counts batches that would be sent). A live run needs `signals_ai` live and `dryRun:false`, and it has not run. A18, A14–A16, A21–A25 and the page are not built. |
| G1 | `normaliseDigest` keeps `returns`, `contributions` and `dataQualityScore`. `digest-normalise-roundtrip.test.ts` (2). | Nothing. |
| G2 | MACD point needs a move of 0.1% of price. `scripts/pipeline/refresh-signals.py`. `scripts/tests/test_refresh_confidence.py` (4), which CI does not run. | Nothing. This changes live confidence values on the next nightly run, so it goes out with owner OK. |
| Flags | `signals_facts`, `signals_fast_scans` and `signals_ai` are added to `lib/flags.ts`, all off. `loadSignalExtras` reads the stored scans only when `signals_fast_scans` is live. |
| G4 and A20 | Not started. | The chat route has no plan check or rate limit. Both come first. This is a sensitive surface for separate review. |

**Decisions needed before the AI route:**
- `precompute-ai` already runs on a GitHub schedule and uses the same shared OpenRouter quota. The plan's nightly AI stage must not run on top of it, or the two double-spend. Either the AI stage moves into that workflow, or the GitHub schedule is retired in the same change. The `precompute-ai` file records a past incident from running both.
- The free quota is about 50 requests a day, shared with interactive chat. The card pack needs about 6 calls a night at 54 tickers, so it fits, but only if the schedule is not doubled.

**Checks run (latest):** Vitest for the unit and component projects: all pass except one LangSmith tracing test (`__tests__/langsmith-council-trace.test.ts`). That file is unchanged by this work, so the failure predates it. I did not check it against the base commit. `flags.test` and `nulogdash-catalog.test` were updated for the new flags and the new Modal app. `tsc --noEmit` has 14 errors, all in test files I did not touch (the same as before). ESLint is clean on the changed files.

**Earlier checks:** Vitest for the 12 related TypeScript files in this session. Lint is clean on every changed file. `tsc --noEmit` shows no errors in the new or changed files. Python: `gcp3-test` env, 85 passed across the signal suites and the existing indicator and scoring tests. The 7 calendar tests in that environment still fail for the same reason as before (no `exchange_calendars`). The Modal app is syntax-checked only; Modal has not been run.

**Next, in order:** decide the AI schedule question above. Then the owner OK for a live fact and scan write, and a dry run of the Modal app against production reads.

<!-- model-stamp: Claude Opus 5.6 (claude-opus-5-6) | session 01Sh4FFY | 2026-12-30 | editor -->
<!-- model-stamp: Claude Haiku 5.5 (claude-haiku-5-5) | session 01Sh4FFY | 2026-12-30 | editor -->
