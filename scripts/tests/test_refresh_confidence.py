"""G2: the MACD point in refresh-signals confidence needs a real move, not any nonzero histogram."""
import importlib.util
import pathlib
import sys

import pytest

PIPELINE = pathlib.Path(__file__).resolve().parents[1] / "pipeline"
sys.path.insert(0, str(PIPELINE))
_spec = importlib.util.spec_from_file_location("refresh_signals", PIPELINE / "refresh-signals.py")
rs = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rs)


# RSI 70 earns one point (|70-50| > 15), volume 1.0x earns none, so the MACD point decides medium vs low.
@pytest.mark.parametrize("macd_hist,expected", [
    (0.0005, "low"),     # 0.0005% of a $100 price: no MACD point
    (0.5, "medium"),     # 0.5% of a $100 price: MACD point, so two points
])
def test_tiny_macd_histogram_does_not_earn_a_point(macd_hist, expected):
    assert rs._confidence(70.0, macd_hist, 1.0, 100.0) == expected


def test_macd_point_scales_with_price():
    assert rs._confidence(70.0, 0.5, 1.0, 100.0) == "medium"   # 0.5% of $100 clears 0.1%
    assert rs._confidence(70.0, 0.5, 1.0, 1000.0) == "low"     # 0.05% of $1000 does not


def test_zero_price_does_not_divide_or_score():
    assert rs._confidence(50.0, 5.0, 1.0, 0.0) == "low"
