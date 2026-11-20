"""The bounded schedule: exactly three market-data batch starts, each run in order, and a weekly eval
that is isolated from them.

Cron definitions are read from modal_app.py's AST, and each firing time is checked by a local
wall-clock matcher (America/New_York), not by Modal's scheduler. Nothing here calls Modal,
a provider, a database or the network: the batch tests substitute fake job objects.
"""

import ast
import asyncio
import sys
import types
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import modal_app  # noqa: E402

MODAL_APP = Path(__file__).resolve().parents[1] / "modal_app.py"
NY = ZoneInfo("America/New_York")
UTC = timezone.utc

EXPECTED_BATCH_CRONS = {
    "batch_0900": "0 9 * * 1-5",
    "batch_1300": "0 13 * * 1-5",
    "batch_1700": "0 17 * * 1-5",
}
EXPECTED_WEEKLY = {"weekly_accuracy_eval": "0 10 * * 6"}
JOB_NAMES = ("news_ingest", "news_score_articles", "news_corroborate", "alpaca_live_poller",
             "news_aggregate", "news_label_outcomes", "news_accuracy_eval")

# A Wednesday with no holiday, at each batch slot's ET wall-clock time (EST, after 2026-11-01).
WED_0900_ET = datetime(2026, 11, 18, 14, 0, tzinfo=UTC)
WED_1300_ET = datetime(2026, 11, 18, 18, 0, tzinfo=UTC)
WED_1700_ET = datetime(2026, 11, 18, 22, 0, tzinfo=UTC)


def _helper_timezone(tree):
    """The timezone the _et_cron helper hands to modal.Cron."""
    helper = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "_et_cron")
    cron_call = next(n for n in ast.walk(helper) if isinstance(n, ast.Call)
                     and isinstance(n.func, ast.Attribute) and n.func.attr == "Cron")
    return next(k.value.value for k in cron_call.keywords if k.arg == "timezone")


def _decorated_schedules():
    tree = ast.parse(MODAL_APP.read_text())
    found = {}
    for node in tree.body:
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for dec in node.decorator_list:
            if not (isinstance(dec, ast.Call) and isinstance(dec.func, ast.Attribute) and dec.func.attr == "function"):
                continue
            kws = {k.arg: k.value for k in dec.keywords}
            if "schedule" not in kws:
                continue
            cron = kws["schedule"]
            assert isinstance(cron, ast.Call) and cron.func.id == "_et_cron", node.name  # opt-in helper, not a bare Cron
            tz = _helper_timezone(tree)
            found[node.name] = {
                "cron": cron.args[0].value,
                "tz": tz,
                "retries": kws["retries"].value,
                "max_containers": kws["max_containers"].value,
                "body_names": {n.id for n in ast.walk(node) if isinstance(n, ast.Name)},
            }
    return found


def _field(spec: str, lo: int, hi: int) -> set[int]:
    out: set[int] = set()
    for part in spec.split(","):
        step = 1
        if "/" in part:
            part, raw_step = part.split("/")
            step = int(raw_step)
        if part == "*":
            a, b = lo, hi
        elif "-" in part:
            a, b = (int(x) for x in part.split("-"))
        else:
            a = b = int(part)
        out.update(range(a, b + 1, step))
    return out


def _cron_matches(spec: str, local: datetime) -> bool:
    minute, hour, _dom, _month, dow = spec.split()
    cron_dow = (local.weekday() + 1) % 7  # cron: Sunday=0 .. Saturday=6
    return (local.minute in _field(minute, 0, 59) and local.hour in _field(hour, 0, 23)
            and cron_dow in _field(dow, 0, 6))


def test_exactly_three_market_batch_crons_at_the_et_slots():
    found = _decorated_schedules()
    batch = {name: spec for name, spec in found.items() if name.startswith("batch_")}
    assert {name: spec["cron"] for name, spec in batch.items()} == EXPECTED_BATCH_CRONS
    assert all(spec["tz"] == "America/New_York" for spec in batch.values())


def test_the_only_schedules_are_the_three_batches_and_the_weekly_eval():
    found = _decorated_schedules()
    assert {name: spec["cron"] for name, spec in found.items()} == {**EXPECTED_BATCH_CRONS, **EXPECTED_WEEKLY}
    assert "tick" not in {n.name for n in ast.parse(MODAL_APP.read_text()).body if isinstance(n, ast.FunctionDef)}
    assert not any(spec["cron"].startswith("* ") or "*/" in spec["cron"] for spec in found.values())


def test_batch_and_eval_never_retry_or_fan_out():
    for name, spec in _decorated_schedules().items():
        assert spec["retries"] == 0, name
        assert spec["max_containers"] == 1, name


def test_weekly_eval_references_only_the_accuracy_job():
    body = _decorated_schedules()["weekly_accuracy_eval"]["body_names"]
    assert body & set(JOB_NAMES) == {"news_accuracy_eval"}


def test_matcher_fires_three_times_per_weekday_and_never_on_weekends_in_2026():
    specs = list(EXPECTED_BATCH_CRONS.values())
    fires_per_day: dict = {}
    start = datetime(2026, 1, 1, tzinfo=NY)
    for minute in range(365 * 24 * 60):
        local = start + timedelta(minutes=minute)
        hits = [spec for spec in specs if _cron_matches(spec, local)]
        if hits:
            fires_per_day.setdefault(local.date(), []).append((local.hour, local.minute, len(hits)))
    assert not [d for d in fires_per_day if d.weekday() >= 5]
    assert len(fires_per_day) == 261
    assert all(fires == [(9, 0, 1), (13, 0, 1), (17, 0, 1)] for fires in fires_per_day.values())
    assert sum(len(f) for f in fires_per_day.values()) == 261 * 3


def test_slots_keep_their_et_wall_clock_across_both_2026_dst_changes():
    before = datetime(2026, 3, 9, 9, 0, tzinfo=NY)   # Monday after spring-forward (2026-03-08)
    after = datetime(2026, 11, 2, 9, 0, tzinfo=NY)   # Monday after fall-back (2026-11-01)
    assert before.astimezone(UTC).hour == 13 and after.astimezone(UTC).hour == 14
    assert _cron_matches("0 9 * * 1-5", before) and _cron_matches("0 9 * * 1-5", after)
    assert not _cron_matches("0 9 * * 1-5", before.replace(hour=8))


class _Remote:
    """Fake of a Modal function's .remote.aio: records each call and can be made to fail."""

    def __init__(self, name, calls, fail):
        self.name, self.calls, self.fail = name, calls, fail
        self.remote = types.SimpleNamespace(aio=self._aio)

    async def _aio(self, *args):
        self.calls.append((self.name, args))
        if self.name == self.fail:
            raise RuntimeError("provider detail that must not reach the result")
        return {"job": self.name}


def _install(monkeypatch, *, fail=None, enabled="1", now=WED_0900_ET):
    calls: list = []
    for name in JOB_NAMES:
        monkeypatch.setattr(modal_app, name, _Remote(name, calls, fail))
    monkeypatch.setattr(modal_app, "_utcnow", lambda: now)
    if enabled is None:
        monkeypatch.delenv("NWF5_DISPATCH_ENABLED", raising=False)
    else:
        monkeypatch.setenv("NWF5_DISPATCH_ENABLED", enabled)
    return calls


def _names(calls):
    return [name for name, _ in calls]


def test_0900_runs_five_steps_in_order_ending_with_a_preview_only(monkeypatch):
    calls = _install(monkeypatch, now=WED_0900_ET)
    result = asyncio.run(modal_app._batch_start("09:00"))
    assert result["status"] == "complete"
    assert _names(calls) == ["news_ingest", "news_score_articles", "news_corroborate", "alpaca_live_poller",
                             "news_aggregate"]
    assert ("news_aggregate", (None, True, False, True)) in calls    # preview, not force, batch mode


def test_1300_runs_intake_only(monkeypatch):
    calls = _install(monkeypatch, now=WED_1300_ET)
    result = asyncio.run(modal_app._batch_start("13:00"))
    assert result["status"] == "complete"
    assert _names(calls) == ["news_ingest", "news_score_articles", "news_corroborate", "alpaca_live_poller"]


def test_1700_final_is_the_only_final_writer_and_is_followed_by_labels(monkeypatch):
    calls = _install(monkeypatch, now=WED_1700_ET)
    result = asyncio.run(modal_app._batch_start("17:00"))
    assert result["status"] == "complete"
    assert _names(calls) == ["news_ingest", "news_score_articles", "news_corroborate", "alpaca_live_poller",
                             "news_aggregate", "news_label_outcomes"]
    assert ("news_score_articles", (None, False)) in calls          # no finalize_batch: no second final
    finals = [args for name, args in calls if name == "news_aggregate"]
    assert finals == [(None, False, False, True)]


def test_09_00_never_writes_a_final(monkeypatch):
    calls = _install(monkeypatch, now=WED_0900_ET)
    asyncio.run(modal_app._batch_start("09:00"))
    assert all(args[1] is True for name, args in calls if name == "news_aggregate")


def test_failed_step_stops_the_slot_and_names_it_without_leaking_its_message(monkeypatch):
    calls = _install(monkeypatch, fail="news_corroborate", now=WED_1300_ET)
    result = asyncio.run(modal_app._batch_start("13:00"))
    assert result["status"] == "partial"
    assert result["failed"] == "corroborate"
    assert result["error"] == "RuntimeError"
    assert [s["name"] for s in result["steps"]] == ["ingest", "score"]
    assert "provider detail" not in repr(result)
    assert _names(calls) == ["news_ingest", "news_score_articles", "news_corroborate"]   # poller never ran


def test_failed_intake_leaves_the_final_unstarted(monkeypatch):
    calls = _install(monkeypatch, fail="news_ingest", now=WED_1700_ET)
    result = asyncio.run(modal_app._batch_start("17:00"))
    assert result["status"] == "partial" and result["failed"] == "ingest"
    assert "news_aggregate" not in _names(calls) and "news_label_outcomes" not in _names(calls)


@pytest.mark.parametrize("now, slot", [
    (datetime(2026, 12, 25, 14, 0, tzinfo=UTC), "09:00"),   # Christmas, a Friday, 09:00 ET
    (datetime(2026, 11, 21, 22, 0, tzinfo=UTC), "17:00"),   # Saturday, 17:00 ET
])
def test_holiday_and_weekend_start_nothing(monkeypatch, now, slot):
    calls = _install(monkeypatch, now=now)
    assert asyncio.run(modal_app._batch_start(slot)) == {"slot": slot, "status": "skipped_non_trading_day"}
    assert calls == []


def test_gate_off_starts_nothing(monkeypatch):
    calls = _install(monkeypatch, enabled=None, now=WED_0900_ET)
    assert asyncio.run(modal_app._batch_start("09:00")) == {"slot": "09:00", "status": "disabled"}
    assert calls == []


def test_year_without_a_holiday_rule_fails_closed(monkeypatch):
    calls = _install(monkeypatch, now=datetime(2100, 1, 4, 14, 0, tzinfo=UTC))
    with pytest.raises(ValueError):
        asyncio.run(modal_app._batch_start("09:00"))
    assert calls == []


def test_unknown_slot_is_rejected():
    with pytest.raises(ValueError):
        modal_app._batch_plan("11:00")


class _FakeTransaction:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


class _FakeConn:
    def __init__(self):
        self.upserts = []
        self.sql = []

    async def fetch(self, sql, *args):
        self.sql.append(sql)
        return []

    async def fetchval(self, sql, *args):
        self.sql.append(sql)
        if "MIN(created_at)" in sql:
            return None  # empty archive: no history
        return 0  # no unscored articles in the window

    def transaction(self, **kwargs):
        return _FakeTransaction()

    async def executemany(self, sql, rows):
        self.sql.append(sql)
        self.upserts.extend(rows)

    async def close(self):
        pass


def _run_aggregate(monkeypatch, preview, force=False):
    import news_io
    conn = _FakeConn()

    async def connect():
        return conn

    async def load_universe(_conn):
        return {"AAPL": {}}

    async def log_run(*args, **kwargs):
        return None

    monkeypatch.setattr(news_io, "DynamoStore", lambda: object())
    monkeypatch.setattr(news_io, "connect", connect)
    monkeypatch.setattr(news_io, "load_universe", load_universe)
    monkeypatch.setattr(news_io, "log_run", log_run)
    monkeypatch.setattr(modal_app, "_utcnow", lambda: WED_0900_ET)
    result = asyncio.run(modal_app._aggregate("2026-11-18", preview, force, True))
    return result, conn


def test_preview_upsert_carries_the_preview_flag_and_cannot_replace_a_final(monkeypatch):
    result, conn = _run_aggregate(monkeypatch, preview=True)
    assert result["preview"] is True
    assert conn.upserts and all(row[-1] is True for row in conn.upserts)
    sql = next(s for s in conn.sql if "INSERT INTO news_ticker_scores" in s)
    assert "WHERE $13::boolean = false" in sql
    assert "COALESCE(news_ticker_scores.components->>'preview', 'false') = 'true'" in sql


def test_final_upsert_is_not_marked_preview(monkeypatch):
    result, conn = _run_aggregate(monkeypatch, preview=False, force=True)
    assert result["preview"] is False
    assert conn.upserts and all(row[-1] is False for row in conn.upserts)
    assert all(len(row) == 13 for row in conn.upserts)
