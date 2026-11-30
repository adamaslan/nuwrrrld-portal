"""Offline deadline and result contract regression checks."""
import importlib.util
import unittest
from datetime import datetime, timezone
from pathlib import Path

spec = importlib.util.spec_from_file_location("watchdog", Path(__file__).parents[1] / "watchdog/main.py")
watchdog = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watchdog)


class WatchdogTests(unittest.TestCase):
    def test_monday_before_deadline_expects_friday(self):
        now = datetime(2026, 10, 19, 22, tzinfo=timezone.utc)
        self.assertEqual(watchdog.expected_session(now, 23), "2026-10-16")

    def test_deadline_includes_today(self):
        now = datetime(2026, 10, 15, 23, tzinfo=timezone.utc)
        self.assertEqual(watchdog.expected_session(now, 23), "2026-10-15")

    def test_weekend_expects_friday(self):
        now = datetime(2026, 10, 18, 23, tzinfo=timezone.utc)
        self.assertEqual(watchdog.expected_session(now, 23), "2026-10-16")

    def test_failed_and_stale_outcomes_fail(self):
        self.assertFalse(watchdog.outcome_health({"dry_run": False, "slot": "new-pipeline", "status": "failed"}, "2026-10-14"))
        self.assertFalse(watchdog.outcome_health({"dry_run": False, "slot": "new-pipeline", "status": "success", "completed_at": "2026-10-13T23:00:00Z"}, "2026-10-14"))
        self.assertFalse(watchdog.outcome_health({"dry_run": False, "slot": "new-pipeline", "status": "success", "completed_at": "bad"}, "2026-10-14"))

    def test_success_requires_timestamp(self):
        self.assertTrue(watchdog.outcome_health({"dry_run": False, "slot": "new-pipeline", "status": "success", "completed_at": "2026-10-14T23:00:00Z"}, "2026-10-14"))
        self.assertFalse(watchdog.outcome_health({"dry_run": False, "slot": "new-pipeline", "status": "success"}, "2026-10-14"))

    def test_new_attempt_recovers_and_new_failure_supersedes_success(self):
        now = datetime(2026, 10, 15, 23, tzinfo=timezone.utc)
        success = {"dry_run": False, "slot": "new-pipeline", "status": "success", "completed_at": "2026-10-15T22:00:00Z"}
        older = {"dry_run": False, "slot": "new-pipeline", "status": "failed", "completed_at": "2026-10-15T21:00:00Z"}
        newer = {"dry_run": False, "slot": "new-pipeline", "status": "failed", "completed_at": "2026-10-15T22:30:00Z"}
        self.assertEqual(watchdog.latest_outcome([older, success], now), success)
        self.assertEqual(watchdog.latest_outcome([newer, success], now), newer)
        self.assertIsNone(watchdog.latest_outcome([{}, None], now))

    def test_dry_run_never_satisfies_health(self):
        self.assertFalse(watchdog.outcome_health({"dry_run": True, "slot": "new-pipeline", "status": "success", "completed_at": "2026-10-14T23:00:00Z"}, "2026-10-14"))

    def test_thanksgiving_2026_uses_previous_session(self):
        now = datetime(2026, 11, 26, 23, tzinfo=timezone.utc)
        self.assertEqual(watchdog.expected_session(now, 23), "2026-11-25")

    def test_black_friday_early_close_remains_a_session(self):
        now = datetime(2026, 11, 27, 23, tzinfo=timezone.utc)
        self.assertEqual(watchdog.expected_session(now, 23), "2026-11-27")
        close = watchdog.exchange_calendar(2026).session_close("2026-11-27")
        self.assertEqual(close.hour, 18)

    def test_configured_deadline_never_precedes_exchange_close(self):
        now = datetime(2026, 11, 27, 17, tzinfo=timezone.utc)
        self.assertEqual(watchdog.expected_session(now, 16), "2026-11-25")

    def test_new_warning_alerts_and_later_success_recovers(self):
        now = datetime(2026, 10, 14, 23, tzinfo=timezone.utc)
        success = {"dry_run": False, "slot": "new-pipeline", "status": "success", "completed_at": "2026-10-14T21:00:00Z"}
        warning = {"dry_run": False, "slot": "new-pipeline", "status": "warning", "completed_at": "2026-10-14T22:00:00Z"}
        self.assertEqual(watchdog.latest_outcome([success, warning], now), warning)
        self.assertFalse(watchdog.outcome_health(warning, "2026-10-14"))
        recovery = dict(success, completed_at="2026-10-14T22:30:00Z")
        selected = watchdog.latest_outcome([success, warning, recovery], now)
        self.assertEqual(selected, recovery)
        self.assertTrue(watchdog.outcome_health(selected, "2026-10-14"))
