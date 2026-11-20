"""Pure rules behind the batch: the step window, the previous session, bar finality and closure overrides."""

import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import news_core as nc  # noqa: E402

D = date


def test_step_window_is_the_cap_or_the_time_left():
    assert nc.step_window(batch_deadline=1000.0, now=0.0, cap=120, min_start=20) == 120
    assert nc.step_window(1000.0, 950.0, cap=120, min_start=20) == 50     # the batch ends first
    assert nc.step_window(1000.0, 985.0, cap=120, min_start=20) is None   # 15 s left: cannot finish safely
    assert nc.step_window(1000.0, 1000.0, cap=120, min_start=20) is None
    assert nc.step_window(1000.0, 1100.0, cap=120, min_start=20) is None  # already past the deadline


def test_previous_trading_day_skips_weekends_and_holidays():
    assert nc.previous_trading_day(D(2026, 11, 23)) == D(2026, 11, 20)    # Monday -> Friday
    assert nc.previous_trading_day(D(2026, 11, 27)) == D(2026, 11, 25)    # after Thanksgiving -> Wednesday
    assert nc.previous_trading_day(D(2026, 7, 6)) == D(2026, 7, 2)        # Independence Day observed on Friday


def test_previous_trading_day_honors_a_closure_override():
    assert nc.previous_trading_day(D(2026, 11, 19), frozenset({D(2026, 11, 18)})) == D(2026, 11, 17)


def test_closed_dates_parse_and_reject_garbage():
    assert nc.closed_dates_from_env(None) == frozenset()
    assert nc.closed_dates_from_env("  ") == frozenset()
    assert nc.closed_dates_from_env("2026-12-05, 2027-01-04") == {D(2026, 12, 5), D(2027, 1, 4)}
    with pytest.raises(ValueError):
        nc.closed_dates_from_env("2026-12-05,not-a-date")


def test_an_override_closes_an_otherwise_open_day_and_changes_nothing_else():
    assert nc.is_trading_day(D(2026, 11, 18)) is True
    assert nc.is_trading_day(D(2026, 11, 18), frozenset({D(2026, 11, 18)})) is False
    assert nc.is_trading_day(D(2026, 11, 19), frozenset({D(2026, 11, 18)})) is True


def test_a_bar_is_final_only_after_the_session_close_plus_the_lag():
    day = D(2026, 11, 17)
    close = nc.session_cutoff(day)
    lag = timedelta(hours=nc.BAR_FINALITY_LAG_HOURS)
    assert nc.bar_is_final(day, close + lag) is True
    assert nc.bar_is_final(day, close + lag - timedelta(seconds=1)) is False
    assert nc.bar_is_final(day, close - timedelta(hours=1)) is False      # fetched intraday


def test_the_17_00_slot_cannot_see_a_settled_bar_for_the_same_day():
    """Why labeling at 17:00 lags: close 16:00 + lag is after 17:00 for any lag over one hour."""
    close = nc.session_cutoff(D(2026, 11, 17))
    at_1700 = close + timedelta(hours=1)
    assert nc.bar_is_final(D(2026, 11, 17), at_1700) is (nc.BAR_FINALITY_LAG_HOURS <= 1)
    assert nc.BAR_FINALITY_LAG_HOURS > 1


def test_the_wide_profile_labels_at_01_00_and_the_current_one_at_17_00():
    assert "label" in nc.BATCH_PROFILE_STEPS["wide"]["a"] and "label" not in nc.BATCH_PROFILE_STEPS["wide"]["c"]
    assert "label" in nc.BATCH_PROFILE_STEPS["current"]["c"]
