"""Fake provider transport. Scripted outcomes only; never touches the network."""
from dataclasses import dataclass, replace


class TransportTimeout(Exception):
    pass


class Cancelled(Exception):
    pass


@dataclass
class Reply:
    status: int
    content: object = None
    reasoning: str = ""
    # Simulated wall time the reply took, in seconds. A reply slower than the
    # attempt timeout models a late result that arrives after the caller gave up.
    elapsed: float = 0.0
    # Echoed request identity. None means "echo the current call", so plain
    # scripted replies behave like a well-behaved provider.
    request_key: str = None
    attempt_id: int = None


class FakeClock:
    """Monotonic fake clock advanced only by the fake transport."""

    def __init__(self, now=0.0):
        self.now = now

    def __call__(self):
        return self.now


class FakeTransport:
    def __init__(self, script, clock=None):
        self._script = list(script)
        self.clock = clock
        self.calls = 0
        self.timeouts_seen = []
        self.idempotency_keys = []
        self.attempt_ids = []

    def send(self, request, *, timeout, idempotency_key, attempt_id):
        self.calls += 1
        self.timeouts_seen.append(timeout)
        self.idempotency_keys.append(idempotency_key)
        self.attempt_ids.append(attempt_id)
        item = self._script.pop(0)
        if isinstance(item, TransportTimeout):
            self._advance(timeout)
            raise item
        if isinstance(item, Exception):
            raise item
        self._advance(item.elapsed)
        return replace(
            item,
            request_key=idempotency_key if item.request_key is None else item.request_key,
            attempt_id=attempt_id if item.attempt_id is None else item.attempt_id,
        )

    def _advance(self, seconds):
        if self.clock is not None:
            self.clock.now += seconds

