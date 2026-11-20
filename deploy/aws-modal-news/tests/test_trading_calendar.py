"""The offline NYSE trading-day rule (news_core.is_trading_day) is correct where it claims to be.

Fixed 2026 holiday list, observance rules, fail-closed years, and a cross-check against
exchange_calendars XNYS. The cross-check runs only where that library is installed (it is not in the
Modal image); it must agree everywhere except the unscheduled closures listed in KNOWN_UNSCHEDULED.
"""

import sys
from datetime import date, timedelta
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import news_core as nc  # noqa: E402

D = date

# Closures no fixed rule can predict. Each is a known gap of the offline rule.
KNOWN_UNSCHEDULED = {
    D(2007, 1, 2),    # national day of mourning (President Ford)
    D(2012, 10, 29),  # Hurricane Sandy
    D(2012, 10, 30),  # Hurricane Sandy
    D(2018, 12, 5),   # national day of mourning (President H. W. Bush)
    D(2025, 1, 9),    # national day of mourning (President Carter)
}


def test_2026_holidays_are_exactly_the_nyse_full_day_closures():
    assert nc.nyse_holidays(2026) == {
        D(2026, 1, 1), D(2026, 1, 19), D(2026, 2, 16), D(2026, 4, 3), D(2026, 5, 25),
        D(2026, 6, 19), D(2026, 7, 3), D(2026, 9, 7), D(2026, 11, 26), D(2026, 12, 25),
    }


def test_weekend_and_holiday_are_not_trading_days():
    assert nc.is_trading_day(D(2026, 10, 10)) is False        # Saturday
    assert nc.is_trading_day(D(2026, 12, 25)) is False        # Christmas, a Friday
    assert nc.is_trading_day(D(2026, 7, 3)) is False          # Independence Day observed, a Friday
    assert nc.is_trading_day(D(2026, 7, 2)) is True           # the Thursday before it is open
    assert nc.is_trading_day(D(2026, 11, 18)) is True         # an ordinary Wednesday


def test_observance_when_a_fixed_holiday_falls_on_a_weekend():
    assert D(2027, 7, 5) in nc.nyse_holidays(2027)            # July 4 on Sunday -> Monday
    assert D(2027, 6, 18) in nc.nyse_holidays(2027)           # Juneteenth on Saturday -> Friday
    assert D(2027, 12, 24) in nc.nyse_holidays(2027)          # Christmas on Saturday -> Friday
    assert D(2023, 1, 2) in nc.nyse_holidays(2023)            # New Year's on Sunday -> Monday
    assert D(2022, 6, 20) in nc.nyse_holidays(2022)           # Juneteenth on Sunday -> Monday


def test_saturday_new_year_is_not_observed_on_the_friday_before():
    # 2022-01-01 was a Saturday. NYSE was open Friday 2021-12-31.
    assert nc.is_trading_day(D(2021, 12, 31)) is True
    assert D(2028, 1, 1) not in nc.nyse_holidays(2028)        # 2028-01-01 is a Saturday too


def test_juneteenth_starts_in_2022():
    assert nc.is_trading_day(D(2021, 6, 18)) is True          # Friday, before the holiday existed
    assert nc.is_trading_day(D(2022, 6, 17)) is True


def test_good_friday_is_closed():
    assert nc.is_trading_day(D(2026, 4, 3)) is False          # Good Friday 2026 (Easter Sunday Apr 5)
    assert nc.is_trading_day(D(2026, 4, 2)) is True           # Maundy Thursday is open


def test_years_without_a_rule_fail_closed():
    with pytest.raises(ValueError):
        nc.nyse_holidays(1997)
    with pytest.raises(ValueError):
        nc.is_trading_day(D(2100, 1, 4))


def test_rule_matches_exchange_calendars_except_unscheduled_closures():
    xcals = pytest.importorskip("exchange_calendars")
    import warnings
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        cal = xcals.get_calendar("XNYS")
    lo = max(cal.first_session.date(), D(1998, 1, 1))
    hi = min(cal.last_session.date(), D(2099, 12, 31))
    mismatches = set()
    day = lo
    while day <= hi:
        if day.weekday() < 5 and nc.is_trading_day(day) != cal.is_session(day.isoformat()):
            mismatches.add(day)
        day += timedelta(days=1)
    assert mismatches == KNOWN_UNSCHEDULED
