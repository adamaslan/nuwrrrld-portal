"""Rebuild past signals from price history: the one-year backfill.

Pure: it takes split-adjusted closes and never calls the network or database.
A session sees only closes up to that day, so later prices never change it.
Returns use calendar-day windows, matching gcp3's etf_store.compute_returns.
"""
from __future__ import annotations

import datetime as dt
from collections.abc import Iterable, Mapping

import pandas as pd

from nuwrrrld.core.signals_page.gcp3_score import ENGINE_VERSION, _score_etf

PERIOD_DAYS = {"1d": 1, "1w": 7, "1m": 30, "3m": 90, "6m": 180, "1y": 365}
SOURCE = "replay"
_DIRECTION = {"BUY": "bullish", "SELL": "bearish", "HOLD": "neutral"}


def returns_as_of(closes: pd.Series, day) -> dict | None:
    """Returns and the 52-week range as of `day`.

    `closes` is indexed by date and sorted. None when there is no close on `day`
    itself: a ticker lagging the rest would mix return intervals.
    """
    history = closes.loc[: pd.Timestamp(day)].dropna()
    if len(history) < 2 or history.index[-1] != pd.Timestamp(day):
        return None
    latest = float(history.iloc[-1])
    returns: dict[str, float | None] = {}
    for period, days in PERIOD_DAYS.items():
        base = history.loc[: pd.Timestamp(day) - pd.Timedelta(days=days)]
        returns[period] = (None if base.empty or not base.iloc[-1]
                           else round((latest / float(base.iloc[-1]) - 1) * 100, 2))
    year = history.loc[pd.Timestamp(day) - pd.Timedelta(days=365):]
    return {"returns": returns, "52w_high": round(float(year.max()), 2),
            "52w_low": round(float(year.min()), 2)}


def score_universe(rows: list[dict]) -> dict[str, dict]:
    """Rank by 1-day return, then apply the gcp3 rules to every row."""
    order = sorted(rows, key=lambda r: r["returns"].get("1d") or 0.0, reverse=True)
    rank = {row["etf"]: i + 1 for i, row in enumerate(order)}
    return {row["etf"]: _score_etf(row, rank[row["etf"]], len(rows)) for row in rows}


def replay_session(closes: Mapping[str, pd.Series], day) -> dict[str, dict]:
    """One session's snapshot, in the shape `digest.changes` and `digest.streak` read."""
    rows = []
    for ticker, series in closes.items():
        stats = returns_as_of(series, day)
        if stats is not None:
            rows.append({"etf": ticker, **stats})
    return {
        ticker: {
            "direction": _DIRECTION[s["ai_action"]],
            "confidence": s["ai_confidence"].lower(),
            "score": s["confluence_score"],
            "r1d": s["change_pct"],
            "source": SOURCE,
            "engine": ENGINE_VERSION,
        }
        for ticker, s in score_universe(rows).items()
    }


def replay_range(closes: Mapping[str, pd.Series], sessions: Iterable[dt.date]) -> dict[dt.date, dict]:
    """Snapshots for many sessions. `sessions` comes from the trading calendar."""
    return {day: replay_session(closes, day) for day in sessions}
