"""Outcome features (P22, P23, P25). Pure: they take bars and history, never call the database.

Matured results depend only on bars at or before the exit session, so later bars
never change them.
"""
from __future__ import annotations

import math
from collections import defaultdict

import pandas as pd

from nuwrrrld.core.signals_page import constants as K


def forward_returns(bars: pd.DataFrame, signal_day) -> dict[str, float | None]:
    """P22: entry at the next session's open; exit at the close 1, 5 and 20 sessions after the signal.

    `bars` is indexed by date and sorted. A horizon with no bar yet is None (not matured).
    """
    idx = bars.index
    pos = idx.searchsorted(pd.Timestamp(signal_day), side="right") - 1
    if pos < 0 or idx[pos] != pd.Timestamp(signal_day):
        return {f"r{h}": None for h in K.OUTCOME_HORIZONS}
    entry_pos = pos + 1
    if entry_pos >= len(bars):
        return {f"r{h}": None for h in K.OUTCOME_HORIZONS}
    entry = float(bars["open"].iloc[entry_pos])
    out: dict[str, float | None] = {}
    for h in K.OUTCOME_HORIZONS:
        exit_pos = pos + h
        if exit_pos >= len(bars) or entry <= 0:
            out[f"r{h}"] = None
        else:
            out[f"r{h}"] = round(float(bars["close"].iloc[exit_pos]) / entry - 1, 6)
    return out


def wilson(successes: int, n: int, z: float = 1.96) -> tuple[float, float]:
    """Wilson score interval for a proportion."""
    if n == 0:
        return (0.0, 0.0)
    p = successes / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return (max(0.0, centre - half), min(1.0, centre + half))


def _hit(direction: str, ret: float | None) -> bool | None:
    if ret is None or direction not in ("bullish", "bearish"):
        return None
    return ret > 0 if direction == "bullish" else ret < 0


def hit_rate(rows: list[dict], horizon: int = K.TRACK_HORIZON) -> dict:
    """P23: hit rate by direction and confidence at one horizon, with a Wilson 95% interval.

    `rows` are dicts with direction, confidence, date and r<horizon>. A group with fewer than
    MIN_SIGNALS signals or fewer than MIN_DISTINCT_DATES dates is hidden, because signals on the
    same day move together and do not count as independent.
    """
    key = f"r{horizon}"
    groups: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for r in rows:
        if _hit(r["direction"], r.get(key)) is None:
            continue
        groups[(r["direction"], r["confidence"])].append(r)
    out = []
    for (direction, conf), members in sorted(groups.items()):
        n = len(members)
        dates = len({m["date"] for m in members})
        hits = sum(1 for m in members if _hit(direction, m[key]))
        entry = {"direction": direction, "confidence": conf, "horizon": horizon, "n": n, "dates": dates}
        if n < K.MIN_SIGNALS or dates < K.MIN_DISTINCT_DATES:
            entry["hidden"] = True
        else:
            low, high = wilson(hits, n)
            entry.update({"hidden": False, "rate": round(hits / n, 4), "low": round(low, 4), "high": round(high, 4)})
        out.append(entry)
    return {"groups": out}


def calibration(rows: list[dict], horizon: int = K.TRACK_HORIZON) -> dict:
    """P25: hit rate by confidence bucket for one direction-free view. Reported, never tuned.

    `flag` is True when the high bucket does not beat the low bucket, which means the
    confidence label carries no information in this sample. Read by a person, quarterly.
    """
    key = f"r{horizon}"
    buckets: dict[str, list[bool]] = {c: [] for c in K.CONFIDENCE_RANK}
    for r in rows:
        hit = _hit(r["direction"], r.get(key))
        if hit is None or r["confidence"] not in buckets:
            continue
        buckets[r["confidence"]].append(hit)
    table = {}
    for conf, hits in buckets.items():
        n = len(hits)
        k = sum(hits)
        table[conf] = {"n": n, "rate": round(k / n, 4) if n else None}
    low, high = table["low"]["rate"], table["high"]["rate"]
    flag = low is not None and high is not None and high <= low
    return {"horizon": horizon, "buckets": table, "flag": flag}
