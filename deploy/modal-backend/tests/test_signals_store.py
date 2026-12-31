"""store.py logic with a fake connection: SQL parameters, gating and the write switch. No database."""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd
import pytest

from nuwrrrld.core.signals_page import store as S

SESSION = dt.date(2026, 12, 30)


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=None):
        self.conn.calls.append((" ".join(sql.split()), params))

    def fetchone(self):
        return self.conn.responses.pop(0) if self.conn.responses else None

    def fetchall(self):
        return self.conn.rows


class FakeConn:
    def __init__(self, responses=(), rows=()):
        self.calls, self.responses, self.rows = [], list(responses), list(rows)

    def cursor(self):
        return FakeCursor(self)


def test_last_completed_session_waits_for_settle_time():
    cal = lambda d: d.weekday() < 5  # weekdays only, enough for the logic under test
    et = S.ET
    before = dt.datetime(2026, 12, 30, 15, 0, tzinfo=et)   # Wednesday, not settled yet
    after = dt.datetime(2026, 12, 30, 17, 0, tzinfo=et)    # Wednesday, settled
    assert S.session_on_or_before(before, cal) == dt.date(2026, 12, 29)
    assert S.session_on_or_before(after, cal) == dt.date(2026, 12, 30)


def test_last_completed_session_skips_a_closed_day():
    closed = {dt.date(2026, 12, 30)}
    cal = lambda d: d.weekday() < 5 and d not in closed
    now = dt.datetime(2026, 12, 30, 22, 0, tzinfo=S.ET)
    assert S.session_on_or_before(now, cal) == dt.date(2026, 12, 29)


def test_bars_ready_uses_settled_check_and_reports_result():
    assert S.bars_ready(FakeConn(responses=[{"?column?": 1}]), SESSION) is True
    conn = FakeConn(responses=[None])
    assert S.bars_ready(conn, SESSION) is False
    sql, params = conn.calls[0]
    assert "feed = 'sip'" in sql and "16:15" in sql and params == {"session": SESSION}


def test_stage_done_compares_stored_as_of_with_session():
    assert S.stage_done(FakeConn(responses=[{"asof": "2026-12-30"}]), "facts", SESSION) is True
    assert S.stage_done(FakeConn(responses=[{"asof": "2026-12-29"}]), "facts", SESSION) is False
    assert S.stage_done(FakeConn(responses=[None]), "scans", SESSION) is False
    assert S.stage_done(FakeConn(), "ai", SESSION) is False  # no kind mapped, never skipped


def test_load_bars_returns_one_frame_per_ticker_indexed_by_date():
    rows = [
        {"ticker": "AAA", "d": "2026-12-28", "open": 1.0, "high": 2.0, "low": 0.5, "close": 1.5, "volume": 10},
        {"ticker": "AAA", "d": "2026-12-29", "open": 1.5, "high": 2.5, "low": 1.0, "close": 2.0, "volume": 12},
        {"ticker": "BBB", "d": "2026-12-29", "open": 5.0, "high": 6.0, "low": 4.0, "close": 5.5, "volume": 7},
    ]
    frames = S.load_bars(FakeConn(rows=rows), ["AAA", "BBB"], SESSION)
    assert list(frames) == ["AAA", "BBB"]
    assert frames["AAA"].index[-1] == pd.Timestamp("2026-12-29")
    assert frames["AAA"]["close"].dtype == float


def test_load_bars_with_no_tickers_does_not_query():
    conn = FakeConn()
    assert S.load_bars(conn, [], SESSION) == {}
    assert conn.calls == []


def _digest_rows(n=30):
    base = pd.bdate_range(end=pd.Timestamp(SESSION), periods=300)
    rows, bars = [], {}
    for i in range(n):
        t = f"T{i:02d}"
        c = 100 + 2 * np.sin(np.arange(300) / 3.0 + i) + 0.01 * np.arange(300)
        bars[t] = pd.DataFrame({"open": c, "high": c * 1.01, "low": c * 0.99, "close": c,
                                "volume": np.full(300, 1e6)}, index=base)
        rows.append({"ticker": t, "direction": "bullish", "confidence": "medium", "score": 0.3,
                     "generatedAt": "2026-12-30T21:00:00Z", "isStale": False})
    return rows, bars


def test_run_facts_dry_run_writes_nothing(monkeypatch):
    rows, bars = _digest_rows()
    monkeypatch.setattr(S, "load_bars", lambda conn, t, s, lookback=300: {**bars, "SPY": bars["T00"]} if "SPY" in t else bars)
    conn = FakeConn(responses=[None])  # no previous snapshot
    sessions = [d.date() for d in pd.bdate_range(end=pd.Timestamp(SESSION), periods=300)]
    summary = S.run_facts(conn, SESSION, sessions, dry_run=True, digest_rows=rows)
    assert summary["coverage_ok"] is True and summary["tickers"] == 30
    assert not any(sql.startswith("INSERT") for sql, _ in conn.calls)


def test_run_facts_refuses_low_coverage(monkeypatch):
    rows, bars = _digest_rows(10)
    monkeypatch.setattr(S, "load_bars", lambda conn, t, s, lookback=300: bars)
    monkeypatch.setattr(S, "load_previous_snapshot", lambda conn, s: (dt.date(2026, 12, 29), {f"X{i}": {} for i in range(20)}))
    sessions = [d.date() for d in pd.bdate_range(end=pd.Timestamp(SESSION), periods=300)]
    with pytest.raises(RuntimeError, match="coverage below"):
        S.run_facts(FakeConn(), SESSION, sessions, dry_run=True, digest_rows=rows)
