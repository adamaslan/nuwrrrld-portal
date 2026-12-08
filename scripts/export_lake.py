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
import os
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


def expected_day(now: dt.datetime | None = None) -> dt.date:
    """The last completed US trading day, approximated as yesterday in ET.

    Weekends and market holidays are not checked. A holiday on a weekday will
    produce 0 rows for must-have targets and fail the job; that is deliberate
    (loud, not silent) and is noted in the PR.
    """
    now = now or dt.datetime.now(ET)
    return (now.astimezone(ET).date() - dt.timedelta(days=1))


def is_weekday(day: dt.date) -> bool:
    return day.weekday() < 5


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


def partition_path(target: Target, day: dt.date, run_id: str) -> str:
    """Hive-style object name. Unique per run, so the append-only writer never collides.

    Example: gold/engine_structure/year=2026/month=12/2026-12-04-3f9a1c2e.parquet
    """
    if target.prefix == "bronze":
        return f"{target.prefix}/{target.name}/{day.isoformat()}-{run_id}.parquet"
    return (f"{target.prefix}/{target.name}/year={day.year:04d}/month={day.month:02d}/"
            f"{day.isoformat()}-{run_id}.parquet")


def new_run_id() -> str:
    return uuid.uuid4().hex[:8]


def check_rows(target: Target, day: dt.date, rows: int) -> str | None:
    """Return an error message if the row count breaks the rule, else None.

    must_have targets fail the job when a weekday returns 0 rows, so a stopped
    source is loud. The holdfold source has stopped (last row 2026-10-12), so it
    is a warning until its generator is fixed; a failure here would block every
    gold export, because the upload only runs after a clean export.
    """
    if rows == 0 and target.must_have_rows and is_weekday(day):
        return (f"{target.name}: 0 rows for weekday {day.isoformat()}; "
                "a weekday with no rows means the source stopped writing (or a market holiday).")
    return None


def manifest_line(target: Target, day: dt.date, run_id: str, local: Path, rows: int, nbytes: int) -> str:
    obj = partition_path(target, day, run_id)
    return f"{local}\t{obj}\t{rows}\t{nbytes}"


def export(day: dt.date | None, out_dir: Path, run_id: str) -> int:
    import psycopg
    import pyarrow as pa
    import pyarrow.parquet as pq

    url = os.environ["DATABASE_URL"]  # never printed; errors below avoid echoing it
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest: list[str] = []
    failures: list[str] = []

    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute("SET default_transaction_read_only = on")
        for target in TARGETS:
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
            table = pa.Table.from_pylist([dict(zip(cols, r)) for r in rows])
            day_stamp = day or expected_day()  # backfill: names use the run day
            local = out_dir / f"{target.name}-{run_id}.parquet"
            pq.write_table(table, local, compression="zstd")
            manifest.append(manifest_line(target, day_stamp, run_id, local, len(rows), local.stat().st_size))
            print(f"{target.name}\trows={len(rows)}\tbytes={local.stat().st_size}\tobject={partition_path(target, day_stamp, run_id)}")

    (out_dir / "manifest.tsv").write_text("\n".join(manifest) + ("\n" if manifest else ""))
    if failures:
        for f in failures:
            print(f"FAIL {f}", file=sys.stderr)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", action="store_true", help="export all history (no day filter)")
    ap.add_argument("--day", type=dt.date.fromisoformat, help="YYYY-MM-DD; default: yesterday ET")
    args = ap.parse_args(argv)
    day = None if args.backfill else (args.day or expected_day())
    out = Path(os.environ.get("OUT_DIR", "out"))
    return export(day, out, new_run_id())


if __name__ == "__main__":
    raise SystemExit(main())
