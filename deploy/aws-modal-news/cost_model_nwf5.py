"""Monthly cost model for the nwf5 news batches. Offline arithmetic only: no Modal, vendor or database call.

Three scenarios, all for the schedule-attributable Modal compute (coordinator AND every child, startup, idle,
builds):

  expected     per-step runtimes below. They are ASSUMPTIONS derived from the code's own limits and the
               design doc's volumes, not measurements; replace them with Modal run logs after a real run.
  pessimistic  every runtime and startup doubled.
  ceiling      every step runs to its cap. Because a step's cap is a wall-clock window enforced by the
               coordinator (child deadline, then cancel with container termination), this is a true upper
               bound for the schedule, not a guess. It is the number a spending approval should be read against.

Resources are read from the decorators in modal_app.py, not retyped. Prices: deploy/modal-free-core/cost_model.py
(modal.com/pricing, read 2026-11-17; re-check before relying on them).

Standing infrastructure that does NOT depend on the schedule is reported separately (standing_costs): the
DynamoDB tables are provisioned, so their list price is a fixed charge that the AWS free tier covers.
"""
from __future__ import annotations

import ast
import json
from pathlib import Path

import news_core

CPU_PER_CORE_SEC = 0.0000131
MEM_PER_GIB_SEC = 0.00000222
MODAL_DEFAULT_CORES, MODAL_DEFAULT_GIB = 0.125, 0.125  # a function with no cpu/memory set (128 MiB)
TRADING_DAYS_PER_MONTH = 21
SATURDAYS_PER_MONTH = 4.33

STEP_FUNCTION = {
    "ingest": "news_ingest", "score": "news_score_articles", "corroborate": "news_corroborate",
    "price_snapshot": "alpaca_live_poller", "recover_prev_final": "news_aggregate",
    "preview_aggregate": "news_aggregate", "final_aggregate": "news_aggregate",
    "label": "news_label_outcomes", "evaluation": "news_accuracy_eval",
}

# Expected seconds of work per step, and why. Not measured.
EXPECTED_WORK_S = {
    "ingest": 35,             # <= 30 pages x ~0.7 s HTTP, plus simhash/story assignment and one transaction
    "score": 120,             # model load from the Volume ~45 s + ~270 articles/batch x ~0.15 s FinBERT on 2 cores
    "corroborate": 35,        # 20 tickers x (1.1 s Finnhub pacing + ~0.5 s HTTP)
    "price_snapshot": 30,     # 2 snapshot calls + Neon upsert + paced DynamoDB writes (4/s) for ~100 changed names
    "recover_prev_final": 4,  # almost always the "final already exists" no-op
    "preview_aggregate": 10,
    "final_aggregate": 10,
    "label": 12,
    "evaluation": 40,
}
EXPECTED_STARTUP_S = {"score": 25}  # the ML image is large; every other function starts from the lean image
DEFAULT_STARTUP_S = 8
WRAPPER_STARTUP_S = 8
PREEMPTION_RERUN_FRACTION = 0.05  # Modal restarts a preempted input; the live app logged three in two days
IDLE_S = 5  # scaledown_window on every function
# Image rebuilds: assumed once a month, billed like a container (an assumption: builds may be free).
BUILD_S = {"lean": 90, "ml": 600}
BUILD_RESOURCES = (1.0, 2.0)

# Standing infrastructure, independent of the schedule. DynamoDB provisioned throughput, list price us-east-1
# (re-check): the six tables total 18 RCU / 18 WCU (design doc §5.2), inside the 25/25 always-free tier.
DYNAMO_WCU, DYNAMO_RCU = 18, 18
DYNAMO_WCU_HOUR, DYNAMO_RCU_HOUR = 0.00065, 0.00013
HOURS_PER_MONTH = 730


def function_resources(source: Path | None = None) -> dict[str, tuple[float, float]]:
    """(cores, GiB) per function name, read from the @app.function decorators."""
    tree = ast.parse((source or Path(__file__).with_name("modal_app.py")).read_text())
    out = {}
    for node in tree.body:
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for dec in node.decorator_list:
            if isinstance(dec, ast.Call) and isinstance(dec.func, ast.Attribute) and dec.func.attr == "function":
                kw = {k.arg: k.value for k in dec.keywords}
                cores = kw["cpu"].value if "cpu" in kw else MODAL_DEFAULT_CORES
                gib = kw["memory"].value / 1024 if "memory" in kw else MODAL_DEFAULT_GIB
                out[node.name] = (max(cores, 0.125), gib)
    return out


def _cost(resources: tuple[float, float], seconds: float) -> float:
    cores, gib = resources
    return (cores * CPU_PER_CORE_SEC + gib * MEM_PER_GIB_SEC) * seconds


def _slot_cost(steps, caps, resources, scenario: str) -> float:
    """Dollars for one slot: every child container plus the coordinator that waits on them."""
    child_total, wall = 0.0, 0.0
    for name in steps:
        res = resources[STEP_FUNCTION[name]]
        if scenario == "ceiling":
            seconds = caps[name] + IDLE_S          # the window already includes startup
            wall += caps[name]
        else:
            factor = 2.0 if scenario == "pessimistic" else 1.0
            startup = EXPECTED_STARTUP_S.get(name, DEFAULT_STARTUP_S) * factor
            work = EXPECTED_WORK_S[name] * factor
            rerun = 1.0 + (PREEMPTION_RERUN_FRACTION if scenario == "expected" else 0.0)
            seconds = (startup + work) * rerun + IDLE_S
            wall += startup + work
        child_total += _cost(res, seconds)
    wrapper_wall = wall + (WRAPPER_STARTUP_S if scenario != "ceiling" else 0) + IDLE_S
    return child_total + _cost(resources["batch_slot_a"], wrapper_wall)


def monthly(profile: str, scenario: str, caps: dict[str, float], resources=None) -> dict:
    resources = resources or function_resources()
    slots = news_core.BATCH_PROFILE_STEPS[profile]
    batches = sum(_slot_cost(steps, caps, resources, scenario) for steps in slots.values()) * TRADING_DAYS_PER_MONTH
    weekly = _slot_cost(("evaluation",), caps, resources, scenario) * SATURDAYS_PER_MONTH
    builds = sum(_cost(BUILD_RESOURCES, s) for s in BUILD_S.values())
    return {"batches": batches, "weekly_eval": weekly, "builds": builds, "total": batches + weekly + builds}


def standing_costs() -> dict:
    gross = (DYNAMO_WCU * DYNAMO_WCU_HOUR + DYNAMO_RCU * DYNAMO_RCU_HOUR) * HOURS_PER_MONTH
    return {"dynamodb_provisioned_list_price_per_month": round(gross, 2),
            "dynamodb_billed_inside_free_tier": 0.0 if DYNAMO_WCU <= 25 and DYNAMO_RCU <= 25 else None}


def report(caps: dict[str, float]) -> dict:
    resources = function_resources()
    return {
        profile: {scenario: {k: round(v, 4) for k, v in monthly(profile, scenario, caps, resources).items()}
                  for scenario in ("expected", "pessimistic", "ceiling")}
        for profile in news_core.BATCH_PROFILE_STEPS
    } | {"standing": standing_costs()}


if __name__ == "__main__":
    import modal_app
    print(json.dumps(report(modal_app.STEP_CAPS), indent=2))
