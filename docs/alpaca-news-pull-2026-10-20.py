"""Pull recent Alpaca news for one ticker and summarize it. Read-only.

See docs/alpaca-news-pull-2026-10-20.md for the source, caveats, and results.
"""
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
