"""AdkTransport tests: ADK's model layer is replaced by a local fake. No network, no keys, no DB."""
import asyncio
import json

import pytest
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_response import LlmResponse
from google.genai import types

from nuwrrrld.core.council.adk_seat.adk_transport import AdkTransport, openrouter_free_model
from nuwrrrld.core.council.adk_seat.contract import parse_request
from nuwrrrld.core.council.adk_seat.runner import RunConfig, SeatFailed, run_seat
from nuwrrrld.core.council.adk_seat.transport import TransportTimeout

REQ = parse_request({"version": 1, "seat": "adk-seat", "prompt": "rate AAPL"})
GOOD = json.dumps({"stance": "long", "conviction": 0.6})
CFG = RunConfig(per_attempt_timeout=5.0, max_attempts=3, total_ceiling=15.0)


class ScriptedLlm(BaseLlm):
    """Pops one scripted item per call: a str reply, or an Exception to raise."""
    script: list = []
    calls: int = 0
    delay: float = 0.0

    async def generate_content_async(self, llm_request, stream=False):
        self.calls += 1
        if self.delay:
            await asyncio.sleep(self.delay)
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        yield LlmResponse(content=types.Content(role="model", parts=[types.Part(text=item)]))


class ProviderError(Exception):
    def __init__(self, status_code):
        super().__init__(f"provider {status_code}")
        self.status_code = status_code


def transport(script, delay=0.0):
    llm = ScriptedLlm(model="fake", script=list(script), delay=delay)
    return AdkTransport(llm=llm), llm


def send(t, timeout=5.0, key="seat:adk-seat:run:r1", attempt=1):
    return t.send(REQ, timeout=timeout, idempotency_key=key, attempt_id=attempt)


def test_good_reply_becomes_status_200_with_text():
    t, llm = transport([GOOD])
    reply = send(t)
    assert reply.status == 200 and json.loads(reply.content)["stance"] == "long" and llm.calls == 1


def test_runner_accepts_adk_reply_end_to_end():
    t, _ = transport([GOOD])
    assert run_seat(REQ, t, CFG, {}) == {"stance": "long", "conviction": 0.6}


def test_runner_retries_malformed_adk_reply_then_succeeds():
    t, llm = transport(["not json", GOOD])
    assert run_seat(REQ, t, CFG, {})["conviction"] == 0.6 and llm.calls == 2


@pytest.mark.parametrize("status", [401, 402, 404])
def test_provider_fail_fast_statuses_stop_the_runner(status):
    t, llm = transport([ProviderError(status), GOOD])
    with pytest.raises(SeatFailed) as e:
        run_seat(REQ, t, CFG, {})
    assert e.value.reason == f"http_{status}" and llm.calls == 1


def test_provider_429_is_retried():
    t, llm = transport([ProviderError(429), GOOD])
    assert run_seat(REQ, t, CFG, {})["stance"] == "long" and llm.calls == 2


def test_reply_echoes_request_identity_so_the_fence_accepts_it():
    t, _ = transport([GOOD])
    r = send(t, key="seat:adk-seat:run:abc", attempt=2)
    assert r.request_key == "seat:adk-seat:run:abc" and r.attempt_id == 2


def test_error_without_status_maps_to_500():
    t, _ = transport([RuntimeError("boom")])
    assert send(t).status == 500


def test_slow_model_times_out():
    t, _ = transport([GOOD], delay=1.0)
    with pytest.raises(TransportTimeout):
        send(t, timeout=0.05)


def test_callback_text_drops_reasoning_parts():
    class ThoughtLlm(ScriptedLlm):
        async def generate_content_async(self, llm_request, stream=False):
            yield LlmResponse(content=types.Content(role="model", parts=[
                types.Part(text="secret reasoning", thought=True), types.Part(text=GOOD)]))
    reply = send(AdkTransport(llm=ThoughtLlm(model="fake")))
    assert reply.content == GOOD


def test_cannot_run_inside_an_event_loop():
    t, _ = transport([GOOD])

    async def inner():
        send(t)
    with pytest.raises(RuntimeError):
        asyncio.run(inner())


@pytest.mark.parametrize("bad", ["openai/gpt-4o", "meta-llama/llama-3.3-70b-instruct", ":free", "", None, 5])
def test_non_free_model_ids_are_rejected(bad):
    with pytest.raises(ValueError):
        openrouter_free_model(bad)
    if isinstance(bad, str):
        with pytest.raises(ValueError):
            AdkTransport(bad)


def test_free_model_id_gets_openrouter_prefix():
    assert openrouter_free_model("meta-llama/llama-3.3-70b-instruct:free") == "openrouter/meta-llama/llama-3.3-70b-instruct:free"
    assert openrouter_free_model("openrouter/x/y:free") == "openrouter/x/y:free"


def test_constructor_needs_exactly_one_source():
    with pytest.raises(ValueError):
        AdkTransport()
    with pytest.raises(ValueError):
        AdkTransport("a/b:free", llm=ScriptedLlm(model="fake"))


def test_litellm_model_builds_without_network_or_key(monkeypatch):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    t = AdkTransport("meta-llama/llama-3.3-70b-instruct:free")
    assert t._llm.model == "openrouter/meta-llama/llama-3.3-70b-instruct:free"
