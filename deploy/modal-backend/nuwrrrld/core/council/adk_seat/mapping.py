"""Map council types to and from the seat contract. Pure functions, no I/O.

MarketContext -> SeatRequest prompt; seat result {stance, conviction} -> Proposal.
Seat stances are long|short|neutral. The council Direction is long|short|flat.
"""
import json
import math
from decimal import Decimal

from ..strategy import MarketContext, Proposal
from .contract import VERSION, SeatRequest, parse_request

STANCE_TO_DIRECTION = {"long": "long", "short": "short", "neutral": "flat"}
_PROMPT_HEADER = (
    "You are one seat on an investment council. Reply with JSON only, exactly the keys "
    '"stance" (long, short or neutral) and "conviction" (number from 0 to 1). '
    "Educational only. Not investment advice."
)


def _plain(v):
    """JSON-safe copy; Decimals and dates become strings, non-finite floats become None."""
    if isinstance(v, dict):
        return {str(k): _plain(x) for k, x in sorted(v.items(), key=lambda kv: str(kv[0]))}
    if isinstance(v, (list, tuple)):
        return [_plain(x) for x in v]
    if isinstance(v, bool) or v is None or isinstance(v, (int, str)):
        return v
    if isinstance(v, float):
        return v if math.isfinite(v) else None
    return str(v)


def build_prompt(ctx: MarketContext) -> str:
    """Only fields on the context are used, and the context holds nothing after as_of_date."""
    body = {
        "as_of_date": ctx.as_of_date.isoformat(),
        "ticker": ctx.ticker,
        "reference_price": str(ctx.reference_price),
        "atr14": str(ctx.atr14),
        "indicators": _plain(ctx.indicators),
        "signal": _plain(ctx.signal),
    }
    return _PROMPT_HEADER + "\n" + json.dumps(body, sort_keys=True)


def build_request(ctx: MarketContext, seat: str) -> SeatRequest:
    return parse_request({"version": VERSION, "seat": seat, "prompt": build_prompt(ctx)})


def to_proposal(result: dict, rationale: str = "ADK seat (offline).") -> Proposal:
    """invalidation_price stays None: the seat output schema carries none."""
    direction = STANCE_TO_DIRECTION[result["stance"]]
    return Proposal(direction=direction, conviction=float(result["conviction"]),
                    invalidation_price=None, rationale_md=rationale, evidence=[])
