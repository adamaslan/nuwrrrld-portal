"""Seat runner: bounded attempts, per-attempt timeout, fail-fast on 401/402/404."""
import json
import math
import time
import uuid
from dataclasses import dataclass

MAX_ATTEMPTS_CAP = 5
FAIL_FAST = {401, 402, 404}
RETRYABLE = {429} | set(range(500, 600))
RESULT_KEYS = {"stance", "conviction"}
STANCES = {"long", "short", "neutral"}


def _positive_finite(name, v):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v <= 0:
        raise ValueError(f"{name} must be a finite number > 0")


@dataclass(frozen=True)
class RunConfig:
    per_attempt_timeout: float
    max_attempts: int
    total_ceiling: float

    def __post_init__(self):
        n = self.max_attempts
        if not isinstance(n, int) or isinstance(n, bool) or not 1 <= n <= MAX_ATTEMPTS_CAP:
            raise ValueError(f"max_attempts must be an int in 1..{MAX_ATTEMPTS_CAP}")
        _positive_finite("per_attempt_timeout", self.per_attempt_timeout)
        _positive_finite("total_ceiling", self.total_ceiling)
        if n * self.per_attempt_timeout > self.total_ceiling:
            raise ValueError("max_attempts * per_attempt_timeout exceeds total_ceiling")


class SeatFailed(Exception):
    def __init__(self, reason, attempts):
        super().__init__(f"{reason} after {attempts} attempt(s)")
        self.reason = reason
        self.attempts = attempts


def _reject_constant(token):
    raise ValueError(f"non-finite JSON constant {token}")


def _parse(reply):
    """Return a validated result dict, or None when the reply is empty, reasoning-only,
    malformed, or outside the output schema (exact keys, known stance, conviction in [0, 1])."""
    if not isinstance(reply.content, str) or not reply.content.strip():
        return None
    try:
        data = json.loads(reply.content, parse_constant=_reject_constant)
    except (ValueError, RecursionError):  # deeply nested content must not crash the run
        return None
    if not isinstance(data, dict) or set(data) != RESULT_KEYS:
        return None
    stance, conviction = data["stance"], data["conviction"]
    if not isinstance(stance, str) or stance not in STANCES:
        return None
    if isinstance(conviction, bool) or not isinstance(conviction, (int, float)):
        return None
    if not math.isfinite(conviction) or not 0.0 <= conviction <= 1.0:
        return None
    return {"stance": stance, "conviction": float(conviction)}


def run_seat(request, transport, cfg, state, *, after_model_callback=None,
             clock=time.monotonic, run_id=None):
    from .transport import TransportTimeout

    # One key per run: stable across every retry of this run, unique across runs,
    # so a provider-side dedupe can never hand a new run an old run's answer.
    key = f"seat:{request.seat}:run:{run_id or uuid.uuid4().hex}"
    deadline = clock() + cfg.total_ceiling
    attempt = 0
    for attempt in range(1, cfg.max_attempts + 1):  # finite bound
        remaining = deadline - clock()
        if remaining <= 0:
            raise SeatFailed("deadline_exceeded", attempt - 1)
        timeout = min(cfg.per_attempt_timeout, remaining)
        started = clock()
        try:
            reply = transport.send(request, timeout=timeout, idempotency_key=key, attempt_id=attempt)
        except TransportTimeout:
            continue  # Cancelled is deliberately not caught: it propagates
        # Fence: a reply that came back after this attempt's timeout, or that belongs
        # to another request or an earlier attempt, is discarded before anything sees it.
        if clock() - started > timeout:
            continue
        if reply.request_key != key or reply.attempt_id != attempt:
            continue
        if after_model_callback is not None:
            after_model_callback(reply)
        if reply.status in FAIL_FAST:
            raise SeatFailed(f"http_{reply.status}", attempt)
        if reply.status == 200:
            result = _parse(reply)
            if result is not None:
                state[f"seat:{request.seat}:result"] = result
                return result
        elif reply.status not in RETRYABLE:
            raise SeatFailed(f"http_{reply.status}", attempt)
    if clock() >= deadline:
        raise SeatFailed("deadline_exceeded", attempt)
    raise SeatFailed("attempts_exhausted", cfg.max_attempts)

