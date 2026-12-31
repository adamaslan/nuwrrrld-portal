"""Assemble the nightly facts payload from synthetic bars. No database, no network."""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd

from nuwrrrld.core.signals_page import facts as F

SESSION = dt.date(2026, 12, 30)


def bars_ending(closes, end=SESSION):
    idx = pd.bdate_range(end=pd.Timestamp(end), periods=len(closes))
    c = np.asarray(closes, dtype=float)
    return pd.DataFrame({"open": np.r_[c[0], c[:-1]], "high": c * 1.01, "low": c * 0.99,
                         "close": c, "volume": np.full(len(c), 2_000_000.0)}, index=idx)


def row(ticker, direction="bullish", stale=False, generated="2026-12-30T21:00:00Z", score=0.4, conf="high"):
    return {"ticker": ticker, "direction": direction, "confidence": conf, "score": score,
            "generatedAt": generated, "isStale": stale}


def sessions_list():
    return [d.date() for d in pd.bdate_range(end=pd.Timestamp(SESSION), periods=300)]


def wave(n):
    t = np.arange(n)
    return 100 + 2 * np.sin(t / 3.0) + 0.05 * t


def test_payload_has_every_section_and_isolates_bad_tickers():
    bars = {
        "AAA": bars_ending(wave(300)),
        "BBB": bars_ending(np.linspace(50, 150, 300)),
        "SHORT": bars_ending(wave(12)),          # too short for most features
        "NOBARS": pd.DataFrame(),                # no bars at all
    }
    digest = [row("AAA"), row("BBB", "bearish"), row("SHORT"), row("NOBARS"), row("AAA")]  # duplicate AAA
    spy = bars_ending(np.linspace(50, 200, 300))
    out = F.build_facts_payload(SESSION, digest, bars, spy, None, {"AAA", "BBB", "MISSING"},
                                "test-v1", sessions_list())
    p = out["payload"]
    assert p["asOf"] == "2026-12-30" and p["version"] == "test-v1"
    assert set(p["tickers"]) == {"AAA", "BBB", "SHORT"}
    assert [r["reason"] for r in p["rejects"]] == ["duplicate"]
    assert p["regime"] is not None and p["regime"]["trend"] == "up"
    assert p["breadth"]["total"] == 4 and p["breadth"]["bullish"] == 3  # AAA, SHORT, NOBARS; BBB is bearish
    assert p["coverage"]["missing"] == ["MISSING"]
    assert p["changes"] is None  # no previous snapshot is null, not all new
    assert set(p["order"]) == {"AAA", "BBB", "SHORT", "NOBARS"}
    assert p["tickers"]["BBB"]["second_opinion"] in {"agree", "disagree", "no_view"}
    assert p["tickers"]["AAA"]["invalidation"] is not None
    assert p["tickers"]["BBB"]["direction"] == "bearish"


def test_a_short_history_ticker_keeps_the_facts_it_can_compute():
    out = F.build_facts_payload(SESSION, [row("SHORT")], {"SHORT": bars_ending(wave(12))}, None,
                                None, None, "v", sessions_list())
    facts = out["payload"]["tickers"]["SHORT"]
    assert facts["range_pos"] is None           # needs 252 bars
    assert "atr_pct" in facts and "sma_dist" in facts  # every key is present, even when empty
    assert out["payload"]["order"] == ["SHORT"]


def test_bars_after_the_session_never_leak_into_facts():
    closes = wave(300)
    later = bars_ending(np.r_[closes, [500.0] * 5], end=SESSION + pd.Timedelta(days=7))
    base = F.build_facts_payload(SESSION, [row("AAA")], {"AAA": bars_ending(closes)}, None, None, None, "v", sessions_list())
    leaked = F.build_facts_payload(SESSION, [row("AAA")], {"AAA": later}, None, None, None, "v", sessions_list())
    assert base["payload"]["tickers"]["AAA"]["atr_pct"] == leaked["payload"]["tickers"]["AAA"]["atr_pct"]


def test_snapshot_is_keyed_by_ticker_and_drives_changes_next_night():
    bars = {"AAA": bars_ending(wave(300))}
    first = F.build_facts_payload(SESSION, [row("AAA", "bullish")], bars, None, None, None, "v", sessions_list())
    second = F.build_facts_payload(SESSION, [row("AAA", "bearish")], bars, None, first["snapshot"], {"AAA"}, "v",
                                   sessions_list())
    assert first["snapshot"]["AAA"]["direction"] == "bullish"
    assert second["payload"]["changes"]["flipped"] == ["AAA"]
