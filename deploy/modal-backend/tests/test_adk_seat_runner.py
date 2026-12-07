"""Offline spike tests: local, offline, fake transport. No network, no keys, no DB."""
import json

import pytest

from nuwrrrld.core.council.adk_seat.contract import ContractError, parse_request
from nuwrrrld.core.council.adk_seat.runner import RunConfig, SeatFailed, run_seat
from nuwrrrld.core.council.adk_seat.transport import Cancelled, FakeTransport, Reply, TransportTimeout

REQ = {"version": 1, "seat": "momentum", "prompt": "rate AAPL"}
GOOD = Reply(status=200, content=json.dumps({"stance": "long", "conviction": 0.6}))
CFG = RunConfig(per_attempt_timeout=5.0, max_attempts=3, total_ceiling=15.0)


def run(script, cfg=CFG, state=None, **kw):
    t = FakeTransport(script)
    out = run_seat(parse_request(REQ), t, cfg, state if state is not None else {}, **kw)
    return out, t


def test_contract_rejects_unknown_field_and_bad_version():
    with pytest.raises(ContractError):
        parse_request({**REQ, "tools": ["x"]})
    with pytest.raises(ContractError):
        parse_request({**REQ, "version": 2})
    with pytest.raises(ContractError):
        parse_request({"version": 1, "seat": "a"})


def test_happy_path_single_attempt():
    out, t = run([GOOD])
    assert out["stance"] == "long" and t.calls == 1


@pytest.mark.parametrize("bad", [
    Reply(200, ""),
    Reply(200, None),
    Reply(200, "", reasoning="thinking only"),
    Reply(200, "not json"),
    Reply(200, json.dumps({"stance": "long"})),
])
def test_empty_reasoning_only_malformed_retry_then_succeed(bad):
    out, t = run([bad, GOOD])
    assert out["stance"] == "long" and t.calls == 2


@pytest.mark.parametrize("status", [401, 402, 404])
def test_auth_billing_notfound_fail_fast_no_retry(status):
    with pytest.raises(SeatFailed) as e:
        run([Reply(status, "x"), GOOD])
    assert e.value.reason == f"http_{status}"


@pytest.mark.parametrize("status", [429, 500, 503])
def test_retryable_status_retries(status):
    out, t = run([Reply(status, "x"), GOOD])
    assert t.calls == 2 and out["conviction"] == 0.6


def test_timeout_retries_and_receives_per_attempt_timeout():
    out, t = run([TransportTimeout(), GOOD])
    assert t.calls == 2 and t.timeouts_seen == [5.0, 5.0]


def test_cancellation_propagates_without_retry():
    t = FakeTransport([Cancelled(), GOOD])
    with pytest.raises(Cancelled):
        run_seat(parse_request(REQ), t, CFG, {})
    assert t.calls == 1


def test_attempt_ceiling_is_finite_and_not_multiplied():
    with pytest.raises(SeatFailed) as e:
        run([Reply(500, "x")] * 10)
    assert e.value.reason == "attempts_exhausted" and e.value.attempts == 3


def test_config_rejects_unbounded_or_multiplied_budget():
    for bad in (dict(max_attempts=None), dict(max_attempts=0), dict(max_attempts=100)):
        with pytest.raises(ValueError):
            RunConfig(**{**dict(per_attempt_timeout=5.0, total_ceiling=15.0, max_attempts=3), **bad})
    with pytest.raises(ValueError):  # 3 * 5 = 15 > 10
        RunConfig(per_attempt_timeout=5.0, max_attempts=3, total_ceiling=10.0)


def test_duplicate_retry_reuses_idempotency_key_and_never_after_success():
    out, t = run([Reply(500, "x"), GOOD, GOOD])
    assert len(set(t.idempotency_keys)) == 1 and t.calls == 2


def test_state_keys_are_per_seat():
    state = {}
    run([GOOD], state=state)
    other = parse_request({**REQ, "seat": "value"})
    run_seat(other, FakeTransport([GOOD]), CFG, state)
    assert {"seat:momentum:result", "seat:value:result"} <= set(state)
    assert not any(not k.startswith("seat:") for k in state)


def test_after_model_callback_singular_only():
    seen = []
    out, _ = run([GOOD], after_model_callback=lambda r: seen.append(r.status))
    assert seen == [200]
    with pytest.raises(TypeError):
        run([GOOD], after_model_callbacks=[lambda r: None])


# --- ws24-05 regressions (PR136 review): each failed on 2527d8a, passes after the fix ---
import math

BASE = dict(per_attempt_timeout=5.0, max_attempts=3, total_ceiling=15.0)


@pytest.mark.parametrize("bad", [
    dict(per_attempt_timeout=float("nan")),
    dict(per_attempt_timeout=-1.0),
    dict(per_attempt_timeout=0),
    dict(per_attempt_timeout=True),
    dict(per_attempt_timeout=float("inf"), total_ceiling=float("inf")),
    dict(total_ceiling=float("nan")),
    dict(total_ceiling=float("inf")),
])
def test_config_rejects_non_finite_or_non_positive_durations(bad):
    with pytest.raises(ValueError):
        RunConfig(**{**BASE, **bad})


@pytest.mark.parametrize("payload", [
    {"stance": 7, "conviction": 0.5},
    {"stance": "moon", "conviction": 0.5},
    {"stance": "long", "conviction": "high"},
    {"stance": "long", "conviction": True},
    {"stance": "long", "conviction": 1.5},
    {"stance": "long", "conviction": -0.1},
    {"stance": "long", "conviction": 0.5, "tool_call": "rm -rf"},
])
def test_output_schema_rejects_bad_values_and_never_stores_them(payload):
    state = {}
    with pytest.raises(SeatFailed) as e:
        run([Reply(200, json.dumps(payload))] * 3, state=state)
    assert e.value.reason == "attempts_exhausted" and state == {}


def test_output_rejects_nan_conviction():
    state = {}
    with pytest.raises(SeatFailed):
        run([Reply(200, '{"stance": "long", "conviction": NaN}')] * 3, state=state)
    assert state == {}


def test_late_reply_after_attempt_timeout_is_fenced_off():
    from nuwrrrld.core.council.adk_seat.transport import FakeClock
    clock = FakeClock()
    late = Reply(200, json.dumps({"stance": "short", "conviction": 0.9}), elapsed=6.0)
    t = FakeTransport([late, GOOD], clock=clock)
    seen, state = [], {}
    out = run_seat(parse_request(REQ), t, CFG, state, clock=clock,
                   after_model_callback=lambda r: seen.append(r.status))
    assert out["stance"] == "long" and t.calls == 2
    assert seen == [200]  # callback never saw the late reply
    assert state["seat:momentum:result"]["stance"] == "long"


def test_stale_reply_from_earlier_attempt_is_rejected():
    stale = Reply(200, json.dumps({"stance": "short", "conviction": 0.9}), attempt_id=1)
    out, t = run([TransportTimeout(), stale, GOOD])
    assert out["stance"] == "long" and t.calls == 3


def test_total_ceiling_is_enforced_at_runtime():
    # A transport that overruns its timeout (7s against 5s) eats the shared budget.
    # The runner must clip the next attempt's timeout to what is left, then stop.
    from nuwrrrld.core.council.adk_seat.transport import FakeClock
    clock = FakeClock()
    overrun = Reply(200, json.dumps({"stance": "long", "conviction": 0.6}), elapsed=7.0)
    t = FakeTransport([overrun, overrun, overrun, GOOD], clock=clock)
    state = {}
    with pytest.raises(SeatFailed) as e:
        run_seat(parse_request(REQ), t, CFG, state, clock=clock)
    assert e.value.reason == "deadline_exceeded"
    assert t.timeouts_seen == [5.0, 5.0, 1.0]  # third attempt clipped to 15 - 14
    assert state == {}  # every overrun reply was fenced off


def test_idempotency_key_stable_across_retries_but_unique_per_run():
    _, t1 = run([Reply(500, "x"), GOOD])
    _, t2 = run([GOOD])
    assert len(set(t1.idempotency_keys)) == 1
    assert t1.idempotency_keys[0] != t2.idempotency_keys[0]


def test_reply_for_another_request_is_rejected():
    foreign = Reply(200, json.dumps({"stance": "short", "conviction": 0.9}), request_key="other-run")
    out, t = run([foreign, GOOD])
    assert out["stance"] == "long" and t.calls == 2


@pytest.mark.parametrize("seat", ["a:result", "x" * 65, "has space", "../etc"])
def test_seat_identity_must_be_a_safe_token(seat):
    with pytest.raises(ContractError):
        parse_request({**REQ, "seat": seat})


def test_deeply_nested_reply_is_malformed_not_a_crash():
    # T3 review (reviewer A): json.loads raises RecursionError, not ValueError.
    state = {}
    out, t = run([Reply(200, "[" * 100000), GOOD], state=state)
    assert out["stance"] == "long" and t.calls == 2



def test_oversized_integer_conviction_is_rejected_then_retried():
    oversized = '{"stance":"long","conviction":' + '1' + '0' * 400 + '}'
    out, transport = run([Reply(200, oversized), GOOD])
    assert out == {"stance": "long", "conviction": 0.6}
    assert transport.calls == 2
