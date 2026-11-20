"""The monthly cost CEILING of the schedule (every step running to its cap) stays inside the $1/month budget.

Raising a step cap, the budget, a resource size or a slot's step list moves this number; the test is what makes
that a visible decision. It bounds schedule-attributable Modal compute (coordinator, children, startup, idle,
builds). It does not cover Neon compute or the standing DynamoDB capacity, which are reported separately.
"""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import cost_model_nwf5 as cm  # noqa: E402
import modal_app  # noqa: E402
import news_core as nc  # noqa: E402

BUDGET_USD = 1.00


@pytest.mark.parametrize("profile", ["current", "wide"])
def test_the_ceiling_is_under_the_monthly_budget(profile):
    ceiling = cm.monthly(profile, "ceiling", modal_app.STEP_CAPS)["total"]
    assert ceiling < BUDGET_USD, f"{profile}: ${ceiling:.3f}"
    assert ceiling < 0.85 * BUDGET_USD, "keep headroom for what the model cannot see (Neon compute)"


@pytest.mark.parametrize("profile", ["current", "wide"])
def test_expected_is_below_pessimistic_is_below_ceiling(profile):
    totals = [cm.monthly(profile, s, modal_app.STEP_CAPS)["total"] for s in ("expected", "pessimistic", "ceiling")]
    assert totals[0] < totals[1] < totals[2]


def test_resources_come_from_the_decorators_not_from_a_copy():
    resources = cm.function_resources()
    assert resources["news_score_articles"] == (2.0, 3.0)      # cpu=2.0, memory=3072 MiB
    assert resources["news_ingest"] == (0.125, 0.125)          # Modal defaults
    assert resources["batch_slot_a"] == (0.125, 0.125)


def test_every_step_of_every_profile_is_priced():
    for slots in nc.BATCH_PROFILE_STEPS.values():
        for steps in slots.values():
            for step in steps:
                assert step in cm.EXPECTED_WORK_S and step in cm.STEP_FUNCTION and step in modal_app.STEP_CAPS


def test_expected_work_never_exceeds_the_cap_that_bounds_it():
    for step, seconds in cm.EXPECTED_WORK_S.items():
        startup = cm.EXPECTED_STARTUP_S.get(step, cm.DEFAULT_STARTUP_S)
        assert seconds + startup <= modal_app.STEP_CAPS[step], step


def test_the_pessimistic_case_also_fits_every_cap():
    for step, seconds in cm.EXPECTED_WORK_S.items():
        startup = cm.EXPECTED_STARTUP_S.get(step, cm.DEFAULT_STARTUP_S)
        assert 2 * (seconds + startup) <= modal_app.STEP_CAPS[step], step


def test_standing_dynamodb_capacity_is_reported_apart_from_the_schedule():
    standing = cm.standing_costs()
    assert standing["dynamodb_billed_inside_free_tier"] == 0.0
    assert standing["dynamodb_provisioned_list_price_per_month"] > BUDGET_USD  # the figure the owner must classify
