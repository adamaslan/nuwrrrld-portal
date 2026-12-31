"""Per-ticker facts from daily bars (P01-P12, P20).

Every function takes a Ctx whose bars are already cut at the session date, so
nothing here can read past it. Each returns None when there is not enough
history or the value is undefined; it never raises for missing data.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
import pandas as pd

from nuwrrrld.core.signals_page import constants as K


@dataclass(frozen=True)
class Ctx:
    bars: pd.DataFrame            # open, high, low, close, volume; index = date; cut at session
    frame: pd.DataFrame           # compute_indicator_frame(bars, spy_bars)
    spy: pd.DataFrame | None = None         # SPY bars cut at session
    spy_frame: pd.DataFrame | None = None   # compute_indicator_frame(spy)


def _last(series: pd.Series) -> float | None:
    if series is None or series.empty:
        return None
    v = series.iloc[-1]
    if v is None or (isinstance(v, float) and math.isnan(v)) or pd.isna(v):
        return None
    return float(v)


def _round(v: float | None, places: int = 4) -> float | None:
    return None if v is None or not math.isfinite(v) else round(v, places)


def atr_pct(ctx: Ctx) -> float | None:
    """P01: ATR as a percent of close. A typical daily range, not a direction."""
    atr = _last(ctx.frame["atr_14"])
    close = _last(ctx.bars["close"])
    if atr is None or not close:
        return None
    return _round(atr / close * 100)


def sma_dist(ctx: Ctx) -> dict[str, float | None]:
    """P02: percent distance of close from SMA 20, 50 and 200."""
    close = _last(ctx.bars["close"])
    out: dict[str, float | None] = {}
    for n in (20, 50, 200):
        sma = _last(ctx.frame[f"sma_{n}"])
        out[str(n)] = None if (close is None or not sma) else _round((close / sma - 1) * 100)
    return out


def range_pos(ctx: Ctx) -> float | None:
    """P03: where the close sits in the 252-session high-low range, 0 to 100."""
    if len(ctx.bars) < K.RANGE_WINDOW:
        return None
    hi = float(ctx.bars["high"].iloc[-K.RANGE_WINDOW:].max())
    lo = float(ctx.bars["low"].iloc[-K.RANGE_WINDOW:].min())
    close = float(ctx.bars["close"].iloc[-1])
    if hi <= lo:
        return None
    return _round(min(100.0, max(0.0, (close - lo) / (hi - lo) * 100)), 2)


def liquidity(ctx: Ctx) -> dict | None:
    """P04: median close x volume over 20 sessions, with a three-level label."""
    if len(ctx.bars) < K.LIQUIDITY_WINDOW:
        return None
    dv = (ctx.bars["close"] * ctx.bars["volume"]).iloc[-K.LIQUIDITY_WINDOW:].median()
    if pd.isna(dv):
        return None
    dv = float(dv)
    if dv < K.THIN_DOLLAR_VOL:
        level = "thin"
    elif dv < K.LIQUID_DOLLAR_VOL:
        level = "moderate"
    else:
        level = "liquid"
    return {"dollar_vol": round(dv), "level": level}


def vol_ratio(ctx: Ctx) -> float | None:
    """P05: today's volume over the mean of the 20 sessions before it."""
    vols = ctx.bars["volume"]
    if len(vols) < K.VOLUME_WINDOW + 1:
        return None
    prior_mean = float(vols.iloc[-K.VOLUME_WINDOW - 1:-1].mean())
    if prior_mean <= 0 or pd.isna(prior_mean):
        return None
    return _round(float(vols.iloc[-1]) / prior_mean, 2)


def vol_level(ctx: Ctx) -> dict | None:
    """P06: realized volatility and its percentile over the past year."""
    if len(ctx.bars) < K.VOL_MIN_BARS:
        return None
    pct = _last(ctx.frame["rvol_pct_252"])
    rvol = _last(ctx.frame["rvol_20"])
    if pct is None or rvol is None:
        return None
    level = "low" if pct < K.RVOL_LOW_PCT else "high" if pct > K.RVOL_HIGH_PCT else "normal"
    return {"rvol_20": _round(rvol), "pct": _round(pct, 3), "level": level}


def squeeze(ctx: Ctx) -> bool | None:
    """P07: Bollinger bandwidth at or below the 10th percentile of the last 126 sessions."""
    bw = ctx.frame["bb_bandwidth"].dropna().iloc[-K.SQUEEZE_WINDOW:]
    if len(bw) < K.SQUEEZE_WINDOW:
        return None
    latest = float(bw.iloc[-1])
    pct = float((bw <= latest).mean())
    return pct <= K.SQUEEZE_MAX_PCT


def trend(ctx: Ctx) -> dict | None:
    """P08: ADX strength, with direction taken from the directional indicators."""
    adx = _last(ctx.frame["adx_14"])
    plus, minus = _last(ctx.frame["plus_di"]), _last(ctx.frame["minus_di"])
    if adx is None or plus is None or minus is None:
        return None
    level = "trending" if adx >= K.ADX_TRENDING else "none" if adx < K.ADX_NONE else "weak"
    direction = "up" if plus > minus else "down" if minus > plus else "flat"
    return {"adx": _round(adx, 2), "level": level, "dir": direction}


def rs_spy_63(ctx: Ctx) -> float | None:
    """P09: 63-session return minus SPY's, in percentage points."""
    rs = _last(ctx.frame.get("rs_bench_63", pd.Series(dtype=float)))
    return None if rs is None else _round(rs * 100, 2)


def invalidation(ctx: Ctx, direction: str) -> float | None:
    """P10: the level that would weaken the reading. Only for bullish and bearish."""
    close = _last(ctx.bars["close"])
    atr = _last(ctx.frame["atr_14"])
    if close is None or atr is None or direction not in ("bullish", "bearish"):
        return None
    level = close - K.INVALIDATION_ATR_MULT * atr if direction == "bullish" else close + K.INVALIDATION_ATR_MULT * atr
    if level <= 0 or not math.isfinite(level):
        return None
    # Property: a bullish level sits below price and a bearish one above it.
    if (direction == "bullish" and level >= close) or (direction == "bearish" and level <= close):
        return None
    return _round(level, 2)


def tf_agree(ctx: Ctx) -> str | None:
    """P11: weekly close against its 10-week average, compared with daily close against SMA 50.

    The unfinished current week is dropped, so a Wednesday bar never counts as a week.
    """
    closes = ctx.bars["close"]
    if closes.empty:
        return None
    weekly = closes.resample("W-FRI").last().dropna()
    if not weekly.empty and closes.index[-1] < weekly.index[-1]:
        weekly = weekly.iloc[:-1]
    if len(weekly) < 10:
        return None
    weekly_sma = float(weekly.iloc[-10:].mean())
    weekly_up = float(weekly.iloc[-1]) > weekly_sma
    daily_sma = _last(ctx.frame["sma_50"])
    if daily_sma is None:
        return None
    daily_up = float(closes.iloc[-1]) > daily_sma
    return "agree" if weekly_up == daily_up else "conflict"


def regime(ctx: Ctx) -> dict | None:
    """P12: market regime from SPY close against SMA 200, and SPY volatility percentile."""
    if ctx.spy_frame is None or ctx.spy is None or ctx.spy.empty:
        return None
    close, sma200 = _last(ctx.spy["close"]), _last(ctx.spy_frame["sma_200"])
    pct = _last(ctx.spy_frame["rvol_pct_252"])
    if close is None or sma200 is None or pct is None:
        return None
    trend_label = "up" if close >= sma200 else "down"
    vol_label = "volatile" if pct > K.REGIME_VOL_PCT else "calm"
    return {"label": f"{trend_label}_{vol_label}", "trend": trend_label, "vol": vol_label}


def bar_suspect(ctx: Ctx) -> dict:
    """P20: flags splits, bad prints and impossible bars in the last SUSPECT_LOOKBACK sessions."""
    recent = ctx.bars.iloc[-K.SUSPECT_LOOKBACK:]
    reasons: list[str] = []
    closes = ctx.bars["close"]
    if len(closes) >= 2:
        moves = closes.pct_change().iloc[-K.SUSPECT_LOOKBACK:].abs()
        if (moves > K.SUSPECT_MOVE).any():
            reasons.append("large_move")
    if (recent["high"] < recent["low"]).any():
        reasons.append("high_below_low")
    outside = (recent["close"] > recent["high"]) | (recent["close"] < recent["low"])
    if outside.any():
        reasons.append("close_outside_range")
    return {"suspect": bool(reasons), "reasons": reasons}
