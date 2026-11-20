"""What each child does for itself at its deadline, and the daily-bar finality guard on labeling.

Each test runs the real job coroutine with a fake news_io (no network, no database, no Modal). A child
that is out of time must stop starting work, say so, and claim nothing it did not finish.
"""

import asyncio
import json
import sys
import time
import types
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import modal_app  # noqa: E402
import news_core as nc  # noqa: E402

UTC = timezone.utc


class Conn:
    def __init__(self, fetch=None, fetchval=None):
        self.fetch_by = fetch or (lambda sql, *a: [])
        self.fetchval_by = fetchval or (lambda sql, *a: None)
        self.writes = []
        self.closed = False

    async def fetch(self, sql, *args):
        return self.fetch_by(sql, *args)

    async def fetchval(self, sql, *args):
        return self.fetchval_by(sql, *args)

    async def executemany(self, sql, rows):
        self.writes.append(list(rows))

    async def execute(self, sql, *args):
        self.writes.append((sql, args))

    async def close(self):
        self.closed = True

    def transaction(self, **kw):
        class T:
            async def __aenter__(self_inner):
                return self_inner

            async def __aexit__(self_inner, *exc):
                return False
        return T()


def fake_io(monkeypatch, conn, **extra):
    io = types.ModuleType("news_io")
    runs = []

    async def connect(*args):
        return conn

    async def log_run(_conn, pipeline, status, summary, **kw):
        runs.append((pipeline, status, summary))

    io.connect, io.log_run, io.runs = connect, log_run, runs
    io.normalize_from_alpaca = io.normalize_to_alpaca = lambda s: s
    io.AlpacaBudgetExhausted = type("AlpacaBudgetExhausted", (Exception,), {})
    io.VendorUnavailable = type("VendorUnavailable", (Exception,), {})
    io.FINNHUB_MIN_INTERVAL_SECONDS = 0.0
    for key, value in extra.items():
        setattr(io, key, value)
    monkeypatch.setitem(sys.modules, "news_io", io)
    return io


# ── ingest ───────────────────────────────────────────────────────────────────────────────────────────


def test_ingest_out_of_time_fetches_nothing_writes_nothing_and_leaves_the_cursor(monkeypatch):
    events = []

    class Store:
        def acquire_lock(self, name, ttl):
            events.append("lock")
            return "owner"

        def release_lock(self, name, owner):
            events.append("release")

        def get_cursor(self, stream):
            return None

        def set_cursor(self, *args):
            events.append("set_cursor")

    async def load_universe(_conn):
        return {}

    def fetch_news_page(*args, **kwargs):
        raise AssertionError("no page may be fetched after the deadline")

    conn = Conn()
    fake_io(monkeypatch, conn, DynamoStore=Store, load_universe=load_universe, fetch_news_page=fetch_news_page)
    result = asyncio.run(modal_app._ingest(True, time.time() - 1))
    assert result["deadline_exceeded"] is True and result["new"] == 0
    assert events == ["lock", "release"] and conn.closed and conn.writes == []


# ── corroborate ──────────────────────────────────────────────────────────────────────────────────────


def test_corroborate_stops_between_tickers_and_its_pacing_sleep_ends_at_the_deadline(monkeypatch):
    monkeypatch.setenv("FINNHUB_API_KEY", "placeholder")
    calls = []

    def fetch(sql, *args):
        return [{"ticker": t, "stories": 3} for t in ("AAA", "BBB", "CCC")] if "COUNT(DISTINCT s.story_id)" in sql else []

    def company_news(symbol, start, end, **kwargs):
        calls.append(symbol)
        return []

    io = fake_io(monkeypatch, Conn(fetch=fetch), fetch_finnhub_company_news=company_news)
    io.FINNHUB_MIN_INTERVAL_SECONDS = 0.5  # three tickers would pace for 1.5 s; the deadline is at 0.4 s
    started = time.time()
    result = asyncio.run(modal_app._corroborate(time.time() + 0.4))
    assert calls == ["AAA"]
    assert result["deadline_exceeded"] is True and result["tickers_checked"] == 1
    assert io.runs[-1][1] == "degraded"
    assert time.time() - started < 0.9


# ── score ────────────────────────────────────────────────────────────────────────────────────────────


def test_score_writes_only_what_finbert_finished_and_says_how_many_remain(monkeypatch):
    rows = [{"article_id": i, "headline": f"Company {i} beats estimates", "summary": "strong quarter"}
            for i in (1, 2, 3)]
    conn = Conn(fetch=lambda sql, *a: rows)
    io = fake_io(monkeypatch, conn)
    finished = [nc.finbert_output(0.8, 0.1, 0.1), nc.finbert_output(0.7, 0.2, 0.1)]  # two of three chunks done
    monkeypatch.setattr(modal_app, "_finbert_outputs", lambda texts, deadline=None: finished)
    result = asyncio.run(modal_app._score([1, 2, 3], False, time.time() + 60))
    assert result["scored"] == 2 and result["unscored_remaining"] == 1 and result["deadline_exceeded"] is True
    written = {row[0] for row in conn.writes[0]}
    assert written == {1, 2}  # article 3 stays unscored: the aggregate will see it, and defers its final
    assert io.runs[-1][1] == "degraded"


def test_score_with_no_time_left_does_no_inference(monkeypatch):
    conn = Conn(fetch=lambda sql, *a: [{"article_id": 1, "headline": "h", "summary": "s"}])
    fake_io(monkeypatch, conn)
    monkeypatch.setattr(modal_app, "_finbert_outputs", lambda *a, **k: pytest.fail("inference started"))
    result = asyncio.run(modal_app._score([1], False, time.time() - 1))
    assert result["deadline_exceeded"] is True and result["stage"] == "before_inference" and conn.writes == []


# ── label: daily-bar finality ────────────────────────────────────────────────────────────────────────

D1, D2 = date(2026, 11, 16), date(2026, 11, 17)  # Monday, Tuesday


def settled(day):    # fetched well after the close plus the finality lag
    return nc.session_cutoff(day) + timedelta(hours=nc.BAR_FINALITY_LAG_HOURS + 1)


def early(day):      # fetched half an hour after the close: the session may still be settling
    return nc.session_cutoff(day) + timedelta(minutes=30)


def label_conn(d2_fetched_at):
    bars = {("SPY", D1): (100.0, settled(D1)), ("SPY", D2): (101.0, d2_fetched_at),
            ("AAA", D1): (10.0, settled(D1)), ("AAA", D2): (11.0, d2_fetched_at)}

    def fetch(sql, *args):
        if "SELECT bar_date, fetched_at FROM daily_bars" in sql:
            return [{"bar_date": d, "fetched_at": f} for (t, d), (c, f) in sorted(bars.items()) if t == "SPY"]
        if "CROSS JOIN" in sql:
            return [{"ticker": "AAA", "session_date": D1, "scorer_version": nc.SCORER_VERSION,
                     "news_score": 0.6, "horizon": 1}]
        if "SELECT ticker, bar_date, close, fetched_at FROM daily_bars" in sql:
            return [{"ticker": t, "bar_date": d, "close": c, "fetched_at": f} for (t, d), (c, f) in bars.items()]
        return []

    return Conn(fetch=fetch)


def test_label_never_uses_a_bar_fetched_before_its_session_settled(monkeypatch):
    conn = label_conn(early(D2))
    io = fake_io(monkeypatch, conn)
    result = asyncio.run(modal_app._label())
    assert result["labeled"] == 0 and result["immature"] == 1
    assert result["bars_not_final"] >= 2          # SPY and AAA for D2, counted and reported, never used
    assert conn.writes == []                      # nothing frozen from a non-final bar


def test_label_uses_the_same_bar_once_it_has_settled(monkeypatch):
    conn = label_conn(settled(D2))
    fake_io(monkeypatch, conn)
    result = asyncio.run(modal_app._label())
    assert result["labeled"] == 1 and result["bars_not_final"] == 0
    assert len(conn.writes) == 1


def test_label_with_no_final_benchmark_bars_fails_loudly(monkeypatch):
    conn = Conn(fetch=lambda sql, *a: [{"bar_date": D1, "fetched_at": early(D1)}]
                if "SELECT bar_date, fetched_at" in sql else [])
    io = fake_io(monkeypatch, conn)
    result = asyncio.run(modal_app._label())
    assert result["labeled"] == 0 and "no final" in result["error"] and result["bars_not_final"] == 1
    assert io.runs[-1][1] == "fail"
