"""Pure tests for nuwrrrld.core.signals_page (P01-P25). No database, no network."""
from __future__ import annotations

import datetime as dt
import math

import numpy as np
import pandas as pd
import pytest

from nuwrrrld.core import indicators as ind
from nuwrrrld.core.signals_page import bars as B
from nuwrrrld.core.signals_page import digest as D
from nuwrrrld.core.signals_page import groups as G
from nuwrrrld.core.signals_page import outcomes as O
from nuwrrrld.core.signals_page import constants as K
from nuwrrrld.core.signals_page.registry import facts_for


def make_bars(closes, volume=1_000_000, start="2025-01-02", spread=0.01, opens=None):
    idx = pd.bdate_range(start=start, periods=len(closes))
    c = pd.Series(np.asarray(closes, dtype=float), index=idx)
    o = c.shift(1).fillna(c.iloc[0]) if opens is None else pd.Series(opens, index=idx)
    return pd.DataFrame({
        "open": o.values,
        "high": (c * (1 + spread)).values,
        "low": (c * (1 - spread)).values,
        "close": c.values,
        "volume": np.full(len(c), float(volume)) if np.isscalar(volume) else np.asarray(volume, dtype=float),
    }, index=idx)


def ctx_for(bars, spy=None):
    frame = ind.compute_indicator_frame(bars, spy)
    spy_frame = ind.compute_indicator_frame(spy) if spy is not None else None
    return B.Ctx(bars=bars, frame=frame, spy=spy, spy_frame=spy_frame)


def wave(n, base=100.0, amp=2.0, drift=0.0):
    t = np.arange(n)
    return base + drift * t + amp * np.sin(t / 3.0)


# ---------- Python bar features P01-P12, P20 ----------

def test_p01_atr_pct_matches_atr_over_close():
    bars = make_bars(wave(80, amp=3.0))
    ctx = ctx_for(bars)
    expected = round(float(ctx.frame["atr_14"].iloc[-1]) / float(bars["close"].iloc[-1]) * 100, 4)
    assert B.atr_pct(ctx) == pytest.approx(expected)


def test_p01_short_history_is_null():
    assert B.atr_pct(ctx_for(make_bars(wave(10)))) is None


def test_p02_sma_null_when_history_short():
    ctx = ctx_for(make_bars(wave(199)))
    out = B.sma_dist(ctx)
    assert out["20"] is not None and out["50"] is not None
    assert out["200"] is None


def test_p03_range_position_bounds_and_flat_series():
    bars = make_bars(np.linspace(50, 150, 300))
    pos = B.range_pos(ctx_for(bars))
    assert 0 <= pos <= 100
    window = bars.iloc[-252:]  # the 252 sessions the feature uses
    hi, lo = window["high"].max(), window["low"].min()
    assert pos == pytest.approx((150 - lo) / (hi - lo) * 100, abs=0.01)
    assert B.range_pos(ctx_for(make_bars(np.full(300, 10.0), spread=0.0))) is None


def test_p03_needs_252_bars():
    assert B.range_pos(ctx_for(make_bars(wave(251)))) is None


@pytest.mark.parametrize("price,volume,level", [
    (1.0, 4_999_999, "thin"),
    (1.0, 5_000_000, "moderate"),
    (1.0, 19_999_999, "moderate"),
    (1.0, 20_000_000, "liquid"),
])
def test_p04_liquidity_thresholds_at_edges(price, volume, level):
    bars = make_bars(np.full(30, price), volume=volume, spread=0.0)
    assert B.liquidity(ctx_for(bars))["level"] == level


def test_p05_volume_ratio_excludes_today_from_its_average():
    vols = np.full(30, 1_000_000.0)
    vols[-1] = 2_000_000.0
    assert B.vol_ratio(ctx_for(make_bars(wave(30), volume=vols))) == pytest.approx(2.0)


def test_p05_zero_average_volume_is_null():
    bars = make_bars(wave(30), volume=0)
    assert B.vol_ratio(ctx_for(bars)) is None


def test_p06_short_history_is_null_and_levels_are_labelled():
    assert B.vol_level(ctx_for(make_bars(wave(50)))) is None
    out = B.vol_level(ctx_for(make_bars(wave(200, amp=2.0))))
    assert out["level"] in {"low", "normal", "high"}


def test_p07_flags_a_synthetic_squeeze():
    t = np.arange(80)
    narrowing = 100 + np.linspace(6.0, 0.05, 80) * np.sin(t / 3.0)  # bandwidth shrinks every session
    closes = np.concatenate([wave(160, amp=6.0), narrowing])
    assert B.squeeze(ctx_for(make_bars(closes, spread=0.005))) is True


def test_p07_wide_series_is_not_a_squeeze():
    closes = np.concatenate([wave(160, amp=0.5), wave(80, amp=6.0)])
    assert B.squeeze(ctx_for(make_bars(closes, spread=0.005))) is False


def test_p08_ramp_is_trending_and_flat_is_not():
    ramp = B.trend(ctx_for(make_bars(np.linspace(50, 200, 120), spread=0.002)))
    assert ramp["level"] == "trending" and ramp["dir"] == "up"
    flat = B.trend(ctx_for(make_bars(np.full(120, 100.0), spread=0.0)))
    assert flat is None or flat["level"] != "trending"


def test_p09_spy_against_itself_is_zero_and_missing_spy_is_null():
    spy = make_bars(wave(120, drift=0.2))
    bars = spy.copy()
    assert B.rs_spy_63(ctx_for(bars, spy)) == pytest.approx(0.0)
    assert B.rs_spy_63(ctx_for(bars)) is None


def test_p10_invalidation_is_on_the_correct_side_of_price():
    bars = make_bars(wave(80, amp=2.0, base=100.0))
    ctx = ctx_for(bars)
    close = float(bars["close"].iloc[-1])
    bull = B.invalidation(ctx, "bullish")
    bear = B.invalidation(ctx, "bearish")
    assert 0 < bull < close < bear
    assert B.invalidation(ctx, "neutral") is None


def test_p10_never_returns_a_level_at_or_below_zero():
    bars = make_bars(np.full(80, 1.0), spread=0.0)
    ctx = ctx_for(bars)
    bar = B.Ctx(bars=bars, frame=ctx.frame.assign(atr_14=50.0))
    assert B.invalidation(bar, "bullish") is None


def test_p11_partial_week_is_ignored():
    full = make_bars(np.linspace(50, 150, 120))
    full = full.loc[: full.index[full.index.dayofweek == 4][-1]]  # ends on a complete Friday
    # Monday and Tuesday of a new week crash: an unfinished week that must not count.
    nxt = pd.bdate_range(full.index[-1] + pd.Timedelta(days=3), periods=2)
    tail = pd.DataFrame({"open": [150.0, 40.0], "high": [151.0, 40.5], "low": [39.0, 34.0],
                         "close": [40.0, 35.0], "volume": [1e6, 1e6]}, index=nxt)
    bars = pd.concat([full, tail])
    assert B.tf_agree(ctx_for(full)) == "agree"
    assert B.tf_agree(ctx_for(bars)) == "conflict"


def test_p12_regime_labels_from_spy():
    spy = make_bars(np.linspace(50, 200, 400), spread=0.005)
    out = B.regime(ctx_for(make_bars(wave(400), spread=0.01), spy))
    assert out["trend"] == "up"
    assert out["label"] in {"up_calm", "up_volatile"}


def test_p20_flags_split_and_clean_bars_differently():
    clean = make_bars(wave(60, amp=1.0))
    split = clean.copy()
    split.iloc[-3:, split.columns.get_loc("close")] = split["close"].iloc[-4] * 0.5
    assert B.bar_suspect(ctx_for(clean))["suspect"] is False
    flagged = B.bar_suspect(ctx_for(split))
    assert flagged["suspect"] is True and "large_move" in flagged["reasons"]


def test_p20_impossible_bar_is_flagged():
    bars = make_bars(wave(40))
    bars.iloc[-1, bars.columns.get_loc("high")] = bars["low"].iloc[-1] - 1
    assert "high_below_low" in B.bar_suspect(ctx_for(bars))["reasons"]


def test_registry_drops_only_the_failing_feature(monkeypatch):
    def boom(ctx):
        raise ValueError("bad")
    monkeypatch.setitem(__import__("nuwrrrld.core.signals_page.registry", fromlist=["BAR_FACTS"]).BAR_FACTS, "squeeze", boom)
    facts, errors = facts_for(ctx_for(make_bars(wave(200))))
    assert "squeeze" not in facts and errors == ["squeeze: ValueError"]
    assert "atr_pct" in facts


# ---------- Digest features P13-P19, P24 ----------

def row(ticker, direction="bullish", confidence="medium", score=0.5, stale=False, when="2026-12-29T21:00:00Z"):
    return {"ticker": ticker, "direction": direction, "confidence": confidence, "score": score,
            "generatedAt": when, "isStale": stale}


def test_p13_each_rule_rejects_its_bad_row():
    rows = [
        row("OK"),
        row("", ),
        row("BADDIR", direction="sideways"),
        row("BADSCORE", score=1.5),
        row("BADTIME", when="not a time"),
        row("OK"),
    ]
    good, rejects = D.validate_rows(rows)
    assert [r["ticker"] for r in good] == ["OK"]
    assert [r["reason"] for r in rejects] == ["empty_ticker", "bad_direction", "bad_score", "bad_time", "duplicate"]


def test_p13_missing_score_is_allowed():
    good, rejects = D.validate_rows([row("NOSCORE", score=None)])
    assert len(good) == 1 and rejects == []


def test_p14_friday_to_monday_is_one_session():
    sessions = [dt.date(2026, 12, 28)]  # Monday after a Friday signal
    assert D.age_sessions(dt.date(2026, 12, 25), dt.date(2026, 12, 28), sessions) == 1


def test_p14_holiday_is_skipped():
    # Monday was a holiday: Friday signal, Tuesday is the first session after it.
    assert D.age_sessions(dt.date(2026, 12, 25), dt.date(2026, 12, 28), [dt.date(2026, 12, 28)]) == 1
    assert D.age_sessions(dt.date(2026, 12, 28), dt.date(2026, 12, 28), []) == 0


def test_p15_no_previous_snapshot_is_null_not_all_new():
    assert D.changes(None, {"A": {"direction": "bullish", "confidence": "high"}}) is None


def test_p15_changes_cover_new_flipped_upgraded_downgraded_dropped():
    prev = {
        "FLIP": {"direction": "bullish", "confidence": "high"},
        "UP": {"direction": "bullish", "confidence": "low"},
        "DOWN": {"direction": "bearish", "confidence": "high"},
        "GONE": {"direction": "neutral", "confidence": "low"},
    }
    cur = {
        "FLIP": {"direction": "bearish", "confidence": "high"},
        "UP": {"direction": "bullish", "confidence": "high"},
        "DOWN": {"direction": "bearish", "confidence": "low"},
        "NEW": {"direction": "bullish", "confidence": "medium"},
    }
    out = D.changes(prev, cur)
    assert out == {"new": ["NEW"], "flipped": ["FLIP"], "upgraded": ["UP"], "downgraded": ["DOWN"], "dropped": ["GONE"]}


def test_p16_breadth_counts_sum_to_total():
    rows = [row("A"), row("B", direction="bearish"), row("C", direction="neutral"), row("D", stale=True)]
    b = D.breadth(rows)
    assert (b["bullish"], b["bearish"], b["neutral"], b["excluded_stale"], b["total"]) == (1, 1, 1, 1, 4)
    assert b["bullish"] + b["bearish"] + b["neutral"] + b["excluded_stale"] == b["total"]


def test_p17_sort_is_stable_for_shuffled_input():
    rows = [row("ZZZ", confidence="high", score=0.2), row("AAA", confidence="high", score=0.2),
            row("MID", confidence="medium", score=0.9), row("BIG", confidence="high", score=-0.9)]
    a = sorted(rows, key=lambda r: D.sort_key(r))
    b = sorted(list(reversed(rows)), key=lambda r: D.sort_key(r))
    assert [r["ticker"] for r in a] == [r["ticker"] for r in b] == ["BIG", "AAA", "ZZZ", "MID"]


def test_p18_coverage_threshold_and_listed_gaps():
    expected = {f"T{i}" for i in range(10)}
    nine = [row(f"T{i}") for i in range(9)]
    ok = D.coverage(expected, nine, {f"T{i}" for i in range(9)})
    assert ok["ok"] is True and ok["missing"] == ["T9"]
    eight = [row(f"T{i}") for i in range(8)]
    assert D.coverage(expected, eight, {f"T{i}" for i in range(8)})["ok"] is False


def test_p19_streak_stops_at_flip_and_at_gap():
    days = [dt.date(2026, 12, d) for d in (30, 29, 28, 24)]  # 25 is a holiday with no snapshot
    snaps = {
        dt.date(2026, 12, 30): {"A": row("A")},
        dt.date(2026, 12, 29): {"A": row("A")},
        dt.date(2026, 12, 28): {"A": row("A", direction="bearish")},
        dt.date(2026, 12, 24): {"A": row("A")},
    }
    flip = D.streak("A", "bullish", days, snaps)
    assert flip == {"direction": "bullish", "sessions": 2, "truncated": False}
    gap = D.streak("A", "bullish", [dt.date(2026, 12, 30), dt.date(2026, 12, 29), dt.date(2026, 12, 25)], snaps)
    assert gap["sessions"] == 2 and gap["truncated"] is False
    short = D.streak("A", "bullish", [dt.date(2026, 12, 30)], snaps)
    assert short == {"direction": "bullish", "sessions": 1, "truncated": True}


@pytest.mark.parametrize("ours,theirs,expected", [
    ("bullish", "bullish", "agree"),
    ("bullish", "bearish", "disagree"),
    ("bullish", "neutral", "no_view"),
    ("neutral", "bearish", "no_view"),
])
def test_p24_second_opinion(ours, theirs, expected):
    assert D.second_opinion(ours, theirs) == expected


# ---------- Groups P21 and outcomes P22, P23, P25 ----------

def test_p21_twins_group_and_independent_name_does_not_join():
    rng = np.random.default_rng(7)
    base = np.cumsum(rng.normal(0, 1, 120)) + 100
    twin = base + rng.normal(0, 0.05, 120)
    other = 100 + np.cumsum(rng.normal(0, 1, 120))
    closes = pd.DataFrame({"SMH": base, "SOXX": twin, "XYZ": other}, index=pd.bdate_range("2025-01-01", periods=120))
    assert G.exposure_groups(closes) == [["SMH", "SOXX"]]


def test_p21_under_minimum_shared_sessions_never_links():
    rng = np.random.default_rng(3)
    base = np.cumsum(rng.normal(0, 1, 120)) + 100
    closes = pd.DataFrame({"A": base, "B": base}, index=pd.bdate_range("2025-01-01", periods=120))
    closes.iloc[:-30, 1] = np.nan  # only 30 shared return sessions
    assert G.exposure_groups(closes) == []


def test_p22_matured_result_never_changes_when_later_bars_arrive():
    rng = np.random.default_rng(11)
    closes = 100 + np.cumsum(rng.normal(0, 1, 60))
    bars = make_bars(closes)
    signal = bars.index[30]
    before = O.forward_returns(bars, signal)
    extra = make_bars(100 + np.cumsum(rng.normal(0, 5, 20)), start=str(bars.index[-1].date() + pd.Timedelta(days=3)))
    later = pd.concat([bars, extra])
    after = O.forward_returns(later, signal)
    assert before["r1"] is not None and before["r20"] is not None
    assert {k: after[k] for k in ("r1", "r5", "r20")} == {k: before[k] for k in ("r1", "r5", "r20")}


def test_p22_immature_horizon_is_none():
    bars = make_bars(np.linspace(100, 110, 25))
    out = O.forward_returns(bars, bars.index[10])
    assert out["r1"] is not None and out["r5"] is not None and out["r20"] is None


def test_p23_wilson_known_value():
    low, high = O.wilson(50, 100)
    assert low == pytest.approx(0.4038, abs=1e-3) and high == pytest.approx(0.5962, abs=1e-3)


def _outcome_rows(n, hits, dates):
    rows = []
    for i in range(n):
        ret = 0.02 if i < hits else -0.02
        rows.append({"direction": "bullish", "confidence": "high", "date": dt.date(2026, 1, 1) + dt.timedelta(days=i % dates),
                     "r5": ret})
    return rows


def test_p23_hidden_below_minimum_and_shown_above():
    assert O.hit_rate(_outcome_rows(29, 20, 25))["groups"][0]["hidden"] is True
    assert O.hit_rate(_outcome_rows(84, 47, 25))["groups"][0]["hidden"] is False
    # 84 signals on only 10 distinct dates is still hidden.
    assert O.hit_rate(_outcome_rows(84, 47, 10))["groups"][0]["hidden"] is True


def test_p25_calibration_flags_when_high_does_not_beat_low():
    rows = _outcome_rows(40, 20, 25)
    for r in rows:
        r["confidence"] = "high"
    low_rows = [dict(r, confidence="low") for r in _outcome_rows(40, 30, 25)]
    out = O.calibration(rows + low_rows)
    assert out["flag"] is True
    assert out["buckets"]["high"]["rate"] < out["buckets"]["low"]["rate"]


def test_p25_no_flag_when_high_beats_low():
    high = [dict(r, confidence="high") for r in _outcome_rows(40, 36, 25)]
    low = [dict(r, confidence="low") for r in _outcome_rows(40, 20, 25)]
    assert O.calibration(high + low)["flag"] is False
