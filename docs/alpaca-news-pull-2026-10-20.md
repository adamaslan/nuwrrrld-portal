# Ticker news pull (Alpaca)

**Written for:** the owner and any session that needs recent headlines for one
ticker. Status: a one-shot read-only scan, not yet a repo script.
**Created:** 2026-10-20.

## Purpose

Pull recent news for one ticker from Alpaca and summarize it: article count,
articles per day, upstream sources, and the newest headlines. It is the news
half of the market-data rule. Alpaca is the primary news source, and Finnhub
`/company-news` is only corroboration.

This does not score sentiment. The feed has no sentiment field, and a handful
of mixed analyst headlines won't support a score. Adding one is a separate
decision (see Open items).

## Source

- Endpoint: `GET https://data.alpaca.markets/v1beta1/news`
- Query: `symbols=<TICKER>`, `start=<now minus 14 days, UTC>`, `limit=50`,
  `sort=desc`
- Auth: headers `APCA-API-KEY-ID` and `APCA-API-SECRET-KEY`, taken from
  `ALPACA_API_KEY` and `ALPACA_API_SECRET` in this repo's `.env.local`. The
  values are read in-process and never printed.
- Keys are a paper-trading pair. Market data works with them; never point
  order code at the live endpoint.
- Cost: one request per run. Well inside the shared 190/min budget.

## How to run

Preflight: confirm the key names exist, without printing values.

```bash
cd ~/code/nuwrrrld-portal
grep -cE '^(ALPACA_API_KEY|ALPACA_API_SECRET)=.+' .env.local
```

Expect: `2`.

Run (the script is below; `python3 -I` ignores the current directory's modules):

```bash
python3 -I ~/code/nuwrrrld-portal/docs/alpaca-news-pull-2026-10-20.py CAT
```

Expect: a `source: alpaca` header line, then per-day counts, source counts, and
up to 15 headlines.

Fallback if the script is missing: the request is a single `curl`, with the
headers read from the file through `awk`, so no value is printed.

```bash
TICKER=CAT
START=$(date -u -v-14d +%Y-%m-%dT%H:%M:%SZ)
KEY=$(awk -F= '$1=="ALPACA_API_KEY"{sub(/^[^=]*=/,""); gsub(/^"|"$/,""); print; exit}' .env.local)
SECRET=$(awk -F= '$1=="ALPACA_API_SECRET"{sub(/^[^=]*=/,""); gsub(/^"|"$/,""); print; exit}' .env.local)
curl -sS -G "https://data.alpaca.markets/v1beta1/news" \
  -H "APCA-API-KEY-ID: $KEY" -H "APCA-API-SECRET-KEY: $SECRET" \
  --data-urlencode "symbols=$TICKER" --data-urlencode "start=$START" \
  --data-urlencode "limit=50" --data-urlencode "sort=desc" \
  | python3 -c 'import json,sys; [print(a["created_at"][:16], a.get("source",""), a["headline"]) for a in json.load(sys.stdin)["news"]]'
```

Expect: one line per article, newest first.

## Script

```python
"""Pull recent Alpaca news for one ticker and summarize it. Read-only."""
import json
import sys
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

ENV_FILE = Path(__file__).resolve().parent.parent / ".env.local"
NEWS_URL = "https://data.alpaca.markets/v1beta1/news"
LOOKBACK_DAYS = 14
PAGE_LIMIT = 50


def read_env(path: Path) -> dict[str, str]:
    values = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        if "=" in raw and not raw.lstrip().startswith("#"):
            key, _, value = raw.partition("=")
            values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def fetch_news(ticker: str, key: str, secret: str) -> list[dict]:
    start = datetime.now(timezone.utc) - timedelta(days=LOOKBACK_DAYS)
    query = urllib.parse.urlencode({
        "symbols": ticker,
        "start": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "limit": PAGE_LIMIT,
        "sort": "desc",
    })
    request = urllib.request.Request(
        f"{NEWS_URL}?{query}",
        headers={"APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read())["news"]


def main(ticker: str) -> None:
    env = read_env(ENV_FILE)
    articles = fetch_news(ticker, env["ALPACA_API_KEY"], env["ALPACA_API_SECRET"])
    print(f"source: alpaca  ticker: {ticker}  lookback: {LOOKBACK_DAYS}d  articles: {len(articles)}")
    by_day = Counter(a["created_at"][:10] for a in articles)
    print("per day:", dict(sorted(by_day.items(), reverse=True)))
    print("sources:", dict(Counter(a.get("source", "?") for a in articles).most_common(8)))
    for article in articles[:15]:
        print(f"{article['created_at'][:16]}  {article.get('source','?'):<16} {article['headline']}")


if __name__ == "__main__":
    main(sys.argv[1].upper())
```

## Verification

Run the script on CAT and confirm:

- The header reports `source: alpaca` and a non-zero article count.
- Per-day counts add up to the article count.
- Headlines are newest first.

## Result: CAT, 2026-10-20

- 20 articles in the 14-day window.
- Per day, newest first: 10/20: 2, 10/19: 3, 10/15: 1, 10/14: 3, 10/13: 2,
  10/12: 1, 10/08: 3, 10/07: 5.
- Sources: Benzinga 17, fiscal.ai 3.
- Stock-specific items were mostly analyst actions. Two price-target changes
  were cuts that kept bullish ratings (Oppenheimer Outperform, Citi Buy). One
  Buy was reaffirmed (Feniger), one Hold (Barclays). A $10M North Carolina
  investment was reported. Several headlines were general market roundups.

## Caveats

- **Headline counts, not sentiment.** The feed has no sentiment field, and a
  count of 20 mixed items isn't a signal.
- **Roundups inflate counts.** Market-wide and sector articles name many
  tickers, so a ticker count overstates news about that ticker. Check the
  headline before counting it.
- **14-day window and 50-item page.** A busy ticker can exceed 50 articles in
  two weeks. The script reads only one page; a higher-volume name needs
  pagination via `next_page_token`.
- **Upstream sources differ.** Benzinga and fiscal.ai are the feed's own
  upstreams. Record the `source` field on every row.
- **Script lives outside the repo.** Until it is promoted to `scripts/`, this
  doc is the only durable copy.

## Open items

- Decide whether to add an in-house sentiment score over the headlines, and
  how to weight analyst actions against roundups.
- Promote the script to a repo `scripts/` file with pagination and a
  `--json` output mode.
- `homebase/refresh-signals.py` (`get_news_sentiment`) still uses Finnhub
  `company_news` alone and only counts items dated today. Move it to this
  Alpaca source, with Finnhub as corroboration only, per the market-data rule.
