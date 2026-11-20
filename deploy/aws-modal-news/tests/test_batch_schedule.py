"""The bounded schedule: three market-data batch starts and an isolated weekly eval, in two selectable profiles.

Cron definitions come from news_core's profile table, the decorators are read from modal_app.py's AST, and
each firing time is checked by a local wall-clock matcher (America/New_York), not by Modal's scheduler.
Nothing here calls Modal, a provider, a database or the network.
"""

import ast
import asyncio
import importlib.util
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import modal_app  # noqa: E402
import news_core as nc  # noqa: E402
from batch_fakes import Registry  # noqa: E402

MODAL_APP = Path(__file__).resolve().parents[1] / "modal_app.py"
NY = ZoneInfo("America/New_York")
UTC = timezone.utc
LIVE_CRONS = {"a": "0 9 * * 1-5", "b": "0 13 * * 1-5", "c": "0 17 * * 1-5"}
WIDE_CRONS = {"a": "0 1 * * 1-5", "b": "0 9 * * 1-5", "c": "0 17 * * 1-5"}
WEEKLY_CRON = "0 10 * * 6"
WED_0900_ET = datetime(2026, 11, 18, 14, 0, tzinfo=UTC)  # a Wednesday with no holiday, 09:00 EST
ALL_JOB_FUNCTIONS = ("news_ingest", "news_score_articles", "news_corroborate", "alpaca_live_poller",
                     "news_aggregate", "news_label_outcomes", "news_accuracy_eval")


def _app_functions():
    tree = ast.parse(MODAL_APP.read_text())
    out = {}
    for node in tree.body:
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for dec in node.decorator_list:
            if isinstance(dec, ast.Call) and isinstance(dec.func, ast.Attribute) and dec.func.attr == "function":
                out[node.name] = {"node": node, "kw": {k.arg: k.value for k in dec.keywords}}
    return out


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


def _load(monkeypatch, name, **env):
    for key, value in env.items():
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)
    spec = importlib.util.spec_from_file_location(name, MODAL_APP)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# ── what is scheduled ────────────────────────────────────────────────────────────────────────────────


def test_the_scheduled_functions_are_three_batch_slots_and_the_weekly_eval():
    functions = _app_functions()
    scheduled = {name for name, f in functions.items() if "schedule" in f["kw"]}
    assert scheduled == {"batch_slot_a", "batch_slot_b", "batch_slot_c", "weekly_accuracy_eval"}
    assert "tick" not in functions
    for role in ("a", "b", "c"):  # each slot's cron comes from the selected profile, via the opt-in helper
        schedule = functions[f"batch_slot_{role}"]["kw"]["schedule"]
        assert ast.unparse(schedule) == f"_et_cron(_profile_cron('{role}'))"
    assert ast.unparse(functions["weekly_accuracy_eval"]["kw"]["schedule"]) == f"_et_cron('{WEEKLY_CRON}')"


def test_the_default_profile_is_the_live_schedule(monkeypatch):
    assert nc.DEFAULT_BATCH_PROFILE == "current"
    assert nc.BATCH_PROFILE_CRONS["current"] == LIVE_CRONS
    module = _load(monkeypatch, "nwf5_default_profile", NWF5_BATCH_PROFILE=None, NWF5_DISPATCH_ENABLED="1")
    assert module.BATCH_PROFILE == "current"
    assert {r: module._profile_cron(r) for r in "abc"} == LIVE_CRONS


def test_the_wide_profile_is_prepared_but_only_selected_at_deploy_time(monkeypatch):
    assert nc.BATCH_PROFILE_CRONS["wide"] == WIDE_CRONS
    module = _load(monkeypatch, "nwf5_wide_profile", NWF5_BATCH_PROFILE="wide", NWF5_DISPATCH_ENABLED="1")
    assert {r: module._profile_cron(r) for r in "abc"} == WIDE_CRONS
    assert modal_app.BATCH_PROFILE == "current"  # selecting it elsewhere did not move the loaded module


def test_an_unknown_profile_fails_the_deploy_not_a_batch(monkeypatch):
    with pytest.raises(ValueError):
        _load(monkeypatch, "nwf5_bad_profile", NWF5_BATCH_PROFILE="every-minute", NWF5_DISPATCH_ENABLED="1")


def test_a_malformed_closure_date_fails_the_deploy_not_a_batch(monkeypatch):
    with pytest.raises(ValueError):
        _load(monkeypatch, "nwf5_bad_closed", NWF5_CLOSED_DATES="2026-13-45", NWF5_DISPATCH_ENABLED="1")


def test_without_the_opt_in_no_function_carries_a_schedule(monkeypatch):
    module = _load(monkeypatch, "nwf5_not_opted_in", NWF5_DISPATCH_ENABLED=None)
    assert module._et_cron("0 9 * * 1-5") is None


@pytest.mark.parametrize("profile", ["current", "wide"])
def test_a_profile_fires_three_times_per_weekday_and_never_on_weekends_in_2026(profile):
    specs = list(nc.BATCH_PROFILE_CRONS[profile].values())
    wall_clock = {"current": [(9, 0), (13, 0), (17, 0)], "wide": [(1, 0), (9, 0), (17, 0)]}[profile]
    fires: dict = {}
    start = datetime(2026, 1, 1, tzinfo=NY)
    for minute in range(365 * 24 * 60):
        local = start + timedelta(minutes=minute)
        hits = [spec for spec in specs if _cron_matches(spec, local)]
        if hits:
            fires.setdefault(local.date(), []).append((local.hour, local.minute, len(hits)))
    assert not [d for d in fires if d.weekday() >= 5]
    assert len(fires) == 261
    assert all(day == [(h, m, 1) for h, m in wall_clock] for day in fires.values())  # no minute scheduler


def test_slots_keep_their_et_wall_clock_across_both_2026_dst_changes():
    before = datetime(2026, 3, 9, 9, 0, tzinfo=NY)   # Monday after spring-forward (2026-03-08)
    after = datetime(2026, 11, 2, 9, 0, tzinfo=NY)   # Monday after fall-back (2026-11-01)
    assert before.astimezone(UTC).hour == 13 and after.astimezone(UTC).hour == 14
    assert _cron_matches("0 9 * * 1-5", before) and _cron_matches("0 9 * * 1-5", after)
    assert not _cron_matches("0 9 * * 1-5", before.replace(hour=8))


def test_the_wide_profile_spaces_slots_eight_hours_apart():
    def gaps(crons):
        hours = sorted(int(spec.split()[1]) for spec in crons.values())
        return [b - a for a, b in zip(hours, hours[1:])] + [24 - hours[-1] + hours[0]]

    assert max(gaps(WIDE_CRONS)) == 8 and min(gaps(WIDE_CRONS)) == 8
    assert min(gaps(LIVE_CRONS)) == 4  # the 4-hour spacing the owner wanted widened


# ── what each slot runs, and the static guarantee that it fits ───────────────────────────────────────


def test_every_profile_keeps_every_stage():
    needed = {"ingest", "score", "corroborate", "price_snapshot", "preview_aggregate", "final_aggregate", "label"}
    for profile, slots in nc.BATCH_PROFILE_STEPS.items():
        assert needed <= {step for steps in slots.values() for step in steps}, profile


def test_the_current_profile_runs_exactly_what_was_live():
    steps = nc.BATCH_PROFILE_STEPS["current"]
    intake = ["ingest", "score", "corroborate"]
    assert steps["a"] == tuple(intake + ["price_snapshot", "recover_prev_final", "preview_aggregate"])
    assert steps["b"] == tuple(intake + ["price_snapshot"])
    assert steps["c"] == tuple(intake + ["price_snapshot", "final_aggregate", "label"])


def test_every_step_has_a_cap_and_a_launcher():
    launchers = modal_app._launchers()
    for profile, slots in nc.BATCH_PROFILE_STEPS.items():
        for role, names in slots.items():
            for name in names:
                assert name in modal_app.STEP_CAPS and name in launchers, (profile, role, name)


def test_the_step_caps_of_every_slot_fit_inside_the_budget_with_the_reserve():
    """A static bound that does not depend on any runtime behavior: even if every step ran to its cap."""
    overhead = modal_app.BATCH_CANCEL_RESERVE_SECONDS + modal_app.BATCH_STARTUP_ALLOWANCE_SECONDS
    for profile, slots in nc.BATCH_PROFILE_STEPS.items():
        for role, names in slots.items():
            total = sum(modal_app.STEP_CAPS[n] for n in names)
            assert total + overhead <= modal_app.BATCH_BUDGET_SECONDS, (profile, role, total)


def test_the_budget_is_the_owner_limit_and_is_the_coordinators_platform_timeout():
    assert modal_app.BATCH_BUDGET_SECONDS == 2700
    functions = _app_functions()
    for role in "abc":
        assert ast.unparse(functions[f"batch_slot_{role}"]["kw"]["timeout"]) == "BATCH_BUDGET_SECONDS"
    assert modal_app.WEEKLY_EVAL_BUDGET_SECONDS <= 420


def test_an_orphaned_child_is_still_bounded_by_its_own_platform_timeout():
    """If the coordinator died, a child's static timeout is the last backstop: it must be cap + a small margin."""
    for name, f in _app_functions().items():
        timeout = f["kw"].get("timeout")
        if name in {"batch_slot_a", "batch_slot_b", "batch_slot_c", "weekly_accuracy_eval", "smoke", "dispatch_status"}:
            continue
        assert timeout is not None, name
    assert max(modal_app.STEP_CAPS.values()) + modal_app.CHILD_STATIC_MARGIN_SECONDS <= 330


def test_no_warm_containers_and_no_retries_anywhere():
    for name, f in _app_functions().items():
        assert "min_containers" not in f["kw"] and "buffer_containers" not in f["kw"], name
        window = f["kw"].get("scaledown_window")
        if window is not None:
            assert window.value <= 30, name
        if name in {"batch_slot_a", "batch_slot_b", "batch_slot_c", "weekly_accuracy_eval"}:
            assert f["kw"]["retries"].value == 0 and f["kw"]["max_containers"].value == 1, name


def test_weekly_eval_references_only_the_evaluation_step():
    node = _app_functions()["weekly_accuracy_eval"]["node"]
    body = [n for statement in node.body[1:] for n in ast.walk(statement)]  # skip the docstring; the decorator is not the body
    literals = {n.value for n in body if isinstance(n, ast.Constant) and isinstance(n.value, str)}
    names = {n.id for n in body if isinstance(n, ast.Name)}
    assert literals == {"evaluation", "weekly", "slot"}
    assert not names & set(ALL_JOB_FUNCTIONS)  # it goes through the launcher table, by the name "evaluation"


# ── what the slots do (fake children) ────────────────────────────────────────────────────────────────


def _go(monkeypatch, role, now=WED_0900_ET, behaviors=None, enabled="1"):
    registry = Registry(behaviors or {}).install(monkeypatch, modal_app)
    if enabled is None:
        monkeypatch.delenv("NWF5_DISPATCH_ENABLED", raising=False)
    else:
        monkeypatch.setenv("NWF5_DISPATCH_ENABLED", enabled)
    monkeypatch.setattr(modal_app, "_utcnow", lambda: now)
    return asyncio.run(modal_app._batch_start(role)), registry


def _aggregate_calls(registry):
    return [c.args for c in registry.calls if c.job == "news_aggregate"]


def test_slot_a_runs_its_steps_in_order_ending_with_a_preview_only(monkeypatch):
    result, registry = _go(monkeypatch, "a")
    assert result["status"] == "complete"
    assert registry.names() == ["news_ingest", "news_score_articles", "news_corroborate", "alpaca_live_poller",
                                "news_aggregate", "news_aggregate"]
    recover, preview = _aggregate_calls(registry)
    assert recover[:4] == ("2026-11-17", False, False, True)   # the previous session's final, if it is missing
    assert preview[:4] == (None, True, False, True)             # preview, not force, batch mode


def test_slot_b_runs_intake_only(monkeypatch):
    result, registry = _go(monkeypatch, "b")
    assert registry.names() == ["news_ingest", "news_score_articles", "news_corroborate", "alpaca_live_poller"]


def test_slot_c_final_is_the_only_final_writer_and_is_followed_by_labels(monkeypatch):
    result, registry = _go(monkeypatch, "c")
    assert registry.names()[-2:] == ["news_aggregate", "news_label_outcomes"]
    assert [a[:4] for a in _aggregate_calls(registry)] == [(None, False, False, True)]
    score = next(c.args for c in registry.calls if c.job == "news_score_articles")
    assert score[:2] == (None, False)  # no finalize_batch: no second final is spawned


def test_the_preview_slot_never_writes_a_final(monkeypatch):
    _, registry = _go(monkeypatch, "a")
    previews = [a for a in _aggregate_calls(registry) if a[0] is None]
    assert previews and all(a[1] is True for a in previews)


def test_recovery_targets_the_previous_trading_day_across_weekends_and_holidays(monkeypatch):
    monday = datetime(2026, 11, 23, 14, 0, tzinfo=UTC)         # Monday: the previous session is Friday
    _, registry = _go(monkeypatch, "a", now=monday)
    assert _aggregate_calls(registry)[0][0] == "2026-11-20"
    after_thanksgiving = datetime(2026, 11, 27, 14, 0, tzinfo=UTC)  # Friday after Thanksgiving: Wednesday
    _, registry = _go(monkeypatch, "a", now=after_thanksgiving)
    assert _aggregate_calls(registry)[0][0] == "2026-11-25"


@pytest.mark.parametrize("now, role", [
    (datetime(2026, 12, 25, 14, 0, tzinfo=UTC), "a"),   # Christmas, a Friday
    (datetime(2026, 11, 21, 22, 0, tzinfo=UTC), "c"),   # a Saturday
])
def test_holiday_and_weekend_start_nothing(monkeypatch, now, role):
    result, registry = _go(monkeypatch, role, now=now)
    assert result == {"slot": role, "status": "skipped_non_trading_day"}
    assert registry.calls == []


def test_a_deploy_time_closure_date_starts_nothing(monkeypatch):
    monkeypatch.setenv("NWF5_CLOSED_DATES", "2026-11-18")  # an unscheduled closure the calendar cannot know
    result, registry = _go(monkeypatch, "b")
    assert result["status"] == "skipped_non_trading_day" and registry.calls == []


def test_gate_off_starts_nothing(monkeypatch):
    result, registry = _go(monkeypatch, "a", enabled=None)
    assert result == {"slot": "a", "status": "disabled"} and registry.calls == []


def test_year_without_a_holiday_rule_fails_closed(monkeypatch):
    registry = Registry().install(monkeypatch, modal_app)
    monkeypatch.setenv("NWF5_DISPATCH_ENABLED", "1")
    monkeypatch.setattr(modal_app, "_utcnow", lambda: datetime(2100, 1, 4, 14, 0, tzinfo=UTC))
    with pytest.raises(ValueError):
        asyncio.run(modal_app._batch_start("a"))
    assert registry.calls == []


def test_unknown_slot_is_rejected():
    with pytest.raises(ValueError):
        modal_app._batch_plan("z")


# ── the aggregate write path ─────────────────────────────────────────────────────────────────────────


class _FakeTransaction:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


class _FakeConn:
    def __init__(self, unscored=0, per_ticker=()):
        self.upserts = []
        self.sql = []
        self._unscored = unscored
        self._per_ticker = list(per_ticker)

    async def fetch(self, sql, *args):
        self.sql.append(sql)
        if "GROUP BY s.ticker" in sql and "NOT EXISTS" in sql:
            return self._per_ticker
        return []

    async def fetchval(self, sql, *args):
        self.sql.append(sql)
        if "MIN(created_at)" in sql or "LIMIT 1" in sql:
            return None  # empty archive (no history) / no final row exists yet
        return self._unscored

    def transaction(self, **kwargs):
        return _FakeTransaction()

    async def executemany(self, sql, rows):
        self.sql.append(sql)
        self.upserts.extend(rows)

    async def close(self):
        pass


def _run_aggregate(monkeypatch, preview, force=False, conn=None, universe=("AAPL",)):
    import news_io
    conn = conn or _FakeConn()

    async def connect():
        return conn

    async def load_universe(_conn):
        return {t: {} for t in universe}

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


def test_a_preview_marks_each_ticker_row_with_its_own_unscored_count(monkeypatch):
    conn = _FakeConn(unscored=3, per_ticker=[{"ticker": "AAPL", "n": 3}])
    result, conn = _run_aggregate(monkeypatch, preview=True, conn=conn, universe=("AAPL", "MSFT"))
    import json
    components = {row[0]: json.loads(row[11]) for row in conn.upserts}
    assert components["AAPL"]["unscored_articles"] == 3
    assert "unscored_articles" not in components["MSFT"]
    assert result["tickers_incomplete"] == 1 and result["unscored_articles_in_window"] == 3


def test_a_final_with_unscored_articles_is_deferred_and_writes_nothing(monkeypatch):
    conn = _FakeConn(unscored=2)
    result, conn = _run_aggregate(monkeypatch, preview=False, conn=conn)
    assert "deferred" in result and conn.upserts == []


# ── capacity at three runs a day ─────────────────────────────────────────────────────────────────────


def test_ingest_capacity_at_three_runs_a_day_covers_the_documented_arrival_rate():
    """Arrivals are about 1-3k a day (design doc §5). Ingest reads oldest-first from a cursor, so a run that
    takes fewer than arrive makes the backlog grow without bound. At 150 a run, three runs took 450."""
    import news_io
    arrivals_upper_bound = 3000
    assert 3 * modal_app.INGEST_MAX_ARTICLES >= arrivals_upper_bound
    assert modal_app.INGEST_MAX_PAGES * news_io.NEWS_PAGE_LIMIT >= modal_app.INGEST_MAX_ARTICLES


def test_scoring_backlog_limit_covers_a_days_matched_articles():
    assert modal_app.SCORE_BACKLOG_LIMIT >= 800
