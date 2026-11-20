"""Dispatch settings come from the deployed environment in one place, and the batch plan ignores the batch flag.

_batch_start is the only dispatch decision point; dispatch_status only reports the deployed flags.
The batch steps always request batch mode, so NEWS_BATCH_SCORING can't split a slot's behavior.
"""
import ast
import asyncio
import sys
import types
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import modal_app  # noqa: E402

SRC = (Path(__file__).resolve().parents[1] / "modal_app.py").read_text()
WED_0900_ET = datetime(2026, 11, 18, 14, 0, tzinfo=timezone.utc)
WED_1300_ET = datetime(2026, 11, 18, 18, 0, tzinfo=timezone.utc)
WED_1700_ET = datetime(2026, 11, 18, 22, 0, tzinfo=timezone.utc)
JOB_NAMES = ("news_ingest", "news_score_articles", "news_corroborate", "alpaca_live_poller",
             "news_aggregate", "news_label_outcomes")


def _environ_reads(tree, key):
    return [n for n in ast.walk(tree) if isinstance(n, ast.Call)
            and isinstance(n.func, ast.Attribute) and n.func.attr == "get"
            and isinstance(n.func.value, ast.Attribute) and n.func.value.attr == "environ"
            and n.args and isinstance(n.args[0], ast.Constant) and n.args[0].value == key]


def _function(tree, name):
    return next(f for f in ast.walk(tree) if isinstance(f, (ast.FunctionDef, ast.AsyncFunctionDef)) and f.name == name)


def test_batch_flag_is_read_only_in_dispatch_status():
    tree = ast.parse(SRC)
    reads = _environ_reads(tree, "NEWS_BATCH_SCORING")
    assert len(reads) == 1
    assert any(n is reads[0] for n in ast.walk(_function(tree, "dispatch_status")))


def test_dispatch_gate_is_read_in_batch_start_and_status_only():
    tree = ast.parse(SRC)
    reads = _environ_reads(tree, "NWF5_DISPATCH_ENABLED")
    assert len(reads) == 2  # one dispatch read, one read-only status report
    assert sum(any(n is read for n in ast.walk(_function(tree, name)))
               for read in reads for name in ("_batch_start", "dispatch_status")) == 2


def test_deployed_image_enables_dispatch_and_batch_mode():
    # Staged decision, flagged in the handoff: this image opts into dispatch. Change both together.
    tree = ast.parse(SRC)
    assignment = next(n for n in tree.body if isinstance(n, ast.Assign)
                      and any(isinstance(t, ast.Name) and t.id == "DISPATCH_ENV" for t in n.targets))
    values = {key.value: value.value for key, value in zip(assignment.value.keys, assignment.value.values)}
    assert values == {"NWF5_DISPATCH_ENABLED": "1", "NEWS_BATCH_SCORING": "1"}
    image = next(n for n in tree.body if isinstance(n, ast.Assign)
                 and any(isinstance(t, ast.Name) and t.id == "image" for t in n.targets))
    assert any(isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == "env"
               and isinstance(n.args[0], ast.Name) and n.args[0].id == "DISPATCH_ENV"
               for n in ast.walk(image.value))


class _Remote:
    def __init__(self, name, calls):
        self.remote = types.SimpleNamespace(aio=lambda *args: _record(calls, name, args))


async def _record(calls, name, args):
    calls.append((name, args))
    return {"job": name}


def _run(monkeypatch, *, env, batch_env, now, slot):
    calls: list = []
    for name in JOB_NAMES:
        monkeypatch.setattr(modal_app, name, _Remote(name, calls))
    monkeypatch.setattr(modal_app, "_utcnow", lambda: now)
    if env is None:
        monkeypatch.delenv("NWF5_DISPATCH_ENABLED", raising=False)
    else:
        monkeypatch.setenv("NWF5_DISPATCH_ENABLED", env)
    if batch_env is None:
        monkeypatch.delenv("NEWS_BATCH_SCORING", raising=False)
    else:
        monkeypatch.setenv("NEWS_BATCH_SCORING", batch_env)
    return asyncio.run(modal_app._batch_start(slot)), calls


def test_batch_steps_request_batch_mode_whatever_the_batch_flag_says(monkeypatch):
    for batch_env in ("1", "0", "", None):
        _, calls = _run(monkeypatch, env="1", batch_env=batch_env, now=WED_1300_ET, slot="13:00")
        assert ("news_ingest", (True,)) in calls, batch_env
        assert ("news_score_articles", (None, False)) in calls, batch_env
        _, calls = _run(monkeypatch, env="1", batch_env=batch_env, now=WED_1700_ET, slot="17:00")
        assert ("news_aggregate", (None, False, False, True)) in calls, batch_env
        _, calls = _run(monkeypatch, env="1", batch_env=batch_env, now=WED_0900_ET, slot="09:00")
        assert ("news_aggregate", (None, True, False, True)) in calls, batch_env


def test_gate_off_runs_nothing_even_with_the_batch_flag_on(monkeypatch):
    result, calls = _run(monkeypatch, env=None, batch_env="1", now=WED_1700_ET, slot="17:00")
    assert result == {"slot": "17:00", "status": "disabled"}
    assert calls == []


def test_only_the_exact_enabled_value_starts_a_batch(monkeypatch):
    for env in ("", "true", "0"):
        result, calls = _run(monkeypatch, env=env, batch_env="1", now=WED_1300_ET, slot="13:00")
        assert result["status"] == "disabled" and calls == [], env
