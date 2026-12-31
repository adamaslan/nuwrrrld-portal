import json
from pathlib import Path

import pandas as pd

from nuwrrrld.core.signals_page import replay as R

GOLDEN = json.loads((Path(__file__).parent / "fixtures" / "gcp3_signals_golden.json").read_text())


def series(values, end="2026-12-30"):
    index = pd.bdate_range(end=end, periods=len(values))
    return pd.Series(values, index=index, dtype=float)


def universe(n=500):
    return {"UP": series([100 + i for i in range(n)]), "DOWN": series([900 - i for i in range(n)])}


def test_port_matches_what_gcp3_computed():
    scored = R.score_universe(GOLDEN["rows"])
    for row in GOLDEN["rows"]:
        got = scored[row["etf"]]
        assert {k: got[k] for k in row["expected"]} == row["expected"], row["etf"]


def test_later_prices_never_change_an_earlier_session():
    full = universe()
    day = full["UP"].index[-40]
    cut = {t: s.loc[:day] for t, s in full.items()}
    assert R.replay_session(full, day) == R.replay_session(cut, day)


def test_returns_use_calendar_windows():
    closes = pd.Series({pd.Timestamp("2025-12-30"): 50.0, pd.Timestamp("2026-11-30"): 80.0,
                        pd.Timestamp("2026-12-29"): 99.0, pd.Timestamp("2026-12-30"): 100.0})
    got = R.returns_as_of(closes, "2026-12-30")["returns"]
    assert (got["1d"], got["1m"], got["1y"]) == (1.01, 25.0, 100.0)


def test_short_history_is_missing_not_invented():
    assert R.returns_as_of(series([10, 11, 12]), "2026-12-30")["returns"]["1y"] is None


def test_ticker_without_that_days_close_is_left_out():
    closes = universe()
    day = closes["UP"].index[-1]
    closes["DOWN"] = closes["DOWN"].iloc[:-1]
    assert set(R.replay_session(closes, day)) == {"UP"}


def test_snapshots_have_direction_and_source_for_each_session():
    closes = universe()
    days = [d.date() for d in closes["UP"].index[-5:]]
    snaps = R.replay_range(closes, days)
    assert snaps[days[-1]]["UP"]["direction"] == "bullish"
    assert snaps[days[-1]]["DOWN"]["direction"] == "bearish"
    assert snaps[days[-1]]["UP"]["source"] == "replay"
    assert set(snaps) == set(days)
