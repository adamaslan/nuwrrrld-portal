"""One wall-clock budget for the whole batch: slow children, timeouts, cancellation, no late start, no orphans.

Each coordinator test runs the real `_batch_start` against fake children (tests/batch_fakes.py) with the
budget constants shrunk to a second or two. The outer `asyncio.wait_for` is what makes the OLD coordinator
fail by hanging on a slow child, not by a changed API; see the fail-before receipt.
"""

import ast
import asyncio
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import modal_app  # noqa: E402
from batch_fakes import Registry, slot_id, tiny_budget  # noqa: E402

WED_0900_ET = datetime(2026, 11, 18, 14, 0, tzinfo=timezone.utc)  # a Wednesday, not a holiday


def _prepare(monkeypatch, behaviors=None, **budget):
    tiny_budget(monkeypatch, modal_app, **budget)
    registry = Registry(behaviors or {}).install(monkeypatch, modal_app)
    monkeypatch.setenv("NWF5_DISPATCH_ENABLED", "1")
    monkeypatch.setattr(modal_app, "_utcnow", lambda: WED_0900_ET)
    return registry


def _run(monkeypatch, behaviors=None, role="b", outer=8.0, **budget):
    registry = _prepare(monkeypatch, behaviors, **budget)
    started = time.time()
    result = asyncio.run(asyncio.wait_for(modal_app._batch_start(slot_id(modal_app, role)), timeout=outer))
    return result, registry, time.time() - started


def test_slow_child_is_cancelled_at_its_window_and_the_batch_returns_inside_the_budget(monkeypatch):
    result, registry, elapsed = _run(monkeypatch, {"news_ingest": ("hang",)}, budget=6.0, cap=1.0)
    ingest = registry.calls[0]
    assert result["timed_out"] == ["ingest"]
    assert ingest.cancelled and ingest.terminate_containers is True
    assert elapsed < 6.0
    assert result["status"] == "incomplete"


def test_no_child_is_left_running_when_the_coordinator_returns(monkeypatch):
    _, registry, _ = _run(monkeypatch, {"news_ingest": ("hang",), "news_corroborate": ("hang",)}, cap=0.6)
    assert registry.alive() == []


def test_cancelling_the_coordinator_cancels_the_child_it_is_waiting_on(monkeypatch):
    registry = _prepare(monkeypatch, {"news_ingest": ("hang",)}, budget=6.0, cap=4.0)

    async def main():
        task = asyncio.ensure_future(modal_app._batch_start(slot_id(modal_app, "b")))
        await asyncio.sleep(0.3)
        assert registry.alive(), "the child should be running"
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await asyncio.wait_for(task, timeout=3.0)
        return registry.alive()

    assert asyncio.run(main()) == []
    assert registry.calls[0].cancelled and registry.calls[0].terminate_containers is True


def test_a_step_that_cannot_finish_inside_the_budget_is_never_started(monkeypatch):
    result, registry, _ = _run(monkeypatch, {"news_ingest": ("sleep", 1.8, {"job": "ingest"})},
                               budget=2.0, cap=5.0, min_start=0.3)
    assert registry.names() == ["news_ingest"]
    assert result["not_started"] == ["score", "corroborate", "price_snapshot"]
    assert all(s.get("reason") == "batch_budget" for s in result["steps"] if s["status"] == "not_started")


def test_the_budget_is_shared_by_every_step_not_given_to_each(monkeypatch):
    slow = ("sleep", 0.9, {"ok": True})
    result, registry, elapsed = _run(
        monkeypatch, {"news_ingest": slow, "news_score_articles": slow, "news_corroborate": slow,
                      "alpaca_live_poller": slow}, budget=2.5, cap=2.0, min_start=0.3)
    assert [s["status"] for s in result["steps"]] == ["ok", "ok", "timeout", "not_started"]
    assert elapsed <= 2.5 + 0.3
    assert registry.alive() == []


def test_a_child_is_told_to_stop_before_the_coordinator_cancels_it(monkeypatch):
    _, registry, _ = _run(monkeypatch, cap=1.0, margin=0.1)
    for call in registry.calls:
        assert 0 < call.deadline_epoch - call.spawned_at <= 1.0 - 0.1 + 0.05, call.job


def test_every_child_deadline_is_inside_the_batch_deadline(monkeypatch):
    registry = _prepare(monkeypatch, budget=6.0, cap=5.0)
    entry = time.time()
    asyncio.run(modal_app._batch_start(slot_id(modal_app, "b")))
    assert all(call.deadline_epoch <= entry + 6.0 for call in registry.calls)


def test_a_child_that_stops_itself_at_its_deadline_is_reported_as_such_and_not_cancelled(monkeypatch):
    result, registry, elapsed = _run(monkeypatch, {"news_ingest": ("coop", 10.0, {"job": "ingest"})}, cap=1.0)
    assert result["stopped_at_deadline"] == ["ingest"]
    assert not registry.calls[0].cancelled
    assert elapsed < 3.0
    assert result["status"] == "incomplete"


def test_a_deferred_final_is_reported_deferred_and_labeling_still_runs(monkeypatch):
    result, registry, _ = _run(monkeypatch, {"news_aggregate": ("ok", {"deferred": "3 unscored articles"})}, role="c")
    assert result["deferred"] == ["final_aggregate"]
    assert result["status"] == "incomplete"
    assert "news_label_outcomes" in registry.names()


def test_a_failed_child_is_named_without_its_message_and_later_steps_still_run(monkeypatch):
    result, registry, _ = _run(monkeypatch, {"news_score_articles": ("fail", RuntimeError("provider detail"))})
    assert result["failed"] == ["score"]
    assert "provider detail" not in repr(result)
    assert {"news_corroborate", "alpaca_live_poller"} <= set(registry.names())


def test_a_failed_child_is_not_retried_by_the_coordinator(monkeypatch):
    _, registry, _ = _run(monkeypatch, {"news_score_articles": ("fail", RuntimeError("x"))})
    assert registry.names().count("news_score_articles") == 1


def test_no_function_in_the_app_has_retries():
    tree = ast.parse((Path(modal_app.__file__)).read_text())
    retries = [kw.value.value for n in ast.walk(tree) if isinstance(n, ast.Call)
               for kw in n.keywords if kw.arg == "retries"]
    assert retries and set(retries) == {0}


def test_it_exits_as_soon_as_the_steps_are_done_and_never_pads(monkeypatch):
    result, registry, elapsed = _run(monkeypatch, role="c", budget=30.0, cap=10.0)
    assert result["status"] == "complete"
    assert elapsed < 1.0
    assert registry.alive() == []


def test_weekly_evaluation_runs_under_the_same_budget_rules(monkeypatch):
    registry = _prepare(monkeypatch, {"news_accuracy_eval": ("hang",)}, budget=3.0, cap=0.8)
    plan = [("evaluation", modal_app._launchers()["evaluation"])]
    result = asyncio.run(asyncio.wait_for(modal_app._run_plan(plan, 3.0), timeout=5.0))
    assert result["timed_out"] == ["evaluation"] and registry.alive() == []


# ── the child side: what each job does for itself at its deadline ────────────────────────────────────


def test_bounded_stops_an_async_job_at_its_deadline():
    async def slow():
        await asyncio.sleep(5)
        return {"done": True}

    started = time.time()
    result = asyncio.run(modal_app._bounded(slow(), time.time() + 0.3, "x"))
    assert result["deadline_exceeded"] and time.time() - started < 1.0


def test_bounded_does_not_start_a_job_whose_deadline_has_passed():
    ran = []

    async def job():
        ran.append(1)

    result = asyncio.run(modal_app._bounded(job(), time.time() - 1, "x"))
    assert result["stage"] == "not_started" and ran == []


def test_known_limit_a_blocking_call_is_not_interruptible_by_the_deadline_wrapper():
    """Why every blocking call carries its own timeout, and why the coordinator's terminate-containers
    cancel exists. wait_for cannot fire while the event loop is blocked, so this overruns its 0.2 s deadline."""
    async def blocking():
        time.sleep(0.6)
        return {"done": True}

    started = time.time()
    asyncio.run(modal_app._bounded(blocking(), time.time() + 0.2, "x"))
    assert time.time() - started >= 0.55


def test_seen_many_retry_backoff_stops_at_the_deadline():
    import news_io

    class Client:
        calls = 0

        def batch_get_item(self, RequestItems):
            Client.calls += 1
            return {"Responses": {}, "UnprocessedKeys": RequestItems}  # DynamoDB keeps asking for a retry

    store = news_io.DynamoStore(client=Client())
    started = time.time()
    store.seen_many(["a", "b"], deadline=news_io.Deadline(time.time() + 0.6))
    assert time.time() - started < 1.5
    assert Client.calls <= 3


def test_deadline_sleep_never_outlives_the_deadline():
    import news_io

    deadline = news_io.Deadline(time.time() + 0.2)
    started = time.time()
    assert deadline.sleep(1.1) is False  # Finnhub pacing is 1.1 s
    assert time.time() - started < 0.6
    assert news_io.Deadline(None).remaining() == float("inf")
    assert news_io.Deadline(time.time() - 1).http_timeout(15.0) == 1.0
    assert news_io.Deadline(time.time() + 5).http_timeout(15.0) <= 5.0


# ── never report success for output that is empty, skipped, partial, deferred or an error ───────────────

OUTCOMES = [
    # (step, child summary, expected status)
    ("ingest", {"pages": 3, "fetched": 120, "new": 40, "budget_exhausted": False, "more_pending": False}, "ok"),
    ("ingest", {"pages": 0, "fetched": 0, "new": 0}, "empty"),
    ("ingest", {"skipped": "another news_ingest run holds the lock"}, "skipped"),
    ("ingest", {"pages": 30, "fetched": 1200, "new": 900, "more_pending": True}, "partial"),
    ("ingest", {"pages": 2, "fetched": 100, "budget_exhausted": True}, "partial"),
    ("ingest", {"deadline_exceeded": True, "stage": "fetch"}, "deadline"),
    ("score", {"scored": 250, "llm": "disabled"}, "ok"),
    ("score", {"scored": 0, "final_aggregate_dispatched": False}, "empty"),
    ("score", {"scored": 100, "deadline_exceeded": True, "stage": "inference", "unscored_remaining": 150}, "deadline"),
    ("corroborate", {"tickers": 20, "corroborated": 4, "error": None}, "ok"),
    ("corroborate", {"error": "FINNHUB_API_KEY missing from the environment", "corroborated": 0}, "failed"),
    ("corroborate", {"tickers": 20, "corroborated": 0, "error": "finnhub 429"}, "failed"),
    ("price_snapshot", {"live_set": 90, "snapshots": 88, "changed": 40, "dynamo_written": 40, "dynamo_deferred": 0}, "ok"),
    ("price_snapshot", {"live_set": 90, "snapshots": 88, "changed": 80, "dynamo_written": 60, "dynamo_deferred": 20}, "partial"),
    ("price_snapshot", {"skipped": "empty live set"}, "skipped"),
    ("price_snapshot", {"live_set": 90, "snapshots": 0, "changed": 0}, "empty"),
    ("preview_aggregate", {"session": "2026-11-18", "tickers": 500, "unscored_articles_in_window": 0,
                           "tickers_incomplete": 0}, "ok"),
    ("preview_aggregate", {"session": "2026-11-18", "tickers": 500, "unscored_articles_in_window": 6,
                           "tickers_incomplete": 3}, "partial"),
    ("final_aggregate", {"deferred": "6 unscored articles in window; final not written"}, "deferred"),
    ("final_aggregate", {"skipped": "2026-11-18 is not a trading day"}, "skipped"),
    ("final_aggregate", {"skipped": "final aggregate for 2026-11-18 already exists"}, "skipped"),
    ("recover_prev_final", {"skipped": "final aggregate for 2026-11-17 already exists"}, "ok"),
    ("recover_prev_final", {"deferred": "2 unscored articles in window"}, "deferred"),
    ("recover_prev_final", {"session": "2026-11-17", "tickers": 500, "unscored_articles_in_window": 0}, "ok"),
    ("label", {"labeled": 40, "immature": 3, "no_sip_bars": 0, "bars_not_final": 0}, "ok"),
    ("label", {"labeled": 0, "pending": 0}, "empty"),
    ("label", {"labeled": 10, "immature": 5, "no_sip_bars": 0, "bars_not_final": 2}, "partial"),
    ("label", {"labeled": 0, "error": "no final SPY SIP bars", "bars_not_final": 1}, "failed"),
    ("evaluation", {"computed_on": "2026-11-21", "accuracy_rows": 12}, "ok"),
    ("evaluation", {"skipped": "evaluation for 2026-11-21 already exists"}, "skipped"),
    ("ingest", {}, "empty"),
    ("ingest", None, "empty"),
]


@pytest.mark.parametrize("step, summary, expected", OUTCOMES)
def test_a_child_summary_is_reported_as_what_it_is(step, summary, expected):
    assert modal_app._outcome(step, summary)[0] == expected


def test_a_slot_is_complete_only_when_every_step_did_its_work(monkeypatch):
    clean, _, _ = _run(monkeypatch, role="b")
    assert clean["status"] == "complete"
    for step_job, summary, bucket in [
        ("news_ingest", {"skipped": "another news_ingest run holds the lock"}, "skipped"),
        ("news_corroborate", {"error": "FINNHUB_API_KEY missing from the environment", "corroborated": 0}, "failed"),
        ("news_score_articles", {"scored": 0}, "empty"),
        ("news_ingest", {"fetched": 1200, "more_pending": True}, "partial"),
    ]:
        result, _, _ = _run(monkeypatch, {step_job: ("ok", summary)}, role="b")
        assert result["status"] == "incomplete", summary
        assert result[bucket], (bucket, result)


def test_an_unfinished_step_never_hides_behind_a_complete_status(monkeypatch):
    """Property: whatever one step returns, 'complete' implies every step reported ok."""
    for _step, summary, _expected in OUTCOMES:
        result, _, _ = _run(monkeypatch, {"news_ingest": ("ok", summary)}, role="b", outer=5.0)
        if result["status"] == "complete":
            assert all(s["status"] == "ok" for s in result["steps"]), summary


def test_the_report_carries_a_reason_for_every_step_that_is_not_ok(monkeypatch):
    result, _, _ = _run(monkeypatch, {"news_ingest": ("ok", {"skipped": "another news_ingest run holds the lock"})}, role="b")
    ingest = result["steps"][0]
    assert ingest["status"] == "skipped" and ingest["reason"] == "another news_ingest run holds the lock"
