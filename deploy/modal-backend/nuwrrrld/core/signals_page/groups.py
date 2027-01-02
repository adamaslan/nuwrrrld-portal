"""P21: exposure groups from return correlation. Membership comes from code, never from a model."""
from __future__ import annotations

import pandas as pd

from nuwrrrld.core.signals_page import constants as K


def exposure_groups(closes: pd.DataFrame) -> list[list[str]]:
    """Connected sets of tickers whose daily returns over the last GROUP_WINDOW sessions correlate.

    `closes` has one column per ticker, one row per session, sorted by date.
    A pair links only with GROUP_MIN_SESSIONS shared sessions and correlation above GROUP_MIN_CORR.
    Groups have two or more members. Output is sorted for stable results.
    """
    if closes.shape[1] < 2:
        return []
    rets = closes.pct_change().iloc[-K.GROUP_WINDOW:]
    corr = rets.corr(min_periods=K.GROUP_MIN_SESSIONS)
    cols = list(corr.columns)
    parent = {c: c for c in cols}

    def find(x: str) -> str:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    linked: set[str] = set()
    for i, a in enumerate(cols):
        for b in cols[i + 1:]:
            value = corr.at[a, b]
            if pd.notna(value) and value > K.GROUP_MIN_CORR:
                parent[find(a)] = find(b)
                linked.update((a, b))

    buckets: dict[str, list[str]] = {}
    for c in linked:
        buckets.setdefault(find(c), []).append(c)
    return sorted(sorted(members) for members in buckets.values() if len(members) >= 2)
