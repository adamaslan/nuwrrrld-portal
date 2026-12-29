import datetime as dt
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import export_lake as el  # noqa: E402


def test_expected_day_is_yesterday_in_et():
    now = dt.datetime(2026, 12, 7, 18, 21, tzinfo=el.ET)
    assert el.expected_day(now) == dt.date(2026, 12, 6)


def test_expected_day_uses_et_not_utc_at_midnight_utc():
    # 00:30 UTC on Dec 8 is still Dec 7 evening in New York: yesterday is Dec 6.
    now = dt.datetime(2026, 12, 8, 0, 30, tzinfo=dt.timezone.utc)
    assert el.expected_day(now) == dt.date(2026, 12, 6)


def test_partition_path_is_hive_layout_and_unique_per_run():
    t = next(x for x in el.TARGETS if x.name == "engine_structure")
    day = dt.date(2026, 12, 4)
    a = el.daily_partition(t, day, "aaaa1111")
    b = el.daily_partition(t, day, "bbbb2222")
    assert a == "gold/engine_structure/year=2026/month=12/2026-12-04-aaaa1111.parquet"
    assert a != b  # the writer cannot overwrite, so a rerun must get a new name


def test_bronze_holdfold_has_no_year_month_partition():
    t = next(x for x in el.TARGETS if x.name == "holdfold")
    assert el.daily_partition(t, dt.date(2026, 12, 4), "cafe0001") == \
        "bronze/holdfold/2026-12-04-cafe0001.parquet"


def test_zero_rows_on_weekday_fails_for_must_have_target():
    t = next(x for x in el.TARGETS if x.name == "daily_bars")
    monday = dt.date(2026, 12, 7)
    assert el.check_rows(t, monday, 0) is not None


def test_zero_rows_on_market_holiday_skips_but_an_ordinary_weekday_still_fails():
    t = next(x for x in el.TARGETS if x.name == "daily_bars")
    assert el.check_rows(t, dt.date(2026, 12, 25), 0) is None       # Friday, Christmas
    assert el.check_rows(t, dt.date(2026, 12, 24), 0) is not None   # half day, still trades
    assert el.check_rows(t, dt.date(2026, 12, 28), 0) is not None   # ordinary Monday


def test_date_outside_the_calendar_is_not_treated_as_a_holiday():
    assert el.is_market_holiday(dt.date(2126, 12, 25)) is False


def test_stale_holdfold_warns_instead_of_failing_the_export():
    t = next(x for x in el.TARGETS if x.name == "holdfold")
    assert t.must_have_rows is False
    assert el.check_rows(t, dt.date(2026, 12, 7), 0) is None


def test_zero_rows_on_weekend_is_fine():
    t = next(x for x in el.TARGETS if x.name == "holdfold")
    saturday = dt.date(2026, 12, 5)
    assert el.check_rows(t, saturday, 0) is None


def test_zero_rows_for_optional_target_is_fine_on_weekday():
    t = next(x for x in el.TARGETS if x.name == "news_score_outcomes")
    assert el.check_rows(t, dt.date(2026, 12, 7), 0) is None


def test_day_filter_is_iso_literal_and_respects_existing_where():
    t = next(x for x in el.TARGETS if x.name == "daily_bars")  # already has WHERE feed = 'sip'
    sql = el.build_sql(t, dt.date(2026, 12, 4))
    assert sql.endswith("WHERE feed = 'sip' AND bar_date >= DATE '2026-12-04' AND bar_date < DATE '2026-12-05'")
    assert sql.count(" WHERE ") == 1


def test_backfill_has_no_day_filter():
    t = next(x for x in el.TARGETS if x.name == "engine_structure")
    assert el.build_sql(t, None) == t.sql


def test_every_target_sql_is_read_only_select():
    for t in el.TARGETS:
        assert re.match(r"^\s*SELECT\b", t.sql, re.I), t.name
        assert not re.search(r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE)\b", t.sql, re.I), t.name


def test_target_names_are_unique_and_match_terraform_gold_tables():
    names = [t.name for t in el.TARGETS if t.prefix == "gold"]
    tf_default = ["engine_hits_outcomes", "news_score_outcomes", "followed_ticker_scores", "daily_bars", "engine_structure"]
    assert sorted(names) == sorted(tf_default)  # every gold prefix has a file, or BigQuery apply fails
    assert len({t.name for t in el.TARGETS}) == len(el.TARGETS)


def test_manifest_line_has_four_tab_separated_fields():
    t = next(x for x in el.TARGETS if x.name == "engine_structure")
    line = el.manifest_line("gold/x/y.parquet", Path("/o/x.parquet"), 10, 99)
    assert line.count("\t") == 3


def test_group_by_month_puts_each_row_under_its_own_month():
    cols = ["id", "bar_date"]
    rows = [(1, dt.date(2026, 10, 30)), (2, dt.date(2026, 11, 2)), (3, dt.date(2026, 10, 1))]
    g = el.group_by_month(rows, cols, "bar_date")
    assert sorted(g) == [(2026, 10), (2026, 11)]
    assert [r[0] for r in g[(2026, 10)]] == [1, 3]  # no row dropped, none moved


def test_timestamp_rows_group_by_their_own_date():
    cols = ["generated_at"]
    ts = dt.datetime(2026, 10, 12, 3, 12, tzinfo=dt.timezone.utc)
    assert el.month_of(ts) == (2026, 10)


def test_null_day_column_is_refused_not_dropped():
    import pytest
    with pytest.raises(ValueError):
        el.month_of(None)


def test_backfill_partition_label_matches_the_rows_it_holds():
    t = next(x for x in el.TARGETS if x.name == "engine_structure")
    path = el.partition_path(t, 2026, 10, "2026-10-backfill", "aaaa1111")
    assert path == "gold/engine_structure/year=2026/month=10/2026-10-backfill-aaaa1111.parquet"


def test_normalize_makes_uuid_decimal_and_jsonb_parquet_safe():
    import decimal
    import json
    import uuid
    u = uuid.UUID("5adb5163-dabc-4a2c-9e73-3fddb770419c")
    assert el.normalize(u) == "5adb5163-dabc-4a2c-9e73-3fddb770419c"
    assert el.normalize(decimal.Decimal("1.25")) == 1.25
    assert json.loads(el.normalize({"b": 1, "a": [2]})) == {"a": [2], "b": 1}
    assert el.normalize(None) is None
    assert el.normalize(dt.date(2026, 12, 4)) == dt.date(2026, 12, 4)


def test_full_copy_skips_tables_with_user_columns_and_named_exclusions():
    cols = {
        "daily_bars": ["ticker", "bar_date"],
        "watchlist_items": ["id", "user_id"],
        "disclaimer_acks": ["id", "user_agent"],
        "council_messages": ["id", "session_id", "body"],
        "public_demo_usage": ["id", "ip_hash"],
        "paper_orders": ["id", "account"],
    }
    targets, skipped = el.full_copy_targets(cols)
    assert [t.name for t in targets] == ["full/daily_bars", "full/paper_orders"]
    assert skipped == ["council_messages", "disclaimer_acks", "public_demo_usage", "watchlist_items"]


def test_full_copy_skips_tables_whose_identifiers_are_not_named_user_id():
    cols = {
        "referrals": ["referrer_user_id", "referred_user_id", "signup_ip_hash"],
        "trial_fingerprints": ["email_hash", "created_at"],
        "billing_customers": ["stripe_customer_id"],
        "webhook_events": ["provider", "event_id", "payload"],
        "rate_limits": ["bucket", "window_start", "hits"],
        "grounding_misses": ["question", "ticker"],
        "ticker_cards": ["ticker", "tokens", "bar_date"],
        "ticker_universe": ["ticker", "active"],
    }
    targets, skipped = el.full_copy_targets(cols)
    assert [t.name for t in targets] == ["full/ticker_cards", "full/ticker_universe"]
    assert len(skipped) == 6


def test_full_copy_targets_are_read_only_bronze_selects_with_no_day_filter():
    targets, _ = el.full_copy_targets({"ticker_cards": ["ticker"]})
    t = targets[0]
    assert t.prefix == "bronze" and t.day_column == ""
    assert el.build_sql(t, None) == 'SELECT * FROM public."ticker_cards"'
    assert el.partition_path(t, 0, 0, "2026-12-08", "ab12cd34") == "bronze/full/ticker_cards/2026-12-08-ab12cd34.parquet"


def test_full_copy_never_interpolates_an_odd_table_name():
    targets, skipped = el.full_copy_targets({'x"; drop table y; --': ["a"], "Mixed": ["a"]})
    assert targets == [] and len(skipped) == 2


def test_full_copy_refuses_to_combine_with_backfill_or_day():
    import pytest
    with pytest.raises(SystemExit):
        el.main(["--full-copy", "--backfill"])
    with pytest.raises(SystemExit):
        el.main(["--full-copy", "--day", "2026-12-01"])


def test_full_copy_skips_tables_holding_user_ids_under_other_column_names():
    targets, skipped = el.full_copy_targets({
        "audit_log": ["id", "actor", "target", "detail"],
        "pending_signals": ["ticker", "requested_by"],
        "some_new_queue": ["ticker", "requested_by"],
        "council_consensus": ["session_id"],
        "council_votes": ["session_id"],
    })
    assert targets == []
    assert len(skipped) == 5
