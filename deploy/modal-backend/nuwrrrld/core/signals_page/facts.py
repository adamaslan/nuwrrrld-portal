"""Assemble the nightly facts payload for /dashboard/signals. Pure: bars and digest rows in, dicts out.

The database and digest fetch live in store.py. This module only combines the features, so it
can be tested with synthetic bars.
"""
from __future__ import annotations

import datetime as dt

import pandas as pd

from nuwrrrld.core import indicators as ind
from nuwrrrld.core import signals as rules
from nuwrrrld.core.signals_page import bars as B
from nuwrrrld.core.signals_page import digest as D
from nuwrrrld.core.signals_page import groups as G
from nuwrrrld.core.signals_page import constants as K
from nuwrrrld.core.signals_page.registry import facts_for

# Readings the rule engine needs, from the indicator frame at the session date.
_READING_COLUMNS = ("close", "rsi_14", "macd_hist", "sma_50", "sma_200", "adx_14", "plus_di", "minus_di",
                    "bb_pct_b", "rs_bench_63")


def _cut(df: pd.DataFrame, session: dt.date) -> pd.DataFrame:
    return df.loc[: pd.Timestamp(session)]


def _readings(frame: pd.DataFrame, session: dt.date) -> tuple[dict, dict]:
    latest, prev = ind.latest_readings(frame, pd.Timestamp(session))
    keep = lambda d: {k: d.get(k) for k in _READING_COLUMNS}
    return keep(latest), keep(prev)


def build_snapshot(digest_rows: list[dict], session: dt.date) -> dict:
    """The per-ticker snapshot stored each night (signal_snapshot). Keys are tickers."""
    snap = {}
    for r in digest_rows:
        snap[r["ticker"]] = {
            "direction": r["direction"],
            "confidence": r.get("confidence"),
            "score": r.get("score"),
            "generatedAt": r.get("generatedAt"),
            "stale": bool(r.get("isStale")),
        }
    return snap


def build_facts_payload(
    session: dt.date,
    digest_rows: list[dict],
    bars_by_ticker: dict[str, pd.DataFrame],
    spy_bars: pd.DataFrame | None,
    prev_snapshot: dict | None,
    prev_expected: set[str] | None,
    version: str,
    sessions: list[dt.date],
) -> dict:
    """Build the signal_facts payload. Each ticker gets its own feature errors; one failure never blanks another.

    Rows are validated first (P13). Bars are cut at the session, so no feature can see later data.
    """
    good, rejects = D.validate_rows(digest_rows)
    spy_cut = _cut(spy_bars, session) if spy_bars is not None and not spy_bars.empty else None
    spy_frame = ind.compute_indicator_frame(spy_cut) if spy_cut is not None else None

    tickers_with_bars = {t for t, df in bars_by_ticker.items() if not df.empty}
    closes: dict[str, pd.Series] = {}
    per_ticker: dict[str, dict] = {}
    errors: dict[str, list[str]] = {}

    for row in good:
        t = row["ticker"]
        if t not in tickers_with_bars:
            continue
        bars = _cut(bars_by_ticker[t], session)
        if bars.empty:
            continue
        try:
            frame = ind.compute_indicator_frame(bars, spy_cut)
            ctx = B.Ctx(bars=bars, frame=frame, spy=spy_cut, spy_frame=spy_frame)
            facts, errs = facts_for(ctx)
            latest, prev = _readings(frame, session)
            verdict = rules.evaluate(t, latest, prev)
            facts["invalidation"] = B.invalidation(ctx, row["direction"])
            facts["second_opinion"] = D.second_opinion(row["direction"], verdict.direction)
            facts["direction"] = row["direction"]
            facts["age_sessions"] = D.age_sessions(_signal_day(row), session, sessions)
            per_ticker[t] = facts
            if errs:
                errors[t] = errs
        except Exception as exc:  # a broken ticker is reported, the rest still ship
            errors[t] = [f"ticker: {type(exc).__name__}"]
            continue
        closes[t] = bars["close"]

    closes_df = pd.DataFrame(closes).sort_index()
    snapshot = build_snapshot(good, session)
    payload = {
        "asOf": session.isoformat(),
        "version": version,
        "regime": B.regime(B.Ctx(bars=spy_cut, frame=spy_frame, spy=spy_cut, spy_frame=spy_frame))
        if spy_cut is not None and spy_frame is not None else None,
        "breadth": D.breadth(good),
        "changes": D.changes(prev_snapshot, snapshot),
        "groups": G.exposure_groups(closes_df.tail(K.GROUP_WINDOW + 1)) if not closes_df.empty else [],
        "coverage": D.coverage(prev_expected, good, tickers_with_bars),
        "order": [r["ticker"] for r in sorted(good, key=lambda r: D.sort_key(r, _dollar_vol(per_ticker.get(r["ticker"]))))],
        "tickers": per_ticker,
        "rejects": rejects,
        "errors": errors,
    }
    return {"payload": payload, "snapshot": snapshot}


def _dollar_vol(facts: dict | None) -> float:
    """Median dollar volume for ordering. Missing liquidity (short history) sorts as zero."""
    liq = (facts or {}).get("liquidity")
    return float(liq["dollar_vol"]) if isinstance(liq, dict) else 0.0


def _signal_day(row: dict) -> dt.date:
    """The UTC day the signal was generated. A missing or bad time is caught earlier by P13."""
    return dt.datetime.fromisoformat(row["generatedAt"].replace("Z", "+00:00")).astimezone(dt.timezone.utc).date()
