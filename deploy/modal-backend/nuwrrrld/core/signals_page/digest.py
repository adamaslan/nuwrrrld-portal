"""Digest-level facts (P13-P19, P24). Input is plain dicts from the digest, never the database.

A digest row looks like: {"ticker", "direction", "confidence", "score", "generatedAt", "isStale"}.
Snapshots are {ticker: row} dicts keyed by session.
"""
from __future__ import annotations

import datetime as dt
import math
from collections import Counter

from nuwrrrld.core.signals_page import constants as K

Row = dict
Snapshot = dict  # ticker -> Row


def _parse_time(value) -> dt.datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return dt.datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None


def validate_rows(rows: list[Row]) -> tuple[list[Row], list[dict]]:
    """P13: keep valid rows, and report each rejected row with the rule it broke."""
    good: list[Row] = []
    rejects: list[dict] = []
    seen: set[str] = set()
    for row in rows:
        ticker = row.get("ticker")
        if not isinstance(ticker, str) or not ticker.strip():
            rejects.append({"ticker": ticker, "reason": "empty_ticker"})
            continue
        if ticker in seen:
            rejects.append({"ticker": ticker, "reason": "duplicate"})
            continue
        if row.get("direction") not in K.DIRECTIONS:
            rejects.append({"ticker": ticker, "reason": "bad_direction"})
            continue
        score = row.get("score")
        if score is not None and (not isinstance(score, (int, float)) or isinstance(score, bool)
                                  or not math.isfinite(score) or not -1 <= score <= 1):
            rejects.append({"ticker": ticker, "reason": "bad_score"})
            continue
        if _parse_time(row.get("generatedAt")) is None:
            rejects.append({"ticker": ticker, "reason": "bad_time"})
            continue
        seen.add(ticker)
        good.append(row)
    return good, rejects


def age_sessions(signal_day: dt.date, last_session: dt.date, sessions: list[dt.date]) -> int:
    """P14: trading sessions after the signal's day, up to and including the last completed session.

    `sessions` is the trading calendar (a sorted list of session dates). Friday to Monday is 1.
    """
    return sum(1 for s in sessions if signal_day < s <= last_session)


def changes(prev: Snapshot | None, cur: Snapshot) -> dict | None:
    """P15: what changed since the previous snapshot. Direction and confidence only."""
    if prev is None:
        return None
    out = {"new": [], "flipped": [], "upgraded": [], "downgraded": [], "dropped": []}
    for ticker, row in cur.items():
        if ticker not in prev:
            out["new"].append(ticker)
            continue
        before, after = prev[ticker], row
        if {before["direction"], after["direction"]} == {"bullish", "bearish"}:
            out["flipped"].append(ticker)
            continue
        if before["direction"] == after["direction"]:
            diff = K.CONFIDENCE_RANK.get(after.get("confidence"), 0) - K.CONFIDENCE_RANK.get(before.get("confidence"), 0)
            if diff > 0:
                out["upgraded"].append(ticker)
            elif diff < 0:
                out["downgraded"].append(ticker)
    out["dropped"] = sorted(t for t in prev if t not in cur)
    for key in ("new", "flipped", "upgraded", "downgraded"):
        out[key] = sorted(out[key])
    return out


def breadth(rows: list[Row]) -> dict:
    """P16: direction counts for fresh rows, and how many stale rows were left out."""
    fresh = [r for r in rows if not r.get("isStale")]
    counts = Counter(r["direction"] for r in fresh)
    excluded = len(rows) - len(fresh)
    return {
        "bullish": counts.get("bullish", 0),
        "bearish": counts.get("bearish", 0),
        "neutral": counts.get("neutral", 0),
        "excluded_stale": excluded,
        "total": len(rows),
    }


def sort_key(row: Row, dollar_vol: float = 0.0) -> tuple:
    """P17: confidence, then absolute score, then dollar volume, then ticker. Same input, same order."""
    return (
        -K.CONFIDENCE_RANK.get(row.get("confidence"), -1),
        -abs(row.get("score") or 0.0),
        -float(dollar_vol or 0.0),
        row["ticker"],
    )


def coverage(expected: set[str] | None, rows: list[Row], tickers_with_bars: set[str]) -> dict:
    """P18: present, missing, stale and no-bars against the previous run's tickers."""
    present = {r["ticker"] for r in rows}
    stale = sorted(r["ticker"] for r in rows if r.get("isStale"))
    no_bars = sorted(t for t in present if t not in tickers_with_bars)
    if not expected:
        return {"expected": 0, "present": len(present), "missing": [], "stale": stale,
                "no_bars": no_bars, "ok": True}
    missing = sorted(expected - present)
    share = len(present & expected) / len(expected)
    return {"expected": len(expected), "present": len(present & expected), "missing": missing,
            "stale": stale, "no_bars": no_bars, "ok": share >= K.COVERAGE_MIN_PRESENT}


def streak(ticker: str, direction: str, sessions_newest_first: list[dt.date],
           snapshots: dict[dt.date, Snapshot]) -> dict:
    """P19: how many consecutive sessions the direction has held, newest back.

    Stops at the first session with no snapshot (a gap) or the first different direction.
    `truncated` is True when the history ends before the streak does, so the UI shows "6+".
    """
    count = 0
    for day in sessions_newest_first:
        snap = snapshots.get(day)
        if snap is None:
            return {"direction": direction, "sessions": count, "truncated": False}
        row = snap.get(ticker)
        if row is None or row.get("direction") != direction:
            return {"direction": direction, "sessions": count, "truncated": False}
        count += 1
    return {"direction": direction, "sessions": count, "truncated": True}


def second_opinion(ours: str, theirs: str | None) -> str:
    """P24: compare our direction with the rule engine's. Neutral on either side is no view."""
    if theirs is None or ours not in ("bullish", "bearish") or theirs not in ("bullish", "bearish"):
        return "no_view"
    return "agree" if ours == theirs else "disagree"
