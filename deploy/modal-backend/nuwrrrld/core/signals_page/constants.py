"""Every threshold the signals-page features use. Change a number here, not in a feature.

Pure module: no I/O, no pandas import.
"""
from __future__ import annotations

# Liquidity (P04): median dollar volume over LIQUIDITY_WINDOW sessions.
LIQUIDITY_WINDOW = 20
THIN_DOLLAR_VOL = 5_000_000        # below this: thin
LIQUID_DOLLAR_VOL = 20_000_000     # at or above this: liquid; between: moderate

# Volume (P05) and volatility level (P06).
VOLUME_WINDOW = 20
RVOL_LOW_PCT = 0.33                # percentile below this: low
RVOL_HIGH_PCT = 0.67               # percentile above this: high
VOL_MIN_BARS = 60

# Squeeze (P07): bandwidth percentile over SQUEEZE_WINDOW sessions.
SQUEEZE_WINDOW = 126
SQUEEZE_MAX_PCT = 0.10

# Trend strength (P08).
ADX_TRENDING = 25.0
ADX_NONE = 20.0

# Invalidation (P10): ATR multiple from the close.
INVALIDATION_ATR_MULT = 2.0

# 52-week position (P03).
RANGE_WINDOW = 252

# Regime (P12): SPY percentile of realized volatility that counts as volatile.
REGIME_VOL_PCT = 0.67

# Suspicious bars (P20): look at recent sessions only, so an old split does not
# hide price facts forever.
SUSPECT_LOOKBACK = 20
SUSPECT_MOVE = 0.40

# Coverage (P18): run fails loudly below this share of expected tickers.
COVERAGE_MIN_PRESENT = 0.90

# Exposure groups (P21).
GROUP_WINDOW = 60
GROUP_MIN_SESSIONS = 40
GROUP_MIN_CORR = 0.85

# Outcomes (P22, P23, P25): sessions after the signal for each exit.
OUTCOME_HORIZONS = (1, 5, 20)
TRACK_HORIZON = 5
MIN_SIGNALS = 30
MIN_DISTINCT_DATES = 20

# Confidence ranks, used by P15 and P25.
CONFIDENCE_RANK = {"low": 0, "medium": 1, "high": 2}
DIRECTIONS = ("bullish", "bearish", "neutral")
