"""Fakes for the batch coordinator tests. No Modal, provider, database or network.

The fake keeps the one Modal semantic these tests depend on: a spawned child runs on its own, and giving up
waiting for it (cancelling `get`) does NOT stop it. Only `cancel(terminate_containers=True)` does. That makes
"no orphan work" a checkable statement: after the coordinator returns, no fake child is still running.

What this cannot show: how real Modal propagates a cancel to a container. That needs a live call, which the
current instructions forbid. The tests therefore pin what the coordinator REQUESTS (a cancel with container
termination on every overrun) and what a child does for itself (stop at its own deadline).
"""

import asyncio
import types

NEVER = "never"  # a child that never returns on its own


class FakeCall:
    """A FunctionCall stand-in. `behavior` is one of:
    ("ok", result) | ("sleep", seconds, result) | ("fail", exception) | ("hang",) |
    ("coop", work_seconds, result): sleeps like real work but stops at the deadline the coordinator passed.
    """

    def __init__(self, job, args, behavior, registry):
        self.job, self.args, self.behavior, self.registry = job, args, behavior, registry
        self.cancelled = False
        self.terminate_containers = None
        self.spawned_at = registry.now()
        self.get = types.SimpleNamespace(aio=self._get)
        self.cancel = types.SimpleNamespace(aio=self._cancel)
        self.task = asyncio.ensure_future(self._work())  # the "container": runs without anyone waiting

    @property
    def deadline_epoch(self):
        return self.args[-1] if self.args and isinstance(self.args[-1], float) else None

    async def _work(self):
        kind = self.behavior[0]
        if kind == "ok":
            return self.behavior[1]
        if kind == "sleep":
            await asyncio.sleep(self.behavior[1])
            return self.behavior[2]
        if kind == "fail":
            raise self.behavior[1]
        if kind == "hang":
            await asyncio.Event().wait()
        if kind == "coop":
            work, result = self.behavior[1], self.behavior[2]
            room = (self.deadline_epoch - self.registry.now()) if self.deadline_epoch else work
            await asyncio.sleep(min(work, max(room, 0)))
            if work > room:
                return {"deadline_exceeded": True, "stage": "work", "job": self.job}
            return result
        raise AssertionError(f"unknown behavior {kind}")

    async def _get(self):
        return await asyncio.shield(self.task)  # abandoning a wait does not cancel the child

    async def _cancel(self, terminate_containers=False):
        self.cancelled = True
        self.terminate_containers = terminate_containers
        self.task.cancel()
        await asyncio.gather(self.task, return_exceptions=True)


class FakeJob:
    """A Modal Function stand-in with both entry styles, so the same fake runs old and new coordinator code."""

    def __init__(self, name, registry):
        self.name, self.registry = name, registry
        self.spawn = types.SimpleNamespace(aio=self._spawn)
        self.remote = types.SimpleNamespace(aio=self._remote)

    async def _spawn(self, *args):
        behavior = self.registry.behavior_for(self.name, args)
        call = FakeCall(self.name, args, behavior, self.registry)
        self.registry.calls.append(call)
        return call

    async def _remote(self, *args):
        call = await self._spawn(*args)
        return await call.get.aio()


class Registry:
    def __init__(self, behaviors=None, now=None):
        import time
        self.calls: list = []
        self._behaviors = behaviors or {}
        self.now = now or time.time

    def behavior_for(self, name, args):
        behavior = self._behaviors.get(name, ("ok", {"job": name}))
        return behavior(args) if callable(behavior) else behavior

    def names(self):
        return [c.job for c in self.calls]

    def alive(self):
        return [c for c in self.calls if not c.task.done()]

    def install(self, monkeypatch, modal_app):
        for name in ("news_ingest", "news_score_articles", "news_corroborate", "alpaca_live_poller",
                     "news_aggregate", "news_label_outcomes", "news_accuracy_eval"):
            monkeypatch.setattr(modal_app, name, FakeJob(name, self))
        return self


def tiny_budget(monkeypatch, modal_app, budget=6.0, cap=1.0, min_start=0.3, margin=0.1, cancel_wait=1.0):
    """Shrink every budget constant so real-time tests run in a second or two. The logic is the same."""
    monkeypatch.setattr(modal_app, "BATCH_BUDGET_SECONDS", budget, raising=False)
    monkeypatch.setattr(modal_app, "BATCH_CANCEL_RESERVE_SECONDS", 0.0, raising=False)
    monkeypatch.setattr(modal_app, "BATCH_STARTUP_ALLOWANCE_SECONDS", 0.0, raising=False)
    monkeypatch.setattr(modal_app, "CHILD_EXIT_MARGIN_SECONDS", margin, raising=False)
    monkeypatch.setattr(modal_app, "CANCEL_WAIT_SECONDS", cancel_wait, raising=False)
    monkeypatch.setattr(modal_app, "STEP_MIN_START_SECONDS", min_start, raising=False)
    monkeypatch.setattr(modal_app, "STEP_CAPS", {k: cap for k in getattr(modal_app, "STEP_CAPS", {})}, raising=False)


def slot_id(modal_app, role):
    """Slot argument for _batch_start. The pre-budget coordinator took clock strings; this lets the same
    tests run against it, so a fail-before run fails on behavior and not on a renamed argument."""
    return role if hasattr(modal_app, "_run_plan") else {"a": "09:00", "b": "13:00", "c": "17:00"}[role]
