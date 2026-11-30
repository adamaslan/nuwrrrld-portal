"""Pure logic for the Phase N1 history backfill (§10.2). No network, no
database, no clock — same contract as news_core.py, and tested the same way
(tests/test_backfill_core.py).

The backfill's own §10.2.2 principles this module exists to make checkable
in isolation, without a live run:
  1. Raw first, immutable — month_shards() is what B2 iterates over.
  2. Monthly shards, idempotent stages — checksum() gives every stage a
     natural-key fingerprint so re-running a shard is verifiably a no-op.
  5. Hold out a chronological test period — assign_splits().
  6. Fail closed — go_no_go() is the single gate B0 evaluates before B1/B2
     may start.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Iterable, Sequence

# §10.2.7: fit on the earlier 60% of sessions, a 20-session embargo gap, then
# report only on the later holdout. The embargo exists so a horizon-20 label
# computed near the fit/holdout boundary never leaks a holdout-period price
# into a fit-period score (label_outcome looks 20 sessions forward).
FIT_FRACTION = 0.60
EMBARGO_SESSIONS = 20

# §10.2.6 go/no-go gates.
STORAGE_GATE_RATIO = 0.60  # projected news tables <= 60% of (plan limit - current size)
REQUEST_BUDGET_WINDOWS = 3  # off-hours windows at the backfill's own lane cap
BACKFILL_LANE_CAP_PER_MINUTE = 100  # §5.4/§10.2.5: the backfill's own bucket, separate from the live 190/min
OFF_HOURS_MINUTES_PER_WINDOW = 11 * 60  # 20:00-07:00 ET, one weeknight
BYTES_PER_BACKFILL_ARTICLE = 1024  # §5.3: ~1KB/article including indexes, headline + 600-char summary


def month_shards(window_start: date, window_end: date) -> list[str]:
    """['YYYY-MM', ...] spanning [window_start, window_end], inclusive, in order.

    This is what B2/B3/B4/B5 each iterate over (§10.2.4): B3 in particular
    depends on this being chronologically ordered, since each month seeds its
    SimHash clustering from the previous month's last 48h.
    """
    if window_end < window_start:
        raise ValueError("window_end is before window_start")
    shards: list[str] = []
    cursor = date(window_start.year, window_start.month, 1)
    end_marker = date(window_end.year, window_end.month, 1)
    while cursor <= end_marker:
        shards.append(f"{cursor.year:04d}-{cursor.month:02d}")
        cursor = date(cursor.year + 1, 1, 1) if cursor.month == 12 else date(cursor.year, cursor.month + 1, 1)
    return shards


def shard_bounds(shard: str, window_start: date, window_end: date) -> tuple[date, date]:
    """The shard's calendar bounds, clipped to the overall backfill window —
    the first and last shard are usually partial months."""
    year, month = (int(part) for part in shard.split("-"))
    first_of_month = date(year, month, 1)
    last_of_month = (
        date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    ) - timedelta(days=1)
    return max(first_of_month, window_start), min(last_of_month, window_end)


def checksum(natural_keys: Iterable[object]) -> str:
    """sha256 over the sorted, stringified natural keys a shard wrote.

    Sorting first makes this order-independent — the same set of rows
    written in a different order (a retried shard, a re-run after a crash)
    produces the same checksum, which is the whole point: §10.2.2 principle 2
    says re-running any shard must be verifiably a no-op, and a checksum that
    changed under re-ordering alone would produce false "drift" alarms.
    """
    joined = "\n".join(sorted(str(key) for key in natural_keys))
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def assign_splits(
    sessions: Sequence[date],
    fit_fraction: float = FIT_FRACTION,
    embargo_sessions: int = EMBARGO_SESSIONS,
) -> dict[date, str]:
    """§10.2.7: chronological fit / embargo / holdout assignment.

    `sessions` must already be sorted ascending (the caller's trading
    calendar, not a plain weekday count — a holiday-aware list from
    `exchange_calendars` per §10.2.4's B5 row). Too few sessions to form a
    non-empty fit AND holdout returns every session as 'fit' — there is no
    sensible holdout from under ~3 sessions, and that degenerate case should
    read as "not enough history yet," not silently assign everything to one
    side.
    """
    n = len(sessions)
    if n < 3:
        return {session: "fit" for session in sessions}
    fit_end = max(1, round(n * fit_fraction))
    embargo_end = min(n, fit_end + embargo_sessions)
    result: dict[date, str] = {}
    for i, session in enumerate(sessions):
        if i < fit_end:
            result[session] = "fit"
        elif i < embargo_end:
            result[session] = "embargo"
        else:
            result[session] = "holdout"
    return result


@dataclass(frozen=True)
class CensusProjection:
    """B0's output (§10.2.4 row B0 / §10.2.6 gates) — no Neon writes, just a
    projection from counted-but-not-yet-fetched article totals."""

    total_articles: int
    universe_matched_articles: int
    projected_bytes: int
    projected_requests: int
    projected_off_hours_windows: float
    storage_gate_passes: bool | None  # None when neon_headroom_bytes is unknown
    request_gate_passes: bool
    unmatched_symbol_warning: bool


def project_census(
    total_articles: int,
    universe_matched_articles: int,
    unmatched_top_symbol_count: int,
    neon_headroom_bytes: int | None = None,
    news_page_limit: int = 50,
) -> CensusProjection:
    """§10.2.6: turn B0's raw counts into the three go/no-go gates.

    `neon_headroom_bytes` is `(plan limit - current size)`, measured outside
    this function (it needs a live `nq` query — see
    docs/fin-api-and-4th-aws-modal-pipeline.md §9's storage-budget note) and
    passed in; this function stays pure by not fetching it itself.
    """
    projected_bytes = universe_matched_articles * BYTES_PER_BACKFILL_ARTICLE
    projected_requests = -(-total_articles // news_page_limit)  # ceil division
    requests_per_off_hours_window = BACKFILL_LANE_CAP_PER_MINUTE * (OFF_HOURS_MINUTES_PER_WINDOW)
    projected_windows = projected_requests / requests_per_off_hours_window if requests_per_off_hours_window else float("inf")

    storage_gate = (
        None
        if neon_headroom_bytes is None
        else projected_bytes <= STORAGE_GATE_RATIO * neon_headroom_bytes
    )
    request_gate = projected_windows <= REQUEST_BUDGET_WINDOWS
    # §10.2.6 "symbol match" gate: flagged here as a warning for the caller to
    # act on (narrow the window, or add an alias), not auto-decided, since
    # fixing it means editing lib/shared/news-symbol-aliases.json by hand.
    unmatched_warning = unmatched_top_symbol_count >= 200

    return CensusProjection(
        total_articles=total_articles,
        universe_matched_articles=universe_matched_articles,
        projected_bytes=projected_bytes,
        projected_requests=projected_requests,
        projected_off_hours_windows=round(projected_windows, 2),
        storage_gate_passes=storage_gate,
        request_gate_passes=request_gate,
        unmatched_symbol_warning=unmatched_warning,
    )


def go_no_go(projection: CensusProjection) -> tuple[bool, list[str]]:
    """The single boolean B1/B2 check before starting, plus the reasons.

    Fails closed (§10.2.2 principle 6): an unknown storage gate (Neon
    headroom was never measured) is treated as *not* a pass, not a silent
    skip — the caller must measure it, not proceed on an assumption.
    """
    reasons = []
    if projection.storage_gate_passes is None:
        reasons.append("storage headroom was not measured (neon_headroom_bytes is None)")
    elif not projection.storage_gate_passes:
        reasons.append(
            f"projected {projection.projected_bytes:,} bytes exceeds "
            f"{STORAGE_GATE_RATIO:.0%} of measured headroom"
        )
    if not projection.request_gate_passes:
        reasons.append(
            f"projected {projection.projected_off_hours_windows} off-hours windows "
            f"exceeds the {REQUEST_BUDGET_WINDOWS}-window cap"
        )
    if projection.unmatched_symbol_warning:
        reasons.append("an unmatched symbol has >=200 articles — check lib/shared/news-symbol-aliases.json")
    return (not reasons), reasons
