"""Real ADK transport behind the seat runner's transport interface (Phase 2).

One ADK LlmAgent runs inside a single-node Workflow (a finite graph, no loop), with the model
reached through LiteLlm -> OpenRouter. Only OpenRouter free-tier model ids (suffix ":free") are
accepted. Nothing here is registered as a council seat and nothing writes to a database.

The seat runner owns retries, timeouts and result validation. This class only turns one ADK
run into one `Reply`, so the runner's fences and fail-fast rules apply unchanged.
"""
from __future__ import annotations

import asyncio
import uuid

from .transport import Reply, TransportTimeout

FREE_SUFFIX = ":free"
APP_NAME = "nuwrrrld_adk_seat"
INSTRUCTION = (
    "You are one seat on an investment council. Reply with JSON only, with exactly the keys "
    '"stance" (long, short or neutral) and "conviction" (a number from 0 to 1).'
)


def openrouter_free_model(model_id: str) -> str:
    """Return the LiteLLM model string for a free OpenRouter model, or raise ValueError."""
    if not isinstance(model_id, str) or not model_id.endswith(FREE_SUFFIX) or len(model_id) <= len(FREE_SUFFIX):
        raise ValueError(f"model must be an OpenRouter free model id ending in {FREE_SUFFIX!r}")
    return model_id if model_id.startswith("openrouter/") else f"openrouter/{model_id}"


def _status_of(exc: BaseException) -> int:
    """HTTP status carried by a provider error (LiteLLM errors have `status_code`), else 500."""
    code = getattr(exc, "status_code", None)
    return code if isinstance(code, int) and not isinstance(code, bool) and 100 <= code <= 599 else 500


class AdkTransport:
    """`send(request, *, timeout, idempotency_key, attempt_id) -> Reply`, same as the fake."""

    def __init__(self, model_id: str | None = None, *, llm=None):
        """Pass `model_id` (free OpenRouter id) for real use, or `llm` (an ADK BaseLlm) in tests."""
        if (model_id is None) == (llm is None):
            raise ValueError("pass exactly one of model_id or llm")
        if model_id is not None:
            from google.adk.models.lite_llm import LiteLlm  # lazy: import cost and optional dep
            llm = LiteLlm(model=openrouter_free_model(model_id))
        self._llm = llm

    def send(self, request, *, timeout, idempotency_key, attempt_id) -> Reply:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            pass
        else:
            raise RuntimeError("AdkTransport.send is synchronous; call it from a worker thread, not an event loop")
        try:
            return asyncio.run(asyncio.wait_for(self._run(request, idempotency_key, attempt_id), timeout))
        except asyncio.TimeoutError:
            raise TransportTimeout() from None

    async def _run(self, request, idempotency_key, attempt_id) -> Reply:
        from google.adk import Workflow
        from google.adk.agents import LlmAgent
        from google.adk.runners import InMemoryRunner
        from google.adk.workflow import START
        from google.genai import types

        seen = {"text": None}

        def after_model_callback(callback_context, llm_response):  # singular callback (F4)
            content = getattr(llm_response, "content", None)
            parts = getattr(content, "parts", None) or []
            seen["text"] = "".join(p.text for p in parts if getattr(p, "text", None) and not getattr(p, "thought", False))
            return None

        agent = LlmAgent(
            name=f"seat_{request.seat.replace('-', '_')}",
            model=self._llm,
            instruction=INSTRUCTION,
            after_model_callback=after_model_callback,
        )
        runner = InMemoryRunner(node=Workflow(name="seat_workflow", edges=[(START, agent)]), app_name=APP_NAME)
        user_id = "seat"
        session = await runner.session_service.create_session(
            app_name=APP_NAME, user_id=user_id, session_id=uuid.uuid4().hex)
        message = types.Content(role="user", parts=[types.Part(text=request.prompt)])
        try:
            async for _ in runner.run_async(user_id=user_id, session_id=session.id, new_message=message):
                pass
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # provider or ADK error: report its status, let the runner decide
            return Reply(status=_status_of(exc), content=None,
                         request_key=idempotency_key, attempt_id=attempt_id)
        return Reply(status=200, content=seen["text"] if seen["text"] is not None else "",
                     request_key=idempotency_key, attempt_id=attempt_id)
