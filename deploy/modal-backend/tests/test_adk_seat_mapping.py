"""Mapping tests: offline, no pandas, no network."""
from datetime import date
from decimal import Decimal

import pytest

from nuwrrrld.core.council.adk_seat.contract import ContractError
from nuwrrrld.core.council.adk_seat.mapping import build_prompt, build_request, to_proposal
from nuwrrrld.core.council.strategy import MarketContext


def ctx(**kw):
    base = dict(as_of_date=date(2026, 12, 4), ticker="AAPL", bars=None,
                indicators={"rsi": {"v": 55.0}}, signal={"score": 0.4}, hold_fold=None,
                rotation=None, reference_price=Decimal("190.12"), atr14=Decimal("2.5"))
    base.update(kw)
    return MarketContext(**base)


@pytest.mark.parametrize("stance,direction", [("long", "long"), ("short", "short"), ("neutral", "flat")])
def test_stance_maps_to_direction(stance, direction):
    p = to_proposal({"stance": stance, "conviction": 0.5})
    assert p.direction == direction and p.conviction == 0.5
    assert p.invalidation_price is None and p.evidence == []


def test_prompt_has_context_and_is_deterministic():
    a, b = build_prompt(ctx()), build_prompt(ctx())
    assert a == b and "AAPL" in a and "2026-12-04" in a and "190.12" in a


def test_prompt_never_includes_bars():
    assert "bars" not in build_prompt(ctx(bars=object()))


def test_nonfinite_values_become_null():
    assert '"v": null' in build_prompt(ctx(indicators={"x": {"v": float("nan")}}))


def test_request_validates_seat_token():
    assert build_request(ctx(), "adk_seat").seat == "adk_seat"
    with pytest.raises(ContractError):
        build_request(ctx(), "bad:seat")


def test_unknown_stance_is_rejected():
    with pytest.raises(KeyError):
        to_proposal({"stance": "buy", "conviction": 0.5})
