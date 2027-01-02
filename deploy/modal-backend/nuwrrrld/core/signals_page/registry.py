"""Feature registry. Adding a per-ticker fact means one function, one test and one line here.

A failing function only drops its own key from the output, and the error is recorded
so the run summary can name it. Nothing here touches the database.
"""
from __future__ import annotations

from nuwrrrld.core.signals_page import bars as B

# One line per per-ticker bar feature. Each takes a bars.Ctx.
BAR_FACTS = {
    "atr_pct": B.atr_pct,
    "sma_dist": B.sma_dist,
    "range_pos": B.range_pos,
    "liquidity": B.liquidity,
    "vol_ratio": B.vol_ratio,
    "vol_level": B.vol_level,
    "squeeze": B.squeeze,
    "trend": B.trend,
    "rs_spy_63": B.rs_spy_63,
    "tf_agree": B.tf_agree,
    "bar_suspect": B.bar_suspect,
}


def facts_for(ctx: B.Ctx) -> tuple[dict, list[str]]:
    """Run every bar feature. Returns (facts, errors); errors are 'name: ExceptionType'."""
    out: dict = {}
    errors: list[str] = []
    for name, fn in BAR_FACTS.items():
        try:
            out[name] = fn(ctx)
        except Exception as exc:  # one broken feature must not blank the others
            errors.append(f"{name}: {type(exc).__name__}")
    return out, errors
