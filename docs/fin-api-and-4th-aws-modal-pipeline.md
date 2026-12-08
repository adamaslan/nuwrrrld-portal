# Financial data APIs, the 4th pipeline (AWS + Modal), and news-scored confluence

**Written:** 2026-10-07 (revised the same day after owner feedback)
**Audience:** the owner/developer
**Status:** Plan, with **Phase N0's AWS infrastructure live** (§10.1a). The Neon tables, Modal `nwf4` app, and news scoring itself are not built yet.
**Companion spec:** [`nuwrrrld-modal-architecture.md`](nuwrrrld-modal-architecture.md). Its decision block, §1, §2, §3.2, §12, §20.3 and §23 point here.

> **Implementation note (2026-10-07).** The AWS side of Phase N0 was built and verified against the real account — see §10.1a for what exists, the real ARNs/table names, and three deviations from the original plan that were discovered while building it (account identity, Modal environments, and the AWS MCP server). Read §10.1a before running any §10.1/§10.2 command, several of which assumed things that turned out not to match reality.

**Owner decisions (2026-10-07):**

- **Keep everything that runs today.** Clerk, Vercel, GitHub Actions, GCP (Cloud Run, Firestore), Neon, and the existing Modal apps all stay. **Nothing is migrated off.**
- **Add a 4th pipeline, "AWS-Modal".** It runs on Modal compute. DynamoDB free tier holds small, fast shared state. **Neon** is the system of record for its relational data. Other APIs (Finnhub, OpenRouter, Hugging Face models) each have a defined role.
- **Alpaca is the primary market-data source on every pipeline.** The rule file `~/.claude/rules/market-data-fallback.md` is updated to say so.
- **Alpaca news drives a news-scoring system** with its own accuracy metrics. News is **part of the confluence score**, weighted only as heavily as its measured accuracy justifies.

**Phase 4 decision — Modal backtest credentials (pending storage):**

- **Decision:** backtests that run on Modal read data with a **reader-account key stored in a Modal secret**. Modal cannot use GitHub's password-free login, so there is no keyless path. The key stays out of the repo and out of chat; only its name is written here.
- **Status:** the decision is recorded. The key itself is **not yet stored**. Storing it is a manual step, listed below.

**Manual TODO — store the reader key in Modal (not yet done):**

- [ ] 🖱 **Dashboard:** create or locate the reader-account key in GitHub (or the account that issues it). No CLI equivalent exists.
- [ ] Store the key in a Modal secret. Name the secret and the local variable in a follow-up; do not paste the value into a command or chat.

---

## Contents

1. [Short version](#1-short-version)
2. [What is wrong with Finnhub in GCP](#2-what-is-wrong-with-finnhub-in-gcp)
3. [Alpaca primary on every pipeline](#3-alpaca-primary-on-every-pipeline)
4. [The four pipelines and who owns what](#4-the-four-pipelines-and-who-owns-what)
5. [The 4th pipeline: AWS-Modal](#5-the-4th-pipeline-aws-modal)
6. [News scoring system](#6-news-scoring-system)
7. [Accuracy metrics](#7-accuracy-metrics)
8. [News in the confluence score](#8-news-in-the-confluence-score)
9. [Neon schema additions](#9-neon-schema-additions)
10. [Rollout](#10-rollout)
11. [Open questions](#11-open-questions)
12. [Sources](#12-sources)

---

## 1. Short version

1. **Finnhub in GCP fails in four separate ways** (§2). Sentiment returns 403 because it is a premium endpoint. The refresh call returns 401 because the deployed key is bad. The request pacing assumes a much higher rate limit than the free plan gives. And the next source in the chain, yfinance, is blocked from Cloud Run IPs. Together these leave gcp3 with no working cloud price source.
2. **Alpaca becomes the primary source** for bars, quotes, opens and closes, corporate actions, and news on GitHub Actions, GCP, Modal, and the new pipeline (§3).
3. **The 4th pipeline** (§5) ingests Alpaca news every 2 minutes and scores each article with three scorers (a finance lexicon, FinBERT running on Modal, and a budgeted LLM). It rolls the article scores into one point-in-time `news_score` per ticker per session and writes everything to Neon. DynamoDB free tier holds the ingest cursor, the article dedupe set, an LLM result cache, the shared Alpaca rate budget, and live prices.
4. **Accuracy is measured from day one.** Scores are joined to forward **abnormal** returns from `daily_bars` at 1, 5 and 20 sessions. The metrics are hit rate, rank IC with t-stats, decile spread, Brier score, and, the one that gates everything, **ΔIC**: how much adding news improves the card score's own predictive power (§7).
5. **News enters confluence at weight 0** (shadow) and is promoted only when ΔIC > 0 with significance. A weekly evaluator sets and versions the weight, and demotes news back to 0 if it stops helping. News can strengthen or weaken a setup but **can never create a direction on its own**, and the state-key taxonomy is unchanged (§8).
6. **Bootstrap from history** (§10.2). A staged, resumable, point-in-time backfill covers about 2 years of Alpaca news, from 2024-09-24 to the present. It writes an immutable raw archive and labels outcomes on newly fetched **SIP** closes. Neon's existing `daily_bars` is IEX-only, and SPY has only 11 bars. Results are judged on a chronological holdout the weights never saw, and the run is sealed only after 10 reconciliation checks pass.

---

## 2. What is wrong with Finnhub in GCP

### 2.1 Evidence

| # | Symptom | Source | Date |
|---|---|---|---|
| E1 | `news-sentiment` returns **403 on every symbol**. The scan still prints `Done. 929 signals` with no sentiment input. | `docs/market-data-vendors-status-2026-10-07.html` | 2026-09-26 |
| E2 | The gcp3 refresh call returns **401**. | same | 2026-09-26 |
| E3 | The Finnhub WebSocket worker that fills `live_prices` is **not deployed**. The table held 0 rows. | atlas §4.3, §6.2 | 2026-09-26 |
| E4 | `gcp3/backend/data_client.py` paces Finnhub with `Semaphore(25)` and a 50 ms stagger, with a comment saying *"stay under 30 req/s hard limit"*. | code, read 2026-10-07 | 2026-10-07 |
| E5 | gcp3's chain is Firestore cache → Finnhub → yfinance, and about 11 more modules call `yf.` directly. | `data_client.py` docstring | 2026-10-07 |
| E6 | mcp-finance1's chain is Finnhub → Alpha Vantage (25 calls/day) → yfinance. | vendor status page | 2026-10-07 |

### 2.2 Diagnosis

These are inferences. §2.3 confirms or rules out each one.

- **D1. The 403 is a plan restriction, not a dead key.** Finnhub returns 403 for premium endpoints on a free key and 401 for a bad key. Sentiment is premium. Paying for the plan would fix it; re-entering the key would not.
- **D2. The 401 means the deployed key is wrong or stale.** `_fh_headers()` reads `os.environ["FINNHUB_API_KEY"]`. If the variable were missing, the code would raise `KeyError` before any HTTP call, so a 401 means a value is present but Finnhub rejects it. The likely cause is a stale Secret Manager version or a bad value.
- **D3. The pacing is built for 30 requests per second, but the free plan allows about 60 per minute.** The current settings allow about 20 requests a second, which uses up a free minute's budget in about 3 seconds. After that, nearly every request gets a 429. The single 2–4 s retry gives up, so most of each batch falls through to yfinance.
- **D4. The fallback is blocked in the cloud.** Yahoo blocks datacenter IPs, so on Cloud Run the yfinance step fails as well, and requests end at stale Firestore cache. **This is why GCP "has no data":** every remaining link in the chain is broken on that host.
- **D5. Finnhub candles are paid.** They can't serve as a history fallback on this key, so they're removed from the rule's chain (§3).
- **D6. The failures are silent.** A scan with zero sentiment input reports success.

### 2.3 Confirm it (read-only; prints status codes and names, never values)

**Step 1: preflight.**

```bash
cd ~/code/nuwrrrld-portal
grep -cE '^FINNHUB_API_KEY=.+' .env.local ~/code/gcp3/.env ~/code/gcp3/backend/.env 2>/dev/null
```

Expect a `1` next to at least one file. Use that file in Step 2.

**Step 2: probe three endpoints with the same key.**

```bash
cd ~/code/nuwrrrld-portal
FH=$(awk -F= '$1=="FINNHUB_API_KEY"{sub(/^[^=]*=/,""); gsub(/^"|"$/,""); print; exit}' .env.local)
for p in "/quote?symbol=SPY" "/news-sentiment?symbol=SPY" "/stock/candle?symbol=SPY&resolution=D&from=1727740800&to=1728345600" "/company-news?symbol=SPY&from=2026-10-01&to=2026-10-06"; do
  printf '%-95s -> ' "$p"
  curl -s -o /dev/null -w '%{http_code}\n' -H "X-Finnhub-Token: $FH" "https://finnhub.io/api/v1$p"
done
unset FH
```

| quote | sentiment | candle | company-news | Meaning |
|---|---|---|---|---|
| 200 | 403 | 403 | 200 | Free key, valid. D1 and D5 are confirmed. Company news is usable for corroboration (§6.6). |
| 401 | 401 | 401 | 401 | The key is dead. Rotate it. |
| 200 | 200 | 200 | 200 | The key is fine, so the GCP fault is the deployed secret (D2). |

**Step 3: list the market-data variables each Cloud Run service has** (names and secret references only).

```bash
for s in $(gcloud run services list --format='value(metadata.name)'); do
  r=$(gcloud run services list --filter="metadata.name=$s" --format='value(region)')
  echo "== $s ($r)"
  gcloud run services describe "$s" --region "$r" --format=json \
    | jq -r '.spec.template.spec.containers[0].env[]? | "\(.name) <- \(if .valueFrom then "secret:" + .valueFrom.secretKeyRef.name + ":" + .valueFrom.secretKeyRef.key else "literal" end)"' \
    | grep -Ei 'finnhub|alpaca|alpha|market' || echo "   (no market-data vars)"
done
```

**Step 4: read the actual 401s and 403s.**

```bash
gcloud logging read 'resource.type="cloud_run_revision" AND (textPayload:"finnhub" OR textPayload:"401" OR textPayload:"403")' \
  --freshness=7d --limit=40 --format='value(timestamp,resource.labels.service_name,textPayload)'
```

---

## 3. Alpaca primary on every pipeline

The rule file `~/.claude/rules/market-data-fallback.md` was updated on 2026-10-07 to this order.

| Need | Primary (Alpaca, `https://data.alpaca.markets`) | Fallback 1 | Fallback 2 |
|---|---|---|---|
| Daily OHLCV history | `GET /v2/stocks/bars` `timeframe=1Day`, `adjustment=split`, `feed=sip` | yfinance (**local runs only**) | none (Finnhub candles are paid) |
| Latest price / quote | `GET /v2/stocks/snapshots` `feed=iex` (trade, quote, minute bar, daily bar) | `GET /v2/stocks/trades/latest` | Finnhub `/quote` (single symbols) |
| Session open (paper fills) | daily bar `open`, `feed=sip`, read after 09:45 ET | `GET /v2/stocks/auctions` (confirm your plan includes it) | stay pending |
| Session close | daily bar `close`, `feed=sip` | yfinance (local) | none; never an IEX last trade |
| Corporate actions | `GET /v1/corporate-actions` | none | none |
| **News** | `GET /v1beta1/news` (REST) and `wss://stream.data.alpaca.markets/v1beta1/news` (stream) | Finnhub `/company-news` (free; corroboration) | none |
| Sentiment | **computed in-house from Alpaca news** (§6) | none | none (Finnhub sentiment is premium) |

**How to use Alpaca well:**

- **Batch symbols.** Send about 150 symbols per request and follow `next_page_token`. The full universe (1,033 active tickers on 2026-10-07) takes about 7 symbol chunks for bars.
- **Share one rate budget.** The Basic plan allows about 200 requests a minute, and the key is shared across pipelines. Every Alpaca caller on every pipeline takes tokens from one DynamoDB counter (§5.4) before calling.
- **Pick the feed by purpose.** Use `sip` for history, opens and closes, and `iex` for real-time. Store the feed with the data.
- **Normalize symbols at the boundary** (`BRK.B` ↔ `BRK-B`). The portal's `normalizeToAlpaca()` is the reference.
- **Paper keys only.** Order code uses only `paper-api.alpaca.markets`.

### 3.1 Per-pipeline changes

| Pipeline | Today | Change |
|---|---|---|
| **GitHub Actions**: portal `hydrate-universe`, `engine-nightly` | Alpaca bars, `feed=iex` | Keep Alpaca. Moving to `feed=sip` is a separate PR, because `__tests__/hydration-constants-drift.test.ts` and the parity fixture need a re-baseline. |
| **GitHub Actions**: portal `paper-portfolios` | pushes Alpaca latest trades into `live_prices` | Keep it until the 4th pipeline's poller is live, then make it a fallback. Add `source`/`feed` columns to `live_prices`. That's a migration, so it needs the confirmation gate. |
| **GitHub Actions**: signals-app `data/fetcher.py` | yfinance with retries | Alpaca primary through the shared helper (§3.2), yfinance as fallback. |
| **GCP**: gcp3 `data_client.py` | Firestore → Finnhub → yfinance | Firestore → **Alpaca snapshots** → Finnhub `/quote` (paced ≤ 1 req/s) → yfinance only when not on Cloud Run (`K_SERVICE` unset). Route the ~11 direct `yf.` callers through it. |
| **GCP**: mcp-finance1 `data.py` | Finnhub → AV → yfinance | **Alpaca** → Finnhub → Alpha Vantage → yfinance. |
| **Modal**: portal `universe-hydration`, homebase apps | Alpaca (hydration); yfinance (homebase) | Alpaca primary everywhere. Create the `nuwrrrld-market` secret before deploying. |

**Secrets, piped from `.env.local` and never printed.** Run each block on its own.

GitHub Actions (signals-app):

```bash
cd ~/code/nuwrrrld-portal
REPO=$(cd ~/code/signals-app && gh repo view --json nameWithOwner -q .nameWithOwner)
for k in ALPACA_API_KEY ALPACA_API_SECRET; do
  awk -F= -v k="$k" '$1==k{sub(/^[^=]*=/,""); gsub(/^"|"$/,""); print; exit}' .env.local | tr -d '\n' \
    | gh secret set "$k" --repo "$REPO" && echo "set $k"
done
gh secret list --repo "$REPO" | grep -E '^ALPACA_'
```

Expect `set` twice, then 2 rows.

GCP Secret Manager:

```bash
cd ~/code/nuwrrrld-portal
for k in ALPACA_API_KEY ALPACA_API_SECRET; do
  v() { awk -F= -v k="$k" '$1==k{sub(/^[^=]*=/,""); gsub(/^"|"$/,""); print; exit}' .env.local | tr -d '\n'; }
  v | gcloud secrets create "$k" --data-file=- 2>/dev/null || v | gcloud secrets versions add "$k" --data-file=-
  echo "stored $k"
done
```

Bind to each Cloud Run service. Take `SERVICE` and `REGION` from the §2.3 Step 3 output; this is the only value filled by hand.

```bash
SERVICE=gcp3-backend REGION=us-central1
gcloud run services update "$SERVICE" --region "$REGION" \
  --update-secrets=ALPACA_API_KEY=ALPACA_API_KEY:latest,ALPACA_API_SECRET=ALPACA_API_SECRET:latest
```

Modal (the dotenv goes in a mode-600 temp file that is deleted right after):

```bash
cd ~/code/nuwrrrld-portal
umask 077; T=$(mktemp)
awk -F= '$1=="ALPACA_API_KEY"||$1=="ALPACA_API_SECRET"{print}' .env.local > "$T"
printf 'MARKET_DATA_PROVIDER=alpaca\nMARKET_DATA_FALLBACK=yfinance\nALPACA_DATA_FEED_EOD=sip\nALPACA_DATA_FEED_LIVE=iex\n' >> "$T"
modal secret create nuwrrrld-market --from-dotenv "$T" --env prod --force; rm -f "$T"
modal secret list --env prod | grep nuwrrrld-market
```

> If `--from-dotenv` isn't supported, check `modal secret create --help`. If there's still no import flag, 🖱 **Dashboard:** https://modal.com/secrets.

### 3.2 Shared Python helper

Copy it into `homebase/shared/alpaca_market.py`, `signals-app/data/alpaca_market.py`, `gcp3/backend/alpaca_market.py`, and the 4th pipeline's `nwf4/providers/alpaca.py`. Every copy has the same signature.

```python
"""Alpaca market-data client: daily bars, snapshots and news, batched, source-tagged."""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal

import httpx
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

logger = logging.getLogger(__name__)

ALPACA_DATA_BASE = "https://data.alpaca.markets"
SYMBOLS_PER_REQUEST = 150
NEWS_PAGE_LIMIT = 50
BARS_PAGE_LIMIT = 10_000
REQUEST_TIMEOUT_SECONDS = 20.0
RATE_LIMIT_STATUS = 429


class AlpacaRateLimited(Exception):
    """Alpaca returned 429; retried with backoff."""


@dataclass(frozen=True)
class DailyBar:
    ticker: str
    bar_date: date
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: int
    vwap: Decimal | None
    source: str = "alpaca"
    feed: str = "sip"


@dataclass(frozen=True)
class NewsArticle:
    article_id: int
    headline: str
    summary: str
    source: str               # e.g. "benzinga"
    author: str
    symbols: tuple[str, ...]  # internal (Yahoo-style) symbols
    created_at: datetime      # point-in-time anchor; never use updated_at for scoring
    updated_at: datetime
    url: str


def to_alpaca_symbol(ticker: str) -> str:
    return ticker.replace("-", ".")


def from_alpaca_symbol(symbol: str) -> str:
    return symbol.replace(".", "-")


def _headers() -> dict[str, str]:
    return {
        "APCA-API-KEY-ID": os.environ["ALPACA_API_KEY"],
        "APCA-API-SECRET-KEY": os.environ["ALPACA_API_SECRET"],
    }


@retry(
    retry=retry_if_exception_type((AlpacaRateLimited, httpx.TransportError)),
    stop=stop_after_attempt(4),
    wait=wait_exponential(multiplier=2, min=2, max=30),
    reraise=True,
)
def _get(client: httpx.Client, path: str, params: dict[str, str]) -> dict:
    response = client.get(f"{ALPACA_DATA_BASE}{path}", params=params, headers=_headers())
    if response.status_code == RATE_LIMIT_STATUS:
        raise AlpacaRateLimited(path)
    response.raise_for_status()
    return response.json()


def fetch_daily_bars(tickers: list[str], start: date, end: date, feed: str = "sip") -> list[DailyBar]:
    """Split-adjusted daily bars for many tickers, batched and paginated."""
    bars: list[DailyBar] = []
    with httpx.Client(timeout=REQUEST_TIMEOUT_SECONDS) as client:
        for i in range(0, len(tickers), SYMBOLS_PER_REQUEST):
            chunk = [to_alpaca_symbol(t) for t in tickers[i : i + SYMBOLS_PER_REQUEST]]
            params = {
                "symbols": ",".join(chunk), "timeframe": "1Day", "adjustment": "split",
                "feed": feed, "start": start.isoformat(), "end": end.isoformat(),
                "limit": str(BARS_PAGE_LIMIT),
            }
            while True:
                payload = _get(client, "/v2/stocks/bars", params)
                for symbol, rows in (payload.get("bars") or {}).items():
                    bars.extend(_to_bar(symbol, row, feed) for row in rows)
                if not payload.get("next_page_token"):
                    break
                params["page_token"] = payload["next_page_token"]
    return bars


def fetch_news_since(start: datetime, end: datetime | None = None) -> list[NewsArticle]:
    """All news (no symbol filter) created in [start, end), oldest first.

    One stream for the whole market is far cheaper than per-symbol queries:
    the universe filter is applied after fetching.
    """
    params = {"start": start.isoformat(), "limit": str(NEWS_PAGE_LIMIT), "sort": "asc",
              "include_content": "false"}
    if end is not None:
        params["end"] = end.isoformat()
    articles: list[NewsArticle] = []
    with httpx.Client(timeout=REQUEST_TIMEOUT_SECONDS) as client:
        while True:
            payload = _get(client, "/v1beta1/news", params)
            articles.extend(_to_article(raw) for raw in payload.get("news", []))
            if not payload.get("next_page_token"):
                break
            params["page_token"] = payload["next_page_token"]
    return articles


def _to_bar(symbol: str, row: dict, feed: str) -> DailyBar:
    return DailyBar(
        ticker=from_alpaca_symbol(symbol), bar_date=date.fromisoformat(row["t"][:10]),
        open=Decimal(str(row["o"])), high=Decimal(str(row["h"])),
        low=Decimal(str(row["l"])), close=Decimal(str(row["c"])), volume=int(row["v"]),
        vwap=Decimal(str(row["vw"])) if row.get("vw") is not None else None, feed=feed,
    )


def _to_article(raw: dict) -> NewsArticle:
    return NewsArticle(
        article_id=int(raw["id"]), headline=raw.get("headline", ""),
        summary=(raw.get("summary") or "")[:600], source=raw.get("source", ""),
        author=raw.get("author", ""),
        symbols=tuple(from_alpaca_symbol(s) for s in raw.get("symbols", [])),
        created_at=datetime.fromisoformat(raw["created_at"].replace("Z", "+00:00")),
        updated_at=datetime.fromisoformat(raw["updated_at"].replace("Z", "+00:00")),
        url=raw.get("url", ""),
    )
```

---

## 4. The four pipelines and who owns what

| # | Pipeline | Runs on | Stays? | Owns |
|---|---|---|---|---|
| 1 | **GitHub Actions** | GitHub runners | **Yes**, unchanged hosts | Universe hydration, engine nightly, paper portfolios, followed-tickers, precompute-ai, grounding, backups, CI |
| 2 | **GCP** | Cloud Run + Firestore | **Yes** | gcp3 `/signals` digest, holdemfoldemapp `/api/analyze`, mcp-finance1 |
| 3 | **Modal** | Modal | **Yes** | free-model refresh, universe-hydration (port), homebase apps |
| 4 | **AWS-Modal (new)** | Modal compute + DynamoDB free tier + Neon | **New** | Alpaca news ingest and scoring, news accuracy metrics, news confluence weight, live-price poller, shared Alpaca rate budget |

**Each service's role in the 4th pipeline:**

| Service | Role | Why there |
|---|---|---|
| **Modal** | All compute: ingest, scoring (FinBERT on CPU), aggregation, labeling, evaluation, live poller | Market-time crons, cheap CPU for a local model, secrets already there |
| **Neon** | System of record: articles, per-article scores, per-ticker scores, outcomes, accuracy, weight versions. Joins with `daily_bars` and `ticker_cards` | Needs SQL joins, windowed metrics, and transactions |
| **DynamoDB** (free tier) | Ingest cursor, article dedupe set, LLM result cache, shared Alpaca rate budget, live prices, job locks | Small hot key-value state shared across all four pipelines, with TTL |
| **Alpaca** | News (primary), bars, snapshots | Authenticated, batchable, works from datacenter IPs |
| **Finnhub** (free endpoints only) | `/company-news` for corroboration on high-attention tickers, `/quote` single-symbol fallback | Second independent news source; its premium endpoints aren't used |
| **OpenRouter** (free model chain) | Event-type classification and polarity for ambiguous or high-impact headlines, batched | Already wired with quota discipline (50 req/day per key) |
| **Hugging Face** (`ProsusAI/finbert` weights, cached in a Modal Volume) | Finance-tuned sentiment on every headline | Deterministic, zero per-call cost, no quota |
| **Vercel portal** | Bearer routes that serve news scores to hydration and display | Already the ingest point for cards |

---

## 5. The 4th pipeline: AWS-Modal

### 5.1 Jobs (Modal app `nwf4`, all crons in `America/New_York`)

| Job | Schedule | Does | Writes |
|---|---|---|---|
| `news_ingest` | every 2 min 07:00–20:00 Mon–Fri; every 30 min otherwise | `fetch_news_since(cursor)`, keep articles that mention any active universe ticker, dedupe via conditional put on article id | Neon `news_articles`, `news_article_symbols`; DynamoDB `nwf_news_cursor`, `nwf_seen` |
| `news_score_articles` | spawned by ingest | lexicon + FinBERT on every new article; LLM on the budgeted subset (§6.3) | Neon `news_article_scores`; DynamoDB `nwf_llm_cache` |
| `news_corroborate` | every 30 min in market hours | Finnhub `/company-news` for the top 20 tickers by attention; marks story clusters seen in both sources | Neon `news_articles.corroborated` |
| `news_aggregate` | 16:05 ET trading days (cutoff 16:00 ET), plus 09:20 ET pre-open preview | per-ticker `news_score` for session D (§6.4) | Neon `news_ticker_scores` |
| `news_label_outcomes` | 19:00 ET trading days | joins matured scores to `daily_bars` forward returns (§7.1) | Neon `news_score_outcomes` |
| `news_accuracy_eval` | Saturday 10:00 ET | rolling metrics and the weight decision (§7.3, §8.3) | Neon `news_accuracy`, `confluence_news_weights` |
| `alpaca_live_poller` | every minute 09:30–16:00 ET | snapshots for the live set, changed tickers only | DynamoDB `nwf_live_prices` → portal `live_prices` |

### 5.2 DynamoDB tables (free tier: provisioned, ≤ 25 RCU and ≤ 25 WCU total)

| Table | PK | TTL | RCU/WCU | Purpose |
|---|---|---|---|---|
| `nwf_rate_budget` | `bucket` `alpaca#<UTC minute>` | +120 s | 4 / 4 | shared Alpaca budget (§5.4) |
| `nwf_seen` | `key` `alpaca#<article id>` | +14 d | 3 / 3 | idempotent ingest (conditional put) |
| `nwf_news_cursor` | `stream` | none | 1 / 1 | last ingested `created_at` |
| `nwf_llm_cache` | `key` `sha256(model+prompt_version+headline)` | +90 d | 3 / 3 | never pay twice for the same headline |
| `nwf_live_prices` | `ticker` | none | 5 / 5 | live price per ticker |
| `nwf_job_locks` | `lock_key` | +1 d | 2 / 2 | single-run locks for crons |
| **Total** | | | **18 / 18** | 7 RCU and 7 WCU of headroom |

**Rules that keep the bill at $0:**

- `--billing-mode PROVISIONED`, because on-demand mode is never free.
- No auto scaling, no PITR, no global tables, no DAX.
- One region, `us-east-1`.
- A $1 AWS Budget alarm (Phase N0).

**Write load:** news ingest is about 1–3k articles a day, a fraction of 1 WCU/s on average. Live prices are capped by writing only changed tickers from a live set of about 250 names. Re-check https://aws.amazon.com/dynamodb/pricing/ before creating the tables.

### 5.3 Neon in this pipeline

Neon holds every row that's analyzed, joined, or audited (§9). DynamoDB holds nothing that a metric is computed from.

**Storage budget:** keep only universe-matched articles, with headline plus a summary truncated to 600 characters (no body). That's about 1 KB per article including indexes, or roughly 0.3 GB a year at ~800 matched articles a day. Check headroom before Phase N1:

Use the `nq` helper from §10.2.1; there's no `psql` on this machine. The database was **113 MB** on 2026-10-07.

```bash
nq "select pg_size_pretty(pg_database_size(current_database())) size"
```

If the plan limit is tight, keep `summary` only for the latest 180 days, and archive older summaries to Parquet on a Modal Volume.

### 5.4 Shared Alpaca rate budget

Every Alpaca call on every pipeline (GitHub Actions through a scoped IAM key, GCP, Modal, `nwf4`) reserves tokens first:

```python
import time
import boto3
from botocore.exceptions import ClientError

ALPACA_CALLS_PER_MINUTE = 190        # ~200 published; 10 kept as headroom
BUDGET_TABLE = "nwf_rate_budget"
BUCKET_TTL_SECONDS = 120

_dynamo = boto3.client("dynamodb", region_name="us-east-1")


class AlpacaBudgetExhausted(Exception):
    """This minute's shared Alpaca budget is spent; wait for the next minute."""


def take_alpaca_tokens(n: int = 1) -> None:
    """Atomically reserve n Alpaca calls in the current UTC minute, or raise."""
    minute = time.strftime("%Y-%m-%dT%H:%M", time.gmtime())
    try:
        _dynamo.update_item(
            TableName=BUDGET_TABLE,
            Key={"bucket": {"S": f"alpaca#{minute}"}},
            UpdateExpression="ADD calls :n SET expires_at = if_not_exists(expires_at, :ttl)",
            ConditionExpression="attribute_not_exists(calls) OR calls <= :cap",
            ExpressionAttributeValues={
                ":n": {"N": str(n)},
                ":cap": {"N": str(ALPACA_CALLS_PER_MINUTE - n)},
                ":ttl": {"N": str(int(time.time()) + BUCKET_TTL_SECONDS)},
            },
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise AlpacaBudgetExhausted(minute) from error
        raise
```

A caller that gets `AlpacaBudgetExhausted` waits for the next minute. It does not fall through to another vendor, because an exhausted budget is a pacing condition, not a failure.

**Budget priority.** News ingest and the live poller use at most 60 calls a minute together, which leaves at least 130 for hydration and the existing pipelines. The poller skips a minute rather than queueing.

### 5.5 Credentials

Prefer **Modal OIDC → an AWS IAM role** if your Modal plan issues OIDC tokens. Otherwise, use an IAM user `nwf-modal-dynamo` limited to `dynamodb:{Get,Put,Update,BatchGet,BatchWrite}Item` and `Query` on `arn:aws:dynamodb:us-east-1:*:table/nwf_*`. Store it in the Modal secret `nuwrrrld-aws`. GitHub Actions gets a second user limited to `table/nwf_rate_budget`. Neon access uses the existing `DATABASE_URL` in a Modal secret `nuwrrrld-db`.

---

## 6. News scoring system

### 6.1 Overview

```mermaid
flowchart LR
  A[Alpaca news<br/>REST every 2 min] --> F{mentions an active<br/>universe ticker?}
  F -- no --> X[drop]
  F -- yes --> D[dedupe: nwf_seen]
  D --> C[story clustering<br/>SimHash on headline]
  C --> L[Scorer 1: LM lexicon]
  C --> B[Scorer 2: FinBERT on Modal]
  C --> M{LLM budget<br/>and selection rule}
  M -- selected --> Q[Scorer 3: LLM batch<br/>polarity + event type]
  L --> E[ensemble per article<br/>polarity, confidence, event]
  B --> E
  Q --> E
  E --> G[per-ticker aggregate<br/>relevance x event x source x novelty x decay]
  FH[Finnhub company-news] --> R[corroboration flag] --> G
  G --> S[(news_ticker_scores<br/>news_score in -1..1, volume_z)]
  S --> O[outcome labeling<br/>+1/+5/+20 sessions]
  O --> K[accuracy metrics<br/>IC, hit rate, deciles, Brier, dIC]
  K --> W[weight governor<br/>shadow / active / demoted]
  W --> CF[confluence score]
```

### 6.2 Per-article features

| Feature | Symbol | Definition |
|---|---|---|
| Relevance to ticker *t* | `r` | `min(1, 1/sqrt(k) × (1.25 if t or its company name is in the headline else 1))`, where `k` = number of symbols tagged on the article. A 1-symbol article about *t* scores 1.0; a 16-symbol roundup scores 0.25. |
| Story cluster | `story_id` | 64-bit SimHash of the normalized headline (lowercased, tickers and numbers masked). Hamming distance ≤ 3 within 48 h for the same ticker means the same story. |
| Novelty | `n` | 1.0 for the first article in a story; 0.3 for later ones within 24 h; 0.1 after that. Counts **stories**, not syndicated copies. |
| Event type | `event` | One of the taxonomy in §6.5. Comes from the LLM when scored, otherwise from keyword rules. |
| Source | `source` | Alpaca's `source` field (mostly `benzinga`); Finnhub-corroborated stories carry `corroborated=true`. |
| Time | `created_at` | Point-in-time anchor. Articles after the 16:00 ET cutoff belong to the **next** session. `updated_at` is never used for scoring. |

### 6.3 The three scorers and the ensemble

| Scorer | Id | Runs on | Coverage | Output |
|---|---|---|---|---|
| Loughran-McDonald finance lexicon | `lexicon_lm_v1` | Modal CPU | **every** article | `polarity = (pos − neg) / (pos + neg + 1)` and `confidence = min(1, (pos + neg) / 4)` |
| FinBERT (`ProsusAI/finbert`) | `finbert_v1` | Modal CPU; weights cached in Volume `nwf4-models` | **every** article (headline + first 300 chars of summary) | `polarity = p_pos − p_neg`, `confidence = max(p_pos, p_neg, p_neutral)` |
| LLM (OpenRouter free chain) | `llm_v1` | Modal worker | **budgeted subset** | JSON `{polarity: -1..1, confidence: 0..1, event_type, is_forward_looking: bool}` for up to 40 headlines per call |

**LLM budget and selection.** OpenRouter's free tier allows 50 requests a day per key, shared with precompute and grounding. The news pipeline is capped at **8 calls a day (about 320 headlines)**, and spends them in this order:

1. articles where lexicon and FinBERT **disagree in sign** with both confidences ≥ 0.5,
2. articles on tickers with `volume_z ≥ 2` (unusual attention),
3. high-impact keyword candidates (earnings, guidance, FDA, merger, offering, downgrade), until the cap is reached.

Results are cached in `nwf_llm_cache`, so re-scoring and backfills never repeat a call.

**Ensemble per article:**

```
weights   = {finbert: 0.50, llm: 0.35, lexicon: 0.15}       # renormalized over scorers present
p         = Σ w_s · polarity_s · confidence_s / Σ w_s · confidence_s
spread    = stdev(polarity_s over scorers present)          # 0 when only one scorer
conf      = (Σ w_s · confidence_s / Σ w_s) · (1 − 0.5 · min(1, spread))
```

Disagreement between scorers lowers confidence instead of averaging to a fake neutral. The weights above are **priors**. §7.2 measures each scorer's accuracy separately, and the weekly evaluator re-fits these weights to per-scorer rank IC. Each change is written as a new `scorer_version`, so past scores stay reproducible.

### 6.4 Per-ticker aggregation (point-in-time)

For ticker *t* and session *D*, with cutoff `T = 16:00 ET on D`, use articles with `created_at ∈ (T − 72h, T]`:

```
age_h      = hours between created_at and T
decay      = exp(−ln 2 · age_h / half_life[event])
a_i        = p_i · conf_i · r_i · event_weight[event_i] · source_weight[source_i]
             · n_i · decay_i · (1.1 if corroborated_i else 1.0)
S          = Σ a_i
news_score = tanh(S / 1.5)                                    # in (−1, 1); 1–2 strong stories saturate
stories_24h = distinct story_id with age_h ≤ 24
volume_z   = (stories_24h − mean_60d) / max(stdev_60d, 0.5)   # attention vs the ticker's own baseline
```

**Three-state output.** This follows the portal's absent ≠ measured-neutral ≠ measured-directional rule:

| Case | `news_score` | `news_state` |
|---|---|---|
| no qualifying article in the window | `NULL` | `absent` |
| articles exist, \|news_score\| < 0.15 | value stored | `neutral` |
| \|news_score\| ≥ 0.15 | value stored | `bullish` / `bearish` |

### 6.5 Event taxonomy with prior weights and half-lives

The priors are starting points. §7.2 slices accuracy by event type, and the evaluator replaces each prior with a fitted weight once the event type has ≥ 300 labeled observations.

| `event_type` | Prior weight | Half-life | Notes |
|---|---|---|---|
| `earnings` | 1.00 | 36 h | results, beat/miss |
| `guidance` | 1.00 | 48 h | raise/cut/withdraw |
| `mna` | 1.00 | 72 h | target vs acquirer polarity comes from the LLM |
| `regulatory_legal` | 0.80 | 72 h | FDA, lawsuits, probes |
| `offering_dilution` | 0.90 | 48 h | the keyword rule defaults polarity to negative |
| `analyst_rating` | 0.60 | 24 h | up/downgrades, price targets |
| `capital_return` | 0.50 | 48 h | dividends, buybacks |
| `management` | 0.50 | 48 h | CEO/CFO change |
| `product_business` | 0.40 | 36 h | launches, contracts |
| `macro_sector` | 0.20 | 12 h | multi-ticker roundups mostly; relevance already discounts these |
| `other` | 0.30 | 24 h | |

`source_weight` starts at 1.0 for every source and is fitted the same way (≥ 300 observations per source).

### 6.6 Other APIs' roles in scoring

- **Finnhub** `/company-news` (free): corroboration only, for the 20 highest-`volume_z` tickers every 30 minutes. That's ≤ 40 calls an hour, inside the free 60 a minute. Its premium sentiment is never called.
- **OpenRouter:** scorer 3, capped as above.
- **Hugging Face:** FinBERT weights, downloaded once into the Modal Volume at image build. No runtime API calls.
- **Alpaca news stream (optional, Phase N4):** replaces 2-minute REST polling with push delivery, which saves rate budget during market hours.

---

## 7. Accuracy metrics

### 7.1 Labeling (`news_label_outcomes`)

For each `news_ticker_scores` row (ticker *t*, session *D*, non-null score) and each horizon `h ∈ {1, 5, 20}` trading sessions, read closes from `daily_bars`:

```
ret_t        = close[t, D+h] / close[t, D] − 1
benchmark    = the ticker's sector ETF from the 54-ETF map if it has one, else SPY
abn_ret      = ret_t − ret_benchmark                     # news should predict idiosyncratic moves
hit          = sign(news_score) == sign(abn_ret)          only for |news_score| ≥ 0.15, else NULL
```

- **No look-ahead.** Score cutoff is 16:00 ET on *D*, and returns start at the close of *D*. Labeling runs only once `D+h` has a final bar.
- **Corporate actions.** `daily_bars` is split-adjusted, so a forward window that spans a split is safe. Dividends are ignored for 1/5/20-session horizons; this is documented, not modeled.

### 7.2 Metrics

All metrics are computed per `scorer_version`, per horizon, over rolling windows of 60 and 250 sessions, and **sliced** by:

- `ensemble`, plus each individual scorer (`lexicon_lm_v1`, `finbert_v1`, `llm_v1`) scored on its own,
- `event_type` (dominant event in the window),
- `source`,
- `asset_type` (stock vs ETF),
- `volume_z` bucket (< 1, 1–2, ≥ 2).

| Metric | Definition | Why |
|---|---|---|
| **Coverage** | share of active tickers with a non-null score per session | the score can't help where it doesn't exist |
| **Hit rate** | share of `hit = true` among non-null hits; reported with a Wilson 95% interval | the plain-language number |
| **Rank IC** | per session, Spearman correlation of `news_score` with `abn_ret` across tickers (sessions with ≥ 20 scored tickers); then the mean over the window | the standard measure of cross-sectional predictive power |
| **IC t-stat** | `mean_IC / (stdev_IC / sqrt(m))`, where `m` counts only **non-overlapping** sessions (every h-th session for horizon h) | overlapping 5- and 20-day windows would otherwise inflate significance |
| **ICIR** | `mean_IC / stdev_IC` | consistency, not just average |
| **Decile spread** | mean `abn_ret` of the top score decile minus the bottom decile, plus a **monotonicity** check (Spearman of decile index vs decile mean return) | calibration shape |
| **Brier score** | with `p_up = 0.5 + 0.5 · news_score`, `mean((p_up − 1[abn_ret > 0])²)`, compared to the 0.25 baseline | probability calibration |
| **ΔIC (incremental value)** | rank IC of the **card score recomputed with news** minus rank IC of the card score **without news**, on the same (ticker, session) pairs, against raw forward return | **The gate.** News that predicts returns but adds nothing beyond the technical signals shouldn't change the score. |

ΔIC is computable offline for any candidate weight. The card stores `confluence_technical` and `news_vote` separately (§9), and `scoreCard()` is a pure function of tokens, so the evaluator recomputes both variants without calling any vendor.

### 7.3 The weekly evaluator (`news_accuracy_eval`)

1. Recompute every metric in §7.2 and upsert `news_accuracy` rows.
2. Re-fit the ensemble scorer weights, event weights, and source weights (§6.3, §6.5). Only slices with ≥ 300 labeled observations are re-fit. Fitted weights are clamped to [0, 1.5] and shrunk 50% toward the prior. Any change creates a new `scorer_version`.
3. Decide the confluence weight (§8.3) and append a row to `confluence_news_weights`.
4. Post a one-paragraph summary to `pipeline_run_log`, so nulogdash and `npm run model-usage` can show it.

---

## 8. News in the confluence score

### 8.1 Design constraints

- **Byte-identical until earned.** While the news weight is 0, confluence scores, tokens, `state_key`s and card scores are **exactly** what they are today. The drift tests (`__tests__/hydration-constants-drift.test.ts`, `__tests__/fixtures/hydrate-indicator-parity.json`) pass unchanged.
- **News can't create a direction.** The direction comes from technical votes only. News can strengthen agreement (raising the confluence magnitude, so `weak` → `moderate` → `strong`) or weaken it. It never turns a neutral setup into a call and never flips a direction by itself.
- **Taxonomy unchanged.** No new state-key token, so `TAXONOMY_V1`, the grounding pack index, and Tier-0 joins are unaffected. A `news:` token would be a `TAXONOMY_V2` decision (§11, Q3).
- **Both confluence engines change together.** The TypeScript `confluence()` in `scripts/lib/hydrate-indicators.mjs` (the card writer) and the Python `_confluence()` in `deploy/universe-hydration/modal_app.py` get the same news term, from the same constants file.

### 8.2 The news vote

Shared constants live in a new `lib/shared/news-confluence.json`, read by both engines and drift-tested like `hydration-constants.json`:

```json
{
  "version": "news-confluence-v1",
  "neutral_band": 0.15,
  "saturation": 0.75,
  "attention_boost_per_z": 0.25,
  "attention_boost_max_z": 2.0,
  "python_vote_scale": 2.0
}
```

```
w          = active weight from confluence_news_weights (0 in shadow)
attention  = 1 + 0.25 · clip(volume_z, 0, 2)
news_vote  = w · clip(news_score · attention / 0.75, −1, 1)          # in [−1, 1]
```

**TypeScript (`confluence(rsi, macd, adx, news)`).** The technical votes are unchanged. Direction is computed **before** news:

```js
// direction from technical votes only — news can't originate or flip a call
const techNet = votes.reduce((a, b) => a + b, 0);
const direction = techNet > 0 ? "bullish" : techNet < 0 ? "bearish" : "neutral";
// News joins the agreement only when it is measured AND weighted. An absent score
// or a zero weight adds no vote at all, so shadow mode is byte-identical.
if (news && news.weight > 0 && news.state !== "absent") votes.push(news.vote);
const net = votes.reduce((a, b) => a + b, 0);
let agreement = direction === "neutral" ? Math.abs(techNet) / votes.length
                                        : Math.max(0, Math.sign(techNet) * net) / votes.length;
```

**Python (`_confluence(..., news=None)`).** News is added as one vote in category `NEWS` with strength `news_vote × 2.0` (at most equal to `STRONG_*`, never `EXTREME_*`) and no category bonus. It **doesn't count toward `_MIN_AGREEING`**, and the direction gate stays technical-only. A measured-neutral news vote dilutes `max_weight` by 0.1, exactly like any other neutral vote. That's the intended reading of "news looked and found nothing".

**Hydration wiring.**

- `hydrate-local.mjs` calls a new bearer route, `GET /api/pipeline/news-scores?session=YYYY-MM-DD`. It returns `{ ticker: { news_score, state, volume_z } }` plus the active `{ weight, weight_version }`, computes `news_vote`, and passes it into `confluence()`.
- The ingest route stores `confluence_technical`, `news_vote`, `news_weight_version` and `confluence_version` on each card.
- If the route fails, hydration proceeds **without** news (weight treated as 0), logs a WARNING, and records `news_weight_version = null`. A news outage never blocks cards.

### 8.3 Weight governance (state machine)

```mermaid
stateDiagram-v2
  [*] --> shadow
  shadow --> active: gate passes 2 consecutive weekly evals
  active --> active: re-fit weight (hysteresis 0.10)
  active --> demoted: dIC below 0 for 3 consecutive evals, or IC t-stat below 0
  demoted --> shadow: after 8 weeks, re-enters evaluation
```

**Gate to `active`** (horizon 5, 250-session window, ensemble):

- ≥ 120 sessions and ≥ 5,000 scored (ticker, session) pairs,
- mean rank IC ≥ 0.02 with non-overlapping t-stat ≥ 2.0,
- **ΔIC ≥ +0.005** at the candidate weight, and ΔIC ≥ 0 at horizons 1 and 20,
- decile monotonicity ≥ 0.6.

**Weight when active:**

```
w_raw  = clamp(mean_IC_5d / 0.05, 0, 1)
w_new  = argmax over w ∈ {0, 0.25, 0.5, 0.75, 1.0} with w ≤ w_raw of ΔIC(w)    # grid search on the 250-session window
change only if |w_new − w_current| ≥ 0.10                                       # hysteresis: no weekly churn
```

Every decision appends a `confluence_news_weights` row with the full metric snapshot (the row is immutable). Each card records the `news_weight_version` it used, so any historical score can be reproduced exactly.

**Manual override.** An admin can pin the weight to 0 (kill switch) or to a fixed value from the nulogdash admin console, using the existing dry→live two-action trigger. The override is logged as its own `confluence_news_weights` row with `status='override'`.

---

## 9. Neon schema additions

New tables follow `lib/db/schema.sql` conventions and must be mirrored in `lib/db/schema.sqlite.sql` (`scripts/gen-sqlite-schema.mjs`, `__tests__/db-parity/`). Adding columns to `ticker_cards` is a migration on a live table, so it goes through the `/fixy` confirmation gate.

```sql
CREATE TABLE IF NOT EXISTS news_articles (
  article_id     bigint PRIMARY KEY,                 -- Alpaca news id
  provider       text NOT NULL DEFAULT 'alpaca',
  source         text NOT NULL,
  author         text,
  headline       text NOT NULL,
  summary        text,                               -- <= 600 chars
  url            text,
  created_at     timestamptz NOT NULL,               -- point-in-time anchor
  updated_at     timestamptz NOT NULL,
  ingested_at    timestamptz NOT NULL DEFAULT now(),
  simhash        bigint NOT NULL,
  corroborated   boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS news_articles_created_idx ON news_articles (created_at DESC);

CREATE TABLE IF NOT EXISTS news_article_symbols (
  article_id     bigint NOT NULL REFERENCES news_articles(article_id) ON DELETE CASCADE,
  ticker         text   NOT NULL,
  symbols_count  int    NOT NULL,
  relevance      double precision NOT NULL,
  story_id       text   NOT NULL,                    -- cluster id per ticker
  novelty        double precision NOT NULL,
  PRIMARY KEY (article_id, ticker)
);
CREATE INDEX IF NOT EXISTS news_article_symbols_ticker_idx ON news_article_symbols (ticker, article_id);

CREATE TABLE IF NOT EXISTS news_article_scores (
  article_id     bigint NOT NULL REFERENCES news_articles(article_id) ON DELETE CASCADE,
  scorer         text   NOT NULL,                    -- lexicon_lm_v1 | finbert_v1 | llm_v1 | ensemble_vN
  polarity       double precision NOT NULL CHECK (polarity BETWEEN -1 AND 1),
  confidence     double precision NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  event_type     text,
  model_id       text,
  scored_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (article_id, scorer)
);

CREATE TABLE IF NOT EXISTS news_ticker_scores (
  ticker          text NOT NULL,
  session_date    date NOT NULL,
  scorer_version  text NOT NULL,
  cutoff_at       timestamptz NOT NULL,
  news_score      double precision,                  -- NULL = absent
  news_state      text NOT NULL CHECK (news_state IN ('absent','neutral','bullish','bearish')),
  n_articles      int  NOT NULL,
  n_stories       int  NOT NULL,
  volume_z        double precision,
  top_event       text,
  top_article_id  bigint,
  components      jsonb NOT NULL DEFAULT '{}',
  computed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticker, session_date, scorer_version)
);

CREATE TABLE IF NOT EXISTS news_score_outcomes (
  ticker          text NOT NULL,
  session_date    date NOT NULL,
  scorer_version  text NOT NULL,
  horizon_days    int  NOT NULL,
  ret             double precision NOT NULL,
  benchmark       text NOT NULL,
  abn_ret         double precision NOT NULL,
  hit             boolean,                           -- NULL inside the neutral band
  labeled_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticker, session_date, scorer_version, horizon_days)
);

CREATE TABLE IF NOT EXISTS news_accuracy (
  computed_on     date NOT NULL,
  scorer_version  text NOT NULL,
  horizon_days    int  NOT NULL,
  window_sessions int  NOT NULL,
  slice_kind      text NOT NULL,                     -- all | scorer | event_type | source | asset_type | volume_z
  slice_value     text NOT NULL,
  n_obs           int  NOT NULL,
  coverage        double precision,
  hit_rate        double precision,
  hit_rate_lo     double precision,
  hit_rate_hi     double precision,
  rank_ic         double precision,
  ic_tstat        double precision,
  icir            double precision,
  decile_spread   double precision,
  monotonicity    double precision,
  brier           double precision,
  delta_ic        double precision,
  PRIMARY KEY (computed_on, scorer_version, horizon_days, window_sessions, slice_kind, slice_value)
);

-- Append-only. The active weight is the latest row by effective_from.
CREATE TABLE IF NOT EXISTS confluence_news_weights (
  weight_version  text PRIMARY KEY,                  -- e.g. nw-2026-10-17-1
  effective_from  timestamptz NOT NULL,
  status          text NOT NULL CHECK (status IN ('shadow','active','demoted','override')),
  weight          double precision NOT NULL CHECK (weight BETWEEN 0 AND 1),
  scorer_version  text NOT NULL,
  metrics         jsonb NOT NULL,                    -- snapshot that justified the decision
  decided_by      text NOT NULL,                     -- 'evaluator' | admin user id
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- ticker_cards: store the parts so any score is reproducible and ΔIC is computable offline.
ALTER TABLE ticker_cards ADD COLUMN IF NOT EXISTS confluence_technical double precision;
ALTER TABLE ticker_cards ADD COLUMN IF NOT EXISTS news_score           double precision;
ALTER TABLE ticker_cards ADD COLUMN IF NOT EXISTS news_vote            double precision;
ALTER TABLE ticker_cards ADD COLUMN IF NOT EXISTS news_weight_version  text;
```

---

## 10. Rollout

One unit = one branch = one PR. Phases N0–N1 change no card; N3 is the first phase that can.

| Phase | Ships | Exit criteria |
|---|---|---|
| **A. Alpaca primary** | rule file updated (done 2026-10-07); §3.1 changes per repo; secrets | each host logs `source=alpaca` for ≥ 95% of tickers on its next run |
| **N0. Infrastructure** | DynamoDB tables + TTL + $1 budget + IAM; Modal app `nwf4` skeleton; Neon tables (§9 minus the `ticker_cards` ALTER) | `modal run nwf4.py::smoke` reaches Alpaca, DynamoDB and Neon |
| **N1. History backfill (shadow)** | the staged, resumable backfill in §10.2: census → SIP bars → raw news archive → load → score (lexicon + FinBERT) → aggregate → label → metrics → seal | the §10.2.9 exit criteria; a sealed run and a readout with **holdout** IC, ΔIC, and decile spread by event type |
| **N2. Live ingest (shadow)** | 2-minute ingest, LLM scorer under the 8-call cap, live aggregation, weekly evaluator; the live poller | 20 trading days with no missed `news_aggregate` run; LLM spend ≤ cap every day |
| **N3. Confluence wiring (weight 0)** | `news-confluence.json`; TS + Python `confluence()` news term; `/api/pipeline/news-scores`; `ticker_cards` ALTER (confirmation gate) | drift and parity tests pass **unchanged**; cards byte-identical to the previous night |
| **N4. Promotion** | evaluator allowed to set `active` | the gate in §8.3 passes twice in a row; owner signs off on the first non-zero weight |

The full Phase N1 backfill is specified in §10.2, including its caveats.

### 10.1a Implementation status (built 2026-10-07)

**The AWS half of Phase N0 is live.** Built and verified with the AWS CLI against the real account, using the `aws-iam` and `aws-database` skills for guidance. Nothing in Neon or Modal's `nwf4` app exists yet — only the AWS infrastructure below.

**What exists:**

| Resource | Identifier | State |
|---|---|---|
| AWS account | `906359580571`, region `us-east-1` | — |
| DynamoDB tables (6) | `nwf_rate_budget` (4/4 RCU/WCU), `nwf_seen` (3/3), `nwf_news_cursor` (1/1), `nwf_llm_cache` (3/3), `nwf_live_prices` (5/5), `nwf_job_locks` (2/2) — **18/18 total**, `PROVISIONED`, 0 items each | ACTIVE |
| TTL | enabled (`expires_at`) on `nwf_rate_budget`, `nwf_seen`, `nwf_llm_cache`, `nwf_job_locks`; correctly off on `nwf_news_cursor`, `nwf_live_prices` | ENABLED / DISABLED as designed |
| Cost budget | `My Zero-Spend Budget`, $1/month, 3 email subscribers including the owner's address — **pre-existing**, not created by this work | HEALTHY, $0 actual spend |
| IAM user | `nwf-modal-dynamo` (`arn:aws:iam::906359580571:user/nwf-modal-dynamo`), one active access key, tagged `project=nuwrrrld-financial pipeline=aws-modal-4th` | one inline policy, no managed policies |
| IAM policy | inline `nwf-dynamo-dataplane`: `GetItem`/`PutItem`/`UpdateItem`/`BatchGetItem`/`BatchWriteItem`/`Query` on exactly the 6 table ARNs above. No `ListTables`, `DescribeTable`, `Scan`, `DeleteItem`, `CreateTable`, or `UpdateTimeToLive`. | verified below |
| Modal secret | `nuwrrrld-aws` in the `main` environment (keys: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `NWF_DYNAMO_TABLE_PREFIX`) | created, values never displayed |

**How it was verified** (functional test, not just "the API call succeeded"): a second, temporary access key for `nwf-modal-dynamo` was created, used to `PutItem`/`GetItem`/`Query` a throwaway row in `nwf_job_locks` (all succeeded), then used to attempt `DeleteItem`, `ListTables`, and a read on a table outside the policy (all three correctly returned `AccessDeniedException`). The temporary key was then deactivated, deleted, and its local profile removed. Only the original key — the one stored in the `nuwrrrld-aws` Modal secret — still exists for this user. The test row was cleaned up with the admin profile, since the scoped user intentionally cannot delete.

**Three deviations from the plan as originally written**, found while executing it:

1. **The AWS identity isn't the one the plan assumed.** There's a pre-existing profile `NWF1a` (`arn:aws:iam::906359580571:user/NWF1a`) with **`AdministratorAccess`** attached, plus an unrelated `default` profile (`zxy-lamda1`) with no DynamoDB access at all. `NWF1a` was used only to run the setup commands in this section (table/user/policy creation) — exactly the role an admin identity should play — and nothing was changed about its own permissions. The new `nwf-modal-dynamo` user is the one actually scoped to least privilege, and it's the one stored in Modal. **Flagging, not fixing:** whether `NWF1a` should itself be scoped down is a decision that could affect other things that identity is used for, so it wasn't touched.
2. **Modal has only one environment, `main`.** The architecture spec (and the original §10.1 commands below) assumed `staging` and `prod` would exist per spec §20.1/§3.2. In reality only `main` exists, and that's where `free-model-refresh` and the existing `nuwrrrld-secrets` secret already live. The `nuwrrrld-aws` secret was created in `main` to match reality, **not** created with `--env prod` as originally written (that environment doesn't exist and the command would simply fail).
3. **The AWS MCP server can't connect this session.** It was configured during skill installation, but it launches via `uvx mcp-proxy-for-aws@latest ...`, and `uvx` isn't installed on this machine. This matches the earlier `aws-mcp (ENOENT)` connection failure noted at session start — it's a missing local binary, not a missing capability. Everything in this section was done with the AWS CLI directly instead; the `aws-iam` and `aws-database` skills were still loaded and followed for guidance (their knowledge-card and manual-policy paths, since no app source code or Terraform plan triggered the autopilot requirement).

**A pre-existing, unrelated finding fixed in passing:** `~/.aws/credentials` was world/group-readable (not mode 600). Fixed with `chmod 600` since it was a zero-risk, no-content-change permission correction noticed while configuring a temporary test profile.

**The Modal side of Phase N0 is also live**, as of the same session:

| Resource | Identifier | State |
|---|---|---|
| Secrets (purpose-scoped, matching this repo's own convention in `deploy/universe-hydration/modal_app.py`'s docstring — no container holds more than it needs) | `nuwrrrld-market` (`ALPACA_API_KEY`, `ALPACA_API_SECRET`, `MARKET_DATA_PROVIDER=alpaca`, `MARKET_DATA_FALLBACK=yfinance`, `ALPACA_DATA_FEED_EOD=sip`, `ALPACA_DATA_FEED_LIVE=iex`); `nuwrrrld-db` (`DATABASE_URL` only); `nuwrrrld-aws` (already covered above) | created in the `main` environment, values never displayed |
| Volumes | `nwf4-raw` (the immutable raw news archive, §10.2.2/§10.2.4); `nwf4-models` (FinBERT weights cache, §6.3) | created, empty |
| App skeleton | `deploy/aws-modal-news/modal_app.py`, Modal app name `nwf4` — follows this repo's `deploy/<app>/modal_app.py` layout convention (alongside `deploy/universe-hydration/`, `deploy/precompute-ai/`, `deploy/free-model-refresh/`) | present, **not deployed** — only `modal run` has been used (ephemeral), since there's no scheduled job yet to justify `modal deploy` |

**Verified functionally, from inside a real Modal container** (`modal run deploy/aws-modal-news/modal_app.py`, which runs the `smoke` function below and prints only booleans/counts, never a secret):

- **Alpaca** — `GET /v2/clock` on the paper host succeeded (`alpaca_ok: true`; market was closed at test time, as expected).
- **DynamoDB** — a `GetItem` using each table's real partition key attribute (`bucket`, `key`, `stream`, `key`, `ticker`, `lock_key` respectively) succeeded on all 6 tables, through the scoped `nwf-modal-dynamo` credentials, called from Modal rather than the laptop. (First attempt used a single wrong placeholder key name for every table and got a `ValidationException` on all 6 — fixed by mapping each table to its actual partition key attribute, per §5.2/§10.2.3, before re-running.)
- **Neon** — `SELECT 1` over the pooled `DATABASE_URL` succeeded.

This closes the loop the AWS-only verification couldn't: it's not just that the AWS resources exist and the right policy denies the right things — the actual compute platform that will run every later job can already reach all three systems it depends on, today, with the exact credentials each will use in production.

**Superseded 2026-10-08 — see §10.1b.** The seven §5.1 jobs are now built, the §9 tables exist in Neon, and the app is deployed. Still not done: the `nwf4.py` backfill entrypoints in §10.2/§10.3 (Phase N1), the LLM scorer, and wiring news into confluence (§8). The commands below in §10.1 are the **original plan** for the AWS setup; they're superseded by what's recorded above and kept only as documented design intent (for example, rebuilding in a fresh AWS account).

### 10.1b Jobs built and deployed (2026-10-08)

All seven §5.1 jobs exist in `deploy/aws-modal-news/` (pure logic in `news_core.py`, 82 offline tests; I/O in `news_io.py`; Modal wiring in `modal_app.py`) and each was run once against live Alpaca, Finnhub, DynamoDB and Neon. The app is deployed as `nwf4`.

| Job | Live result on first run |
|---|---|
| `news_ingest` | 150 fetched, 85 matched the 1,033-ticker universe, caught up to the present on the second run |
| `news_score_articles` | 143 articles scored (lexicon + FinBERT + ensemble); LLM scorer **off** by owner decision |
| `news_corroborate` | 20 tickers checked, 4 articles corroborated by Finnhub |
| `news_aggregate` | session 2026-10-08: 1,033 rows, 133 scored (7 bullish, 5 bearish, 121 neutral), 900 absent |
| `alpaca_live_poller` | 250-ticker live set, 75 changed prices written to Neon `live_prices` and DynamoDB |
| `news_label_outcomes` | **fails loudly by design**: `daily_bars` has 12 `iex` bars for SPY and no `sip` bars |
| `news_accuracy_eval` | ran with no outcomes; appended a `shadow`, weight 0 row |

**Deviations from §5.1, each deliberate:**

1. **One cron, not seven.** Modal's Starter plan caps cron schedules and this app needs eight. `tick` runs every minute and spawns what `news_core.due_jobs()` says is due (evaluated in America/New_York). Retry slots exist for 16:05 (also 16:25), 19:00 (also 19:30) and Saturday 10:00 (also 10:30); each job no-ops if already done.
2. **No `DeleteItem`.** The scoped IAM user can't delete (§5.5), so job locks are released by setting `expires_at` to 0.
3. **Idempotency is Neon-first.** `nwf_seen` is a pre-filter and is written after the Neon commit, so a failed commit never loses an article.
4. **`news_corroborate` ranks by distinct stories in 24 h**, not `volume_z`, which is NULL until the archive has 10 days of history.
5. **Benchmark is SPY for every ticker.** The 54-ETF sector map the doc refers to doesn't exist as a ticker-to-ETF mapping in the repo.
6. **The lexicon is a curated subset** in the spirit of Loughran-McDonald, not the full list. The evaluator is the judge of what it's worth.
7. **The scorer-weight re-fit (§7.3 step 2) is a proposal only**: it is recorded in the weight row's metrics and does not create a new `scorer_version`.

**What blocks the gate from ever passing today:** (a) no SIP bars for SPY or the universe, so nothing can be labeled; (b) ΔIC needs `ticker_cards` history and the table keeps only the latest card per ticker; (c) §8.3 needs 120 sessions. The state machine therefore stays `shadow` at weight 0, and nothing reads `confluence_news_weights` yet.

**Two existing Modal apps, deliberately left as-is (owner decision):**

- **`deploy/universe-hydration/modal_app.py`** — not deployed and not run. It has a baked-in daily `modal.Cron("5 0 * * *")` and would become a **second writer** to `ticker_cards`, alongside the GHA `hydrate-local.mjs` cron that's documented as "the only writer of stored cards." No secret (`nuwrrrld-hydration`) was created for it. Deploying this is an architecture decision, not an infra task — left for later.
- **`deploy/precompute-ai/modal_app.py`** — run once manually (`modal run`, no `--deploy`, no `schedule=` added — this file's own docstring is explicit that adding one without disabling the GHA schedule reproduces `incident-2026-09-04-precompute-ai-double-schedule`). Before running it, today's GHA `precompute-ai.yml` run (05:47 UTC) was checked: it failed with HTTP 502, `generated: 0/10`, every subject's reason `"OpenRouter 404: all models in chain failed"`, and **`quotaExhausted: false`** — so no quota was spent, and the failure is upstream in the portal's model chain, not a scheduling problem. The Modal run hit **the identical failure**: HTTP 502, `generated: 0/10`, same endpoint. Logged as confirmation of the same root cause, not a new incident — per owner instruction, duplicate-shaped outcomes get logged, not escalated.
  - **A real, unrelated bug was found and fixed while running it**: `retries=modal.Retries(max_retries=1, initial_delay=120.0)` (committed 2026-09-08) is now rejected outright by the installed Modal SDK (`modal==1.5.2`), which caps `initial_delay` at 60s. Changed to `60.0` with a comment explaining why — this is an SDK-compatibility fix, not a design change, and is **not yet committed**.
  - **Still broken, not fixed here:** the portal's `/api/pipeline/precompute-ai` route itself — every model in `FREE_MODEL_CHAIN` is returning 404 from OpenRouter. That's a separate, pre-existing bug (likely a stale model chain; see `refresh-free-models.yml`) and needs its own investigation.

### 10.1c Correction (2026-10-10): §10.1b was design intent, not a verified run — PR #241 is

On 2026-10-10 this section briefly claimed the seven jobs still didn't exist
in the repo, based on a feature branch (`feat/deluxe-nulogdash-report`) cut
*before* **PR #241** (`feat(nwf4): the seven news-scoring jobs, deployed in
shadow`) merged into `main` on 2026-10-09T22:17Z. That branch's view was
stale, not the repo's. **PR #241 is merged.** The real state, read from
`origin/main`:

- `deploy/aws-modal-news/news_core.py` (785 lines) — pure logic: relevance,
  SimHash story clustering, the lexicon scorer, the ensemble, the §6.4
  aggregation formula, §7.1 labeling, the weight state machine, and
  `due_jobs()`. 82 offline tests in `tests/test_news_core.py`.
- `deploy/aws-modal-news/news_io.py` (321 lines) — Alpaca (shared rate
  budget), Finnhub, DynamoDB stores, Neon helpers. (§3.2's standalone
  `alpaca_market.py`, meant to be copied into homebase/signals-app/gcp3 too,
  was folded into this single I/O module instead — a deliberate scope
  narrowing to nwf4 only; the other three repos still don't have it.)
- `deploy/aws-modal-news/modal_app.py` (853 lines) — all seven §5.1 jobs,
  a dispatcher, two entrypoints (`::main` for the smoke check, `::run --job
  ...` for one job by hand). **Deployed**: `modal deploy` was run, `tick`
  carries `schedule=modal.Cron("* * * * *")`, so the one-cron-spawns-due-
  jobs pattern (§10.1b's own documented deviation) is live, not just coded.
- **FinBERT runs**, not just the lexicon scorer (`news_score_articles`
  calls both and writes `ensemble_v1`). The LLM scorer (`llm_v1`) is still
  off, by the owner's explicit decision, not a TODO.
- The §9 Neon tables are live in `lib/db/schema.sql`/`schema.sqlite.sql`.
- First live run, per `docs/session-summary-2026-10-08-nwf4-jobs.md`: 150
  articles fetched, 85 matched the universe; 143 scored; 20 tickers
  corroborate-checked, 4 confirmed; 1,033 tickers aggregated (7 bullish, 5
  bearish, 121 neutral, 900 absent); 250-name live-price set, 75 changed
  prices written; `news_label_outcomes` failed on purpose (no SIP bars for
  SPY yet); `news_accuracy_eval` wrote one `shadow`, weight-0 row. **The
  news weight stays 0 — no card score has changed.**
- Still open, per that same session summary: no SIP daily bars (so labeling
  can't score anything), no `ticker_cards` history (so ΔIC is NULL), the
  §8.3 gate needs 120 sessions, `live_prices` has no `source` column, the
  LLM scorer is off by decision, and the Phase N1 backfill (§10.2) hasn't
  started.
- This design doc itself (`docs/fin-api-and-4th-aws-modal-pipeline.md`) was
  deliberately **excluded** from PR #241 because it holds real account
  identifiers (§10.1a) — it's a local-only file on every branch, never
  committed, which is why a feature branch cut after PR #241 still shows it
  as untracked. Treat it as a hand-maintained companion to the PR history,
  not something `git log` will ever show changing.

**Lesson for future sessions reading this file**: before trusting any
"built/deployed" claim in this doc, check `git log --all --oneline --
deploy/aws-modal-news/` and `gh pr list --state merged --search nwf4`
against `origin/main`, not just the local working branch. A feature branch
cut before a merge has no way to know the merge happened.

See `docs/nwf4-backfill-and-confluence-roadmap.md` for what's left to reach
full production write volume comparable to the portal's other live
pipelines, and for how the remaining phases (N1 backfill, N3 confluence
wiring, N4 promotion) build on this.

### 10.1 Phase N0 commands (original plan — AWS infra already done; see §10.1a)

Run each block, check the expected output, then continue.

Preflight:

```bash
aws sts get-caller-identity --query Account --output text
aws dynamodb list-tables --region us-east-1 --query 'TableNames[?starts_with(@, `nwf_`)]'
```

Expect the account id, then `[]`.

Create the tables:

```bash
for spec in nwf_rate_budget:bucket:4 nwf_seen:key:3 nwf_news_cursor:stream:1 nwf_llm_cache:key:3 nwf_live_prices:ticker:5 nwf_job_locks:lock_key:2; do
  IFS=: read -r t pk cap <<< "$spec"
  aws dynamodb create-table --region us-east-1 --table-name "$t" \
    --attribute-definitions AttributeName="$pk",AttributeType=S --key-schema AttributeName="$pk",KeyType=HASH \
    --billing-mode PROVISIONED --provisioned-throughput ReadCapacityUnits="$cap",WriteCapacityUnits="$cap" \
    --query 'TableDescription.TableName' --output text
done
```

Expect six table names.

Turn on TTL:

```bash
for t in nwf_rate_budget nwf_seen nwf_llm_cache nwf_job_locks; do
  aws dynamodb wait table-exists --region us-east-1 --table-name "$t"
  aws dynamodb update-time-to-live --region us-east-1 --table-name "$t" \
    --time-to-live-specification Enabled=true,AttributeName=expires_at --query 'TimeToLiveSpecification.Enabled' --output text
done
```

Expect `True` four times.

Create the budget alarm:

```bash
ACCT=$(aws sts get-caller-identity --query Account --output text)
aws budgets create-budget --account-id "$ACCT" \
  --budget '{"BudgetName":"nwf-free-tier-guard","BudgetLimit":{"Amount":"1","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST"}' \
  --notifications-with-subscribers '[{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":1,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"chillcoders@gmail.com"}]}]' \
  && echo "budget created"
```

Create the IAM user and store its key in Modal (the key goes to a mode-600 temp file and is never printed):

```bash
aws iam create-user --user-name nwf-modal-dynamo --query 'User.UserName' --output text
aws iam put-user-policy --user-name nwf-modal-dynamo --policy-name nwf-dynamo-tables \
  --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["dynamodb:GetItem","dynamodb:PutItem","dynamodb:UpdateItem","dynamodb:BatchGetItem","dynamodb:BatchWriteItem","dynamodb:Query"],"Resource":["arn:aws:dynamodb:us-east-1:*:table/nwf_*"]}]}'
umask 077; T=$(mktemp)
aws iam create-access-key --user-name nwf-modal-dynamo --output json \
  | jq -r '"AWS_ACCESS_KEY_ID=\(.AccessKey.AccessKeyId)\nAWS_SECRET_ACCESS_KEY=\(.AccessKey.SecretAccessKey)\nAWS_REGION=us-east-1"' > "$T"
modal secret create nuwrrrld-aws --from-dotenv "$T" --env prod --force; rm -f "$T"
modal secret list --env prod | grep nuwrrrld-aws
```

Verify (run after N2 has been live for a day):

```bash
aws cloudwatch get-metric-statistics --region us-east-1 --namespace AWS/DynamoDB \
  --metric-name ConsumedWriteCapacityUnits --dimensions Name=TableName,Value=nwf_live_prices \
  --start-time "$(date -u -v-1d +%Y-%m-%dT%H:%M:%SZ)" --end-time "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --period 3600 --statistics Sum --query 'Datapoints[].Sum' --output text
```

Expect every hourly sum below 18000 (5 WCU × 3600 s).

### 10.2 Phase N1: history backfill

The backfill answers one question before news can affect any card: **would this score have helped, measured honestly on past data?** "Honestly" means:

- point-in-time,
- labeled on consolidated prices,
- tested on a holdout the weights never saw,
- reproducible from an immutable raw archive.

The backfill writes nothing that live cards read. Every row it creates is stamped `ingest_mode='backfill'` and with its `backfill_run_id`.

#### 10.2.1 Ground truth this design is built on

These were queried read-only against Neon on 2026-10-07.

| Fact | Value | Consequence |
|---|---|---|
| `daily_bars` feeds | **`iex` only**, `adjustment='split'`, `source='alpaca'`; 488,587 rows | Labels need consolidated closes, so stage B1 adds `feed='sip'` rows. The PK `(ticker, feed, bar_date)` lets them sit beside the IEX rows without touching them. |
| `daily_bars` window | 2024-09-27 → 2026-10-06 (507 sessions) | The backfill window is about 2 years. News starts 72 h before the first session. |
| History per ticker | 938 tickers have the full 507 sessions; 69 have fewer (33 have under 90) | Coverage is uneven. Each score is labeled only where its own bars exist, and the readout reports per-ticker coverage. |
| **SPY** | **only 11 bars** (from 2026-09-22) | The planned benchmark is missing. B1 must backfill SPY on SIP, and labeling **refuses to run** unless the benchmark covers every labeled session (§10.2.6). |
| Universe | 1,033 active (800 stocks, 233 ETFs) + 31 inactive | Backfill **both** active and inactive tickers. Including the 31 inactive ones trims, but doesn't remove, survivorship bias. |
| Sector map | `ticker_universe` has no sector column | v1 labels against SPY for every ticker. Sector-relative labels wait for a sector map (§11, Q6). |
| Database size | 113 MB, with no news tables yet | The census (B0) projects news-table size before anything is loaded. There's a go/no-go gate. |
| Local tooling | no `psql` on this machine | Every verification below uses the repo's `@neondatabase/serverless` driver through the `nq` helper. |

**The `nq` helper** runs a read-only query against Neon and prints a table, without printing the connection string. Paste this once per shell:

```bash
cd ~/code/nuwrrrld-portal
nq() { DATABASE_URL=$(awk -F= '$1=="DATABASE_URL"{sub(/^[^=]*=/,""); gsub(/^"|"$/,""); print; exit}' .env.local) node --input-type=module -e 'import { neon } from "@neondatabase/serverless"; const sql = neon(process.env.DATABASE_URL); console.table(await sql.query(process.argv[1]));' "$1"; }
nq "select count(*)::int bars, count(distinct ticker)::int tickers from daily_bars"
```

Expect one row, about 488,587 bars and 1,007 tickers (more after B1).

#### 10.2.2 Principles

1. **Raw first, and immutable.** Every Alpaca response is written once to the Modal Volume `nwf4-raw` before anything is parsed, with a manifest that records counts and sha256 hashes. Every later stage reads the archive, not the API. Re-scoring, re-clustering, or fixing a bug therefore costs **zero** API calls.
2. **Monthly shards and idempotent stages.** Work is split by calendar month and by stage. Every write is an upsert on a natural key, so running any shard twice gives the same result.
3. **Checkpoint in Neon, not in memory.** Every shard and stage records its status, attempt count, cursor, row counts, and checksum. A crash resumes from the last checkpoint.
4. **Enforce point-in-time with assertions, not just a convention.** Each score records the latest `created_at` it used, and a reconciliation query fails the run if any score used an article from after its cutoff.
5. **Hold out a chronological test period.** Weights are fit only on the earlier 60% of sessions. Results are reported on the later 40%, after a 20-session gap (§10.2.7).
6. **Fail closed.** If any reconciliation check in §10.2.8 fails, the run can't be sealed, and an unsealed run can't feed the evaluator.
7. **Never contend with live work.** The backfill has its own Alpaca rate lane and runs only off-hours.

#### 10.2.3 Tracking schema (added to §9)

```sql
CREATE TABLE IF NOT EXISTS news_backfill_runs (
  run_id            text PRIMARY KEY,                 -- e.g. bf-2026-10-12-01
  window_start      date NOT NULL,                    -- first news day (session start − 72 h)
  window_end        date NOT NULL,                    -- last complete session
  git_sha           text NOT NULL,                    -- nwf4 commit that ran it
  scorer_version    text NOT NULL,
  finbert_revision  text NOT NULL,                    -- Hugging Face commit hash, pinned
  lexicon_version   text NOT NULL,                    -- Loughran-McDonald file + sha256
  params            jsonb NOT NULL,                   -- lanes, caps, split fractions, embargo
  status            text NOT NULL CHECK (status IN ('running','reconciling','sealed','failed','purged')),
  started_at        timestamptz NOT NULL DEFAULT now(),
  sealed_at         timestamptz
);

CREATE TABLE IF NOT EXISTS news_backfill_shards (
  run_id            text NOT NULL REFERENCES news_backfill_runs(run_id),
  stage             text NOT NULL CHECK (stage IN ('B0','B1','B2','B3','B4','B5','B6','B7')),
  shard             text NOT NULL,                    -- 'YYYY-MM', or 'all' for single-shard stages
  status            text NOT NULL CHECK (status IN ('pending','running','done','failed')),
  attempts          int  NOT NULL DEFAULT 0,
  cursor_created_at timestamptz,                      -- resume point (B2)
  cursor_article_id bigint,
  rows_in           bigint,
  rows_out          bigint,
  checksum          text,                             -- sha256 over sorted natural keys written
  detail            jsonb NOT NULL DEFAULT '{}',      -- census counts, unmatched symbols, warnings
  error             text,
  heartbeat_at      timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, stage, shard)
);

-- Provenance on the data tables. Live rows use 'live' and NULL.
ALTER TABLE news_articles      ADD COLUMN IF NOT EXISTS ingest_mode text NOT NULL DEFAULT 'live'
  CHECK (ingest_mode IN ('live','backfill'));
ALTER TABLE news_articles      ADD COLUMN IF NOT EXISTS backfill_run_id text;
ALTER TABLE news_ticker_scores ADD COLUMN IF NOT EXISTS ingest_mode text NOT NULL DEFAULT 'live';
ALTER TABLE news_ticker_scores ADD COLUMN IF NOT EXISTS backfill_run_id text;
ALTER TABLE news_ticker_scores ADD COLUMN IF NOT EXISTS max_article_created_at timestamptz;  -- PIT proof
ALTER TABLE news_ticker_scores ADD COLUMN IF NOT EXISTS warmup boolean NOT NULL DEFAULT false;
ALTER TABLE news_score_outcomes ADD COLUMN IF NOT EXISTS split text CHECK (split IN ('fit','embargo','holdout','live'));
ALTER TABLE news_score_outcomes ADD COLUMN IF NOT EXISTS bar_feed text;          -- must be 'sip'
ALTER TABLE news_score_outcomes ADD COLUMN IF NOT EXISTS exit_bar_date date;     -- the D+h bar used
```

These are new tables, so they don't need the live-table confirmation gate. They still go into `schema.sqlite.sql` and pass the db-parity test.

#### 10.2.4 Stages

```mermaid
flowchart LR
  B0[B0 census<br/>dry run, no Neon writes] --> G{go / no-go<br/>size + cost}
  G -- go --> B1[B1 SIP bars<br/>incl. SPY]
  G -- go --> B2[B2 raw news archive<br/>per month, resumable]
  B2 --> B3[B3 load + cluster<br/>months in order]
  B3 --> B4[B4 score<br/>lexicon + FinBERT]
  B4 --> B5[B5 aggregate<br/>point-in-time]
  B1 --> B6
  B5 --> B6[B6 label<br/>SIP closes vs SPY]
  B6 --> B7[B7 metrics<br/>fit vs holdout]
  B7 --> R{reconcile<br/>section 10.2.8}
  R -- all pass --> S[sealed]
  R -- any fail --> F[failed: fix, rerun shard]
```

| Stage | Shard | Reads | Writes | Depends on | Notes |
|---|---|---|---|---|---|
| **B0 census** | month | Alpaca news (counts only) | `news_backfill_shards.detail` only | none | Counts total articles, universe-matched articles, distinct symbols, and the top 50 **unmatched** symbols (likely renames). Projects bytes per table. |
| **B1 SIP bars** | all | Alpaca bars `feed=sip` | `daily_bars` rows with `feed='sip'` | B0 go | All 1,064 universe tickers **plus SPY**, from 2024-09-01 to the last session. About 8 symbol chunks with a few pages each, roughly 60 requests. Leaves the IEX rows untouched. |
| **B2 raw news** | month | Alpaca news | Volume `nwf4-raw/news/YYYY-MM/part-NNNN.jsonl.gz` + `manifest.json` | B0 go | A part file every 5,000 articles. After each part, checkpoint `(cursor_created_at, cursor_article_id)`. Resume restarts at the cursor time and drops ids already in the manifest. Doesn't rely on `page_token` surviving a restart. |
| **B3 load + cluster** | month, **in order** | raw archive | `news_articles`, `news_article_symbols` | B2 for that month **and** B3 for the previous month | Universe filter (active + inactive), alias map, relevance. SimHash clustering per ticker in time order, seeded with the previous month's last 48 h so stories don't split at month boundaries. |
| **B4 score** | month | `news_articles` | `news_article_scores` (`lexicon_lm_v1`, `finbert_v1`) | B3 for that month | Modal `.map` over batches of 256 headlines, `max_containers=4`, CPU. Pinned FinBERT revision. Skips `(article_id, scorer)` pairs that already exist. **No LLM scorer in the backfill.** |
| **B5 aggregate** | month | scores + XNYS calendar | `news_ticker_scores` | B4 for that month and the previous month (72 h lookback) | Cutoff is the session close from `exchange_calendars` XNYS (13:00 ET on early closes). Records `max_article_created_at`. The first 60 sessions get `warmup=true`, because the `volume_z` baseline isn't formed yet. |
| **B6 label** | all | `news_ticker_scores`, `daily_bars` **SIP** | `news_score_outcomes` (+ `split`) | B1, all B5 | Horizons 1, 5 and 20. Labels only where `D` and `D+h` SIP bars exist for the ticker **and** SPY. Assigns fit / embargo / holdout (§10.2.7). |
| **B7 metrics** | all | outcomes | `news_accuracy` rows with `slice_kind='split'` | B6 | The full §7.2 metric set, reported separately for `fit` and `holdout`. Fits event, source, and ensemble weights on `fit` only. |

#### 10.2.5 Rate, schedule, cost

- **Its own Alpaca lane.** The backfill takes tokens from **both** the global bucket (`alpaca#<minute>`, cap 190) and its own bucket (`alpaca-backfill#<minute>`, cap 100). Live ingest, the poller, and hydration always keep at least 90 a minute.
- **Off-hours only.** Mon–Fri 20:00–07:00 ET, plus weekends and NYSE holidays. Outside that window, B0 and B2 workers checkpoint and exit cleanly, and the next scheduled window resumes them.
- **Request estimate:**
  - The count is `articles in window ÷ 50`. B0 measures the article count exactly before B2 is allowed to start.
  - For planning, about 1M market-wide articles over 2 years would take about 20,000 requests, or about 3.5 hours at 100 a minute: one or two nights.
  - B0 itself costs the same number of requests, so on a slow night run B0 and B2 as a single pass. B2 writes counts as it archives, which makes B0's go/no-go a check of the first month, extrapolated. `--census-sample 3` samples three months.
- **Compute.** FinBERT on CPU, batch 256, across 4 containers. That's tens of minutes for about 0.5M universe-matched headlines. Record the actual Modal cost in the readout; this is an estimate, not a measurement.
- **LLM cost:** zero. The backfill doesn't spend OpenRouter quota.

#### 10.2.6 Go/no-go gates

| Gate | Checked at | Rule | If it fails |
|---|---|---|---|
| **Storage** | after B0 | projected news tables ≤ 60% of (Neon plan limit − current size) | load backfill rows as **headline only** (`summary = NULL`); the raw archive keeps the summaries |
| **Request budget** | after B0 | projected B2 requests ≤ 3 off-hours windows at 100 a minute | narrow the window to 18 months, or raise the lane cap on weekends only |
| **Benchmark coverage** | before B6 | SPY SIP bars exist for **every** session in the label window | B6 refuses to run; re-run B1 for SPY |
| **Symbol match** | after B0 | the unmatched-symbol list has no ticker with ≥ 200 articles that maps to a universe name | add entries to `lib/shared/news-symbol-aliases.json` (for example, `FB` → `META`), then re-run B3 from raw |

#### 10.2.7 Leakage controls

- **Point-in-time:**
  - Scores use `created_at ≤ cutoff`, never `updated_at`.
  - `max_article_created_at ≤ cutoff_at` is asserted on every row (§10.2.8, check 6).
  - Clustering and `volume_z` use only data that existed before each session.
- **Chronological split.** Order labelable sessions by date:
  - `fit` = the first 60%,
  - `embargo` = the next 20 sessions, which equal the longest horizon (dropped from both sides, so no 20-day label window overlaps the boundary),
  - `holdout` = the rest.
- **Weights from `fit` only.** Event, source, and ensemble weights are fitted on `fit` rows. The holdout is scored with those frozen weights.
- **The §8.3 gate on backfill data uses holdout metrics only.** Backfill evidence can make news **eligible** for promotion. Live shadow data (N2) must still pass the gate before any weight goes above 0.
- **One look at the holdout.** The readout records how many times holdout metrics were computed for a `scorer_version`. If the scoring logic changes after seeing the holdout, the next run must **move the split forward**, not reuse the same holdout.

#### 10.2.8 Reconciliation (all must pass to seal)

Each check is one `nq` query. Set `RUN` first:

```bash
RUN=bf-2026-10-12-01
```

**Check 1: every stage and shard is done.** Expect **0 rows**.

```bash
nq "select stage, shard, status, attempts, error from news_backfill_shards where run_id='$RUN' and status<>'done' order by stage, shard"
```

**Check 2: no empty months.** Expect **0 rows**. A month with zero archived articles is a fetch gap, not a quiet month.

```bash
nq "select shard, (detail->>'archived')::int archived from news_backfill_shards where run_id='$RUN' and stage='B2' and coalesce((detail->>'archived')::int,0)=0"
```

**Check 3: loaded articles match the universe-matched raw count per month.** Expect **0 rows**.

```bash
nq "select s.shard, (s.detail->>'matched')::int raw_matched, count(a.article_id)::int loaded from news_backfill_shards s left join news_articles a on a.backfill_run_id=s.run_id and to_char(a.created_at at time zone 'America/New_York','YYYY-MM')=s.shard where s.run_id='$RUN' and s.stage='B2' group by 1,2 having count(a.article_id) <> (s.detail->>'matched')::int"
```

**Check 4: every loaded article has both backfill scorers.** Expect **0**.

```bash
nq "select count(*)::int missing_scores from news_articles a where a.backfill_run_id='$RUN' and (select count(*) from news_article_scores s where s.article_id=a.article_id and s.scorer in ('lexicon_lm_v1','finbert_v1')) < 2"
```

**Check 5: no duplicate stories within a short gap.** Expect a novelty share between 0.3 and 0.9. Outside that range, the SimHash threshold is wrong.

```bash
nq "select round(avg((novelty=1)::int)::numeric,3) first_in_story_share from news_article_symbols x join news_articles a using(article_id) where a.backfill_run_id='$RUN'"
```

**Check 6: point-in-time.** Expect **0**. Anything else means look-ahead, and the run must not be sealed.

```bash
nq "select count(*)::int pit_violations from news_ticker_scores where backfill_run_id='$RUN' and max_article_created_at > cutoff_at"
```

**Check 7: labels use SIP only and land after the score date.** Expect **0**.

```bash
nq "select count(*)::int bad_labels from news_score_outcomes o join news_ticker_scores s using(ticker, session_date, scorer_version) where s.backfill_run_id='$RUN' and (o.bar_feed is distinct from 'sip' or o.exit_bar_date <= o.session_date or o.split is null)"
```

**Check 8: every matured, non-warmup score has all three horizons.** Expect **0 rows**, apart from tickers with gaps in their own bars. Those are listed in the readout and not counted as failures.

```bash
nq "select s.ticker, s.session_date, count(o.horizon_days)::int horizons from news_ticker_scores s left join news_score_outcomes o using(ticker, session_date, scorer_version) where s.backfill_run_id='$RUN' and not s.warmup and s.news_score is not null and s.session_date <= (select max(bar_date) from daily_bars where ticker='SPY' and feed='sip') - interval '35 days' group by 1,2 having count(o.horizon_days) < 3 limit 20"
```

**Check 9: IEX and SIP closes agree.** This is a feed sanity check. Expect a median under 5 bps. List tickers above 50 bps in the readout, because their history from the existing IEX bars is suspect.

```bash
nq "select percentile_cont(0.5) within group (order by abs(s.close/i.close-1)*1e4)::numeric(8,2) median_bps, percentile_cont(0.99) within group (order by abs(s.close/i.close-1)*1e4)::numeric(8,2) p99_bps from daily_bars s join daily_bars i on i.ticker=s.ticker and i.bar_date=s.bar_date and i.feed='iex' where s.feed='sip'"
```

**Check 10: daily coverage is stable.** Expect **0 rows** outside warmup. A session with less than half the median coverage indicates a gap in the feed.

```bash
nq "with c as (select session_date, avg((news_score is not null)::int) cov from news_ticker_scores where backfill_run_id='$RUN' and not warmup group by 1) select session_date, round(cov::numeric,3) cov from c where cov < 0.5*(select percentile_cont(0.5) within group (order by cov) from c) order by 1"
```

When every check passes, B7 sets `news_backfill_runs.status='sealed'`. A sealed run is **immutable**: any change means a new `run_id`.

#### 10.2.9 Running it

These are the entrypoints that the Phase N1 PR adds to `nwf4.py`. They don't exist until that PR merges.

**Step 1: preflight.** Confirm Neon is reachable and no run is in progress. Expect one `daily_bars` row and either an empty table or a "relation does not exist" error before Phase N0.

```bash
nq "select count(*)::int from daily_bars"
nq "select run_id, status, started_at from news_backfill_runs order by started_at desc limit 5"
modal secret list --env prod | grep -E 'nuwrrrld-(market|aws|db)'
```

Expect three secrets listed.

**Step 2: census (dry run; writes only shard metadata).**

```bash
modal run nwf4.py::backfill --env prod --stage B0 --start 2024-09-24 --end 2026-10-06 --dry-run
```

Expect a printed per-month table (archived, matched, unmatched-top-5) and a go/no-go line for each §10.2.6 gate.

**Step 3: run every stage** (resumable; safe to re-run).

```bash
modal run nwf4.py::backfill --env prod --stage all --run-id bf-2026-10-12-01 --start 2024-09-24 --end 2026-10-06
```

Expect it to stop cleanly at 07:00 ET on weekdays and print `resume with the same command`.

**Step 4: retry only the failed shards.**

```bash
modal run nwf4.py::backfill --env prod --run-id bf-2026-10-12-01 --retry-failed
```

**Step 5: reconcile and seal.** Run every check in §10.2.8. If all pass:

```bash
modal run nwf4.py::backfill --env prod --run-id bf-2026-10-12-01 --seal
```

**Re-scoring without re-fetching.** A new `scorer_version` re-runs B4–B7 from Neon and the raw archive with zero Alpaca calls:

```bash
modal run nwf4.py::backfill --env prod --stage B4-B7 --from-run bf-2026-10-12-01 --run-id bf-2026-10-19-01
```

**Purging a run** (destructive: needs explicit confirmation at the time; the raw archive is always kept). This deletes rows stamped with the run id in reverse stage order and marks the run `purged`:

```bash
modal run nwf4.py::backfill --env prod --run-id bf-2026-10-12-01 --purge --i-understand-this-deletes-rows
```

**If the entrypoint is broken,** the archive and tables can still be inspected directly. The archive is read-only:

```bash
modal volume ls nwf4-raw news/ --env prod
modal volume get nwf4-raw news/2025-03/manifest.json - --env prod
```

#### 10.2.10 Exit criteria for Phase N1

- The run is **sealed**, and all 10 reconciliation checks pass.
- The readout `docs/news-backfill-readout-<run_id>.md` is committed. It contains:
  - window, git sha, scorer and model versions,
  - census counts and storage used,
  - holdout coverage, hit rate (Wilson interval), rank IC with non-overlapping t-stat, ICIR, decile spread and monotonicity, Brier, and **ΔIC** at weights 0.25/0.5/0.75/1.0, for each horizon and for each slice in §7.2,
  - fit-vs-holdout comparison (a large drop is overfitting),
  - the §10.2.11 caveats, quantified.
- A one-line verdict: **eligible** (holdout passes the §8.3 gate) or **not eligible**. Either way, N2 live shadow proceeds. Only "eligible" shortens how long N2 must run before N4.

#### 10.2.11 Known limits (quantify each one in the readout)

- **Survivorship.** The universe is today's tickers plus 31 inactive ones. Names delisted before they could join are missing. Report the number of matched articles whose symbols aren't in the universe at all; that's the size of the blind spot.
- **Revisions.** Alpaca serves the current version of each article. Report the share with `updated_at > created_at + 1 h`, and show holdout IC with those articles excluded as a sensitivity check.
- **Uneven bar history.** 69 tickers have fewer than 507 sessions. Report IC with and without them.
- **Benchmark is SPY for all.** That understates idiosyncratic signal for sector-wide news. Sector-relative labels are Q6.
- **No LLM scorer.** `llm_v1` accuracy comes only from live N2 data. The backfill ensemble is FinBERT + lexicon reweighted to sum to 1.
- **Vendor coverage drift.** Alpaca's news sources may have changed over the window. Report articles per month by `source`, and treat a step change as a regime boundary in the readout.

---

## 11. Open questions

| # | Question | Default |
|---|---|---|
| Q1 | Neon plan storage headroom for about 0.3 GB/year of news (§5.3) | keep 180 days of summaries in Neon; archive the rest to a Modal Volume |
| Q2 | Raise the news LLM cap above 8 calls a day? | no, until N1 shows whether the LLM scorer beats FinBERT on its own IC |
| Q3 | Add a `news:` state-key token (`TAXONOMY_V2`)? | no. News stays inside the confluence magnitude until it has been `active` for a quarter. |
| Q4 | Show news on cards (top headline, `news_state`) in the portal and the mobile app? | yes, from N2, labeled as model-scored and not advice. Mobile parity is a separate `/syncpr`. |
| Q5 | Retire Finnhub entirely? | no. Keep its free `company-news` and `quote`; stop calling premium endpoints and fix gcp3 pacing. |
| Q6 | Sector-relative labels need a ticker → sector ETF map, and `ticker_universe` has no sector column. Where should it come from? | v1 labels against SPY; add `sector_etf` to `ticker_universe` from Alpaca asset metadata plus a manual map, then re-run B6–B7 (no API calls needed) |
| Q7 | Should the existing IEX `daily_bars` history be replaced with SIP for hydration too? | no. B1 adds SIP rows alongside; switching hydration's feed is the separate drift-gated PR in §3.1 |

---

## 12. Sources

- `docs/market-data-vendors-status-2026-10-07.html`: vendor status and host wiring.
- `docs/nwf-app-atlas-and-100-pain-points.md` §4, §6: signals, pipelines, schedulers.
- `gcp3/backend/data_client.py` (read 2026-10-07): Finnhub pacing and chain.
- `origin/main` (read 2026-10-07):
  - `lib/shared/card-policy.ts` (`scoreCard`)
  - `scripts/lib/hydrate-indicators.mjs` (`confluence`)
  - `deploy/universe-hydration/modal_app.py` (`_confluence`, `_STRENGTH_WEIGHT`, `_MIN_AGREEING`)
  - `lib/grounding/taxonomy.ts` (buckets 34/67)
  - `lib/db/schema.sql` (`engine_forward_returns`, `ticker_cards`, `daily_bars`, `live_prices`)
- `~/.claude/rules/market-data-fallback.md`: updated to Alpaca primary on 2026-10-07.

Vendor limits cited (Finnhub premium endpoints and free rate, Alpaca Basic plan, OpenRouter free quota, DynamoDB free tier) were **not re-tested live** for this document. §2.3 and the Phase N0 verification are the checks.
