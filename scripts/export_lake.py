#!/usr/bin/env python3
"""Export one day (or all history) of Neon tables to Parquet files for the GCS lake.

Read-only: the Neon session is set to default_transaction_read_only, and nothing
here writes to Neon. Output goes to OUT_DIR, plus a manifest that the workflow
uploads with the create-only JSON API call. The lake writer cannot overwrite, so
every file name carries a run id and is never reused.

Usage (CI):   DATABASE_URL=... OUT_DIR=out python scripts/export_lake.py [--backfill] [--day YYYY-MM-DD]
Tests:        python -m pytest scripts/tests -q   (no database or network needed)
"""
from __future__ import annotations

import argparse
import datetime as dt
import decimal
import json
import os
import re
import sys
import uuid
from dataclasses import dataclass
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")


@dataclass(frozen=True)
class Target:
    name: str          # gold/<name>/ or bronze/<name>/ prefix in the lake
    prefix: str        # "bronze" or "gold"
    sql: str           # SELECT with a {day} placeholder (or none for backfill)
    day_column: str    # column the day filter applies to; "" = no per-day filter
    must_have_rows: bool  # a 0-row result on a weekday fails the job


# Table and column names checked against lib/db/schema.sql on 2026-12-07.
TARGETS: tuple[Target, ...] = (
    Target("holdfold", "bronze",
           "SELECT id, payload, generated_at FROM holdfold_cache",
           "generated_at", must_have_rows=False),  # stale since 2026-10-12: warn, don't fail (see check_rows)
    Target("engine_hits_outcomes", "gold",
           "SELECT h.id, h.ticker, h.bar_date, h.detector, h.signal, h.category, h.strength, "
           "f.horizon_days, f.pct_return, f.hit, f.outcome, f.r_multiple, f.labeled_at "
           "FROM engine_detector_hits h JOIN engine_forward_returns f ON f.hit_id = h.id",
           "bar_date", must_have_rows=False),
    Target("news_score_outcomes", "gold",
           "SELECT * FROM news_score_outcomes", "session_date", must_have_rows=False),
    Target("followed_ticker_scores", "gold",
           "SELECT * FROM followed_ticker_scores", "resolved_on", must_have_rows=False),
    Target("daily_bars", "gold",
           "SELECT * FROM daily_bars WHERE feed = 'sip'", "bar_date", must_have_rows=True),
    Target("engine_structure", "gold",
           "SELECT * FROM engine_structure", "bar_date", must_have_rows=False),
)


# --- Full copy (one-off, manual) -------------------------------------------
# Every public table, as bronze/full/<table>/<date>-<run>.parquet. Not part of the
# daily run: the writer is create-only, so repeating it adds a new copy each time
# (roughly tens of MB against the 5 GB Always Free quota). Run it by hand.
#
# Tables that hold user data stay out until Adam clears consent and pseudonymization
# (the same T6 gate as user_ideas in infra/data-lake). A table is skipped when it has
# a user, caller or billing identifier column (see USER_COLUMN_PATTERN), or is named below.
# A column that can identify a person or a caller. Matched as a pattern, not an exact name,
# because the Modal backend tables carry user_id as referrer_user_id / referred_user_id, and
# tag callers as signup_ip_hash / ip_hash / email_hash / stripe_customer_id.
USER_COLUMN_PATTERN = re.compile(
    r"(user_id|user_agent|email|clerk|stripe|fingerprint|requested_by|(^|_)ip(_hash)?($|_))"
)
FULL_COPY_EXTRA_EXCLUDE = frozenset({
    "council_messages",    # free text from user sessions (keyed by session_id)
    "council_verdicts",    # per-session council output
    "public_demo_usage",   # ip_hash of anonymous visitors
    "grounding_misses",    # free-text questions typed by users
    "webhook_events",      # raw Clerk and Stripe payloads (emails, customer ids)
    "rate_limits",         # bucket keys embed user_id or ip_hash
    "referral_clicks",     # ip_hash of visitors
    "audit_log",           # target holds user ids, detail holds Stripe ids and comp reasons
    "pending_signals",     # requested_by is a Clerk user id, next to followed tickers
    "council_consensus",   # per-session council output (keyed by session_id)
    "council_votes",       # per-session council output (keyed by session_id)
})


def is_excluded_from_full_copy(table: str, columns: list[str]) -> bool:
    """True when the table may hold user data, so a full copy must skip it."""
    if table in FULL_COPY_EXTRA_EXCLUDE:
        return True
    return any(USER_COLUMN_PATTERN.search(c.lower()) for c in columns)


def full_copy_targets(columns_by_table: dict[str, list[str]]) -> tuple[list[Target], list[str]]:
    """(targets to export, names skipped). Order is stable (sorted by table name)."""
    targets: list[Target] = []
    skipped: list[str] = []
    for table in sorted(columns_by_table):
        if not table.replace("_", "").isalnum() or table != table.lower():
            skipped.append(table)  # odd name: never interpolate it into SQL
            continue
        if is_excluded_from_full_copy(table, columns_by_table[table]):
            skipped.append(table)
            continue
        targets.append(Target(f"full/{table}", "bronze", f'SELECT * FROM public."{table}"', "",
                              must_have_rows=False))
    return targets, skipped


def expected_day(now: dt.datetime | None = None) -> dt.date:
    """The last completed US trading day, approximated as yesterday in ET.

    Weekends and market holidays are not skipped here; check_rows accepts an
    empty result for them.
    """
    now = now or dt.datetime.now(ET)
    return (now.astimezone(ET).date() - dt.timedelta(days=1))


def is_weekday(day: dt.date) -> bool:
    return day.weekday() < 5


def is_market_holiday(day: dt.date) -> bool:
    """True for a weekday the NYSE is closed (XNYS, same calendar as the Modal backend).

    A date outside the calendar's range is not called a holiday, so it still fails loudly.
    """
    import exchange_calendars as xcals
    from exchange_calendars.errors import DateOutOfBounds

    if not is_weekday(day):
        return False
    try:
        return not xcals.get_calendar("XNYS").is_session(day.isoformat())
    except DateOutOfBounds:
        return False


def where_clause(target: Target, day: dt.date | None) -> str:
    if day is None or not target.day_column:
        return ""
    # Half-open range, so it works for both date and timestamptz columns
    # (`timestamptz = date` would compare against midnight and match nothing).
    # day is a date object, so the literals are ISO-8601 and cannot inject SQL.
    nxt = day + dt.timedelta(days=1)
    return (f" WHERE {target.day_column} >= DATE '{day.isoformat()}'"
            f" AND {target.day_column} < DATE '{nxt.isoformat()}'")


def build_sql(target: Target, day: dt.date | None) -> str:
    """Wrap the target SELECT with a day filter. Works for SELECTs with or without WHERE."""
    base = target.sql
    clause = where_clause(target, day)
    if not clause:
        return base
    # Targets that already have WHERE get AND instead.
    if " WHERE " in base.upper():
        return base + clause.replace(" WHERE ", " AND ", 1)
    return base + clause


def partition_path(target: Target, year: int, month: int, stamp: str, run_id: str) -> str:
    """Object name. Unique per run, so the append-only writer never collides.

    Hive layout for gold: the year/month must be the month of the rows inside the
    file, because BigQuery's require_partition_filter prunes on these labels.
    Example: gold/engine_structure/year=2026/month=12/2026-12-04-3f9a1c2e.parquet
    """
    if target.prefix == "bronze":
        return f"{target.prefix}/{target.name}/{stamp}-{run_id}.parquet"
    return (f"{target.prefix}/{target.name}/year={year:04d}/month={month:02d}/"
            f"{stamp}-{run_id}.parquet")


def daily_partition(target: Target, day: dt.date, run_id: str) -> str:
    """Object name for a single-day run: every row is in `day`, so its month labels it."""
    return partition_path(target, day.year, day.month, day.isoformat(), run_id)


def normalize(value):
    """Make one cell Parquet-safe. pyarrow can't infer UUID, Decimal or jsonb values.

    uuid -> str, Decimal -> float (numeric is used for analysis, not exact money),
    dict/list (jsonb) -> JSON text, everything else unchanged.
    """
    if value is None or isinstance(value, (str, bool, int, float, dt.date, dt.datetime)):
        return value
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, decimal.Decimal):
        return float(value)
    if isinstance(value, (dict, list)):
        return json.dumps(value, separators=(",", ":"), sort_keys=True)
    return str(value)


def month_of(value) -> tuple[int, int]:
    """(year, month) of a date or timestamp value. Aware datetimes use their own offset."""
    if value is None:
        raise ValueError("day column is NULL; refusing to write an undated row")
    d = value.date() if isinstance(value, dt.datetime) else value
    return d.year, d.month


def group_by_month(rows: list, cols: list[str], column: str) -> dict[tuple[int, int], list]:
    """Split rows into one group per (year, month) of `column`. No row is dropped."""
    idx = cols.index(column)
    groups: dict[tuple[int, int], list] = {}
    for r in rows:
        groups.setdefault(month_of(r[idx]), []).append(r)
    return groups


def new_run_id() -> str:
    return uuid.uuid4().hex[:8]


def check_rows(target: Target, day: dt.date, rows: int) -> str | None:
    """Return an error message if the row count breaks the rule, else None.

    must_have targets fail the job when a trading day returns 0 rows, so a stopped
    source is loud. The holdfold source has stopped (last row 2026-10-12), so it
    is a warning until its generator is fixed; a failure here would block every
    gold export, because the upload only runs after a clean export.
    """
    if rows == 0 and target.must_have_rows and is_weekday(day):
        if is_market_holiday(day):
            print(f"{target.name}: 0 rows for {day.isoformat()}, a US market holiday; skipped.")
            return None
        return (f"{target.name}: 0 rows for weekday {day.isoformat()}; "
                "a trading day with no rows means the source stopped writing.")
    return None


def manifest_line(obj: str, local: Path, rows: int, nbytes: int) -> str:
    return f"{local}\t{obj}\t{rows}\t{nbytes}"


def export(day: dt.date | None, out_dir: Path, run_id: str, full_copy: bool = False) -> int:
    import psycopg
    import pyarrow as pa
    import pyarrow.parquet as pq

    url = os.environ["DATABASE_URL"]  # never printed; errors below avoid echoing it
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest: list[str] = []
    failures: list[str] = []

    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute("SET default_transaction_read_only = on")
        targets: tuple[Target, ...] = TARGETS
        if full_copy:
            rows_cols = conn.execute(
                "SELECT table_name, column_name FROM information_schema.columns "
                "WHERE table_schema = 'public' AND table_name IN "
                "(SELECT table_name FROM information_schema.tables "
                " WHERE table_schema = 'public' AND table_type = 'BASE TABLE')").fetchall()
            by_table: dict[str, list[str]] = {}
            for t, c in rows_cols:
                by_table.setdefault(t, []).append(c)
            chosen, skipped = full_copy_targets(by_table)
            targets = tuple(chosen)
            print(f"full copy: {len(chosen)} tables, skipped (user data or odd name): {', '.join(skipped) or 'none'}")
        for target in targets:
            sql = build_sql(target, day)
            with conn.cursor() as cur:
                cur.execute(sql)
                cols = [c.name for c in cur.description]
                rows = cur.fetchall()
            # The weekday rule applies to a single-day run only, not to backfill.
            if day is not None:
                err = check_rows(target, day, len(rows))
                if err:
                    failures.append(err)
                    continue
            if not rows:
                continue  # weekend, or an empty backfill window: nothing to write

            if target.prefix == "gold" and target.day_column:
                # One file per month of the rows, so each lands under its real partition.
                groups = group_by_month(rows, cols, target.day_column)
                pieces = [((y, m), g, f"{y:04d}-{m:02d}") for (y, m), g in sorted(groups.items())]
                stamp_of = (lambda y, m: day.isoformat()) if day is not None else (lambda y, m: f"{y:04d}-{m:02d}-backfill")
            else:
                stamp = (day or expected_day()).isoformat()
                pieces = [((0, 0), rows, "bronze")]
                stamp_of = lambda y, m: stamp

            for (y, m), group, tag in pieces:
                if target.prefix == "bronze":
                    obj = partition_path(target, 0, 0, stamp_of(0, 0), run_id)
                else:
                    obj = partition_path(target, y, m, stamp_of(y, m), run_id)
                local = out_dir / f"{target.name}-{tag}-{run_id}.parquet"
                table = pa.Table.from_pylist([{c: normalize(v) for c, v in zip(cols, r)} for r in group])
                # full-copy target names contain a slash, so the parent may not exist yet.
                local.parent.mkdir(parents=True, exist_ok=True)
                pq.write_table(table, local, compression="zstd")
                nbytes = local.stat().st_size
                manifest.append(manifest_line(obj, local, len(group), nbytes))
                print(f"{target.name}\trows={len(group)}\tbytes={nbytes}\tobject={obj}")

    (out_dir / "manifest.tsv").write_text("\n".join(manifest) + ("\n" if manifest else ""))
    if failures:
        for f in failures:
            print(f"FAIL {f}", file=sys.stderr)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", action="store_true", help="export all history (no day filter)")
    ap.add_argument("--full-copy", action="store_true",
                    help="one-off: every non-user table in full, under bronze/full/ (manual runs only)")
    ap.add_argument("--day", type=dt.date.fromisoformat, help="YYYY-MM-DD; default: yesterday ET")
    args = ap.parse_args(argv)
    if args.full_copy and (args.backfill or args.day):
        ap.error("--full-copy cannot be combined with --backfill or --day")
    day = None if (args.backfill or args.full_copy) else (args.day or expected_day())
    out = Path(os.environ.get("OUT_DIR", "out"))
    return export(day, out, new_run_id(), full_copy=args.full_copy)


if __name__ == "__main__":
    raise SystemExit(main())
