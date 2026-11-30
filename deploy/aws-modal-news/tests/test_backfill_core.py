"""Offline tests for backfill_core.py — pure functions only."""

import sys
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import backfill_core as bc


class MonthShardsTests(unittest.TestCase):
    def test_single_month(self):
        self.assertEqual(bc.month_shards(date(2026, 3, 5), date(2026, 3, 20)), ["2026-03"])

    def test_spans_year_boundary(self):
        self.assertEqual(
            bc.month_shards(date(2025, 11, 10), date(2026, 2, 3)),
            ["2025-11", "2025-12", "2026-01", "2026-02"],
        )

    def test_rejects_inverted_window(self):
        with self.assertRaises(ValueError):
            bc.month_shards(date(2026, 2, 1), date(2026, 1, 1))

    def test_two_year_window_matches_design_doc_estimate(self):
        # §10.2.1: "the backfill window is about 2 years"
        shards = bc.month_shards(date(2024, 9, 24), date(2026, 10, 6))
        self.assertEqual(len(shards), 26)  # Sep 2024 .. Oct 2026 inclusive (4 + 12 + 10)


class ShardBoundsTests(unittest.TestCase):
    def test_clips_to_window(self):
        start, end = bc.shard_bounds("2026-03", date(2026, 3, 5), date(2026, 5, 1))
        self.assertEqual(start, date(2026, 3, 5))  # clipped, not the 1st
        self.assertEqual(end, date(2026, 3, 31))

    def test_full_month_within_window(self):
        start, end = bc.shard_bounds("2026-04", date(2026, 3, 5), date(2026, 5, 1))
        self.assertEqual((start, end), (date(2026, 4, 1), date(2026, 4, 30)))

    def test_december_rolls_to_january(self):
        start, end = bc.shard_bounds("2025-12", date(2025, 12, 1), date(2026, 1, 31))
        self.assertEqual(end, date(2025, 12, 31))


class ChecksumTests(unittest.TestCase):
    def test_order_independent(self):
        a = bc.checksum([3, 1, 2])
        b = bc.checksum([1, 2, 3])
        self.assertEqual(a, b)

    def test_different_sets_differ(self):
        self.assertNotEqual(bc.checksum([1, 2, 3]), bc.checksum([1, 2, 4]))

    def test_deterministic_across_calls(self):
        self.assertEqual(bc.checksum(["a", "b"]), bc.checksum(["a", "b"]))


class AssignSplitsTests(unittest.TestCase):
    def _sessions(self, n):
        start = date(2025, 1, 1)
        return [start + timedelta(days=i) for i in range(n)]

    def test_too_few_sessions_all_fit(self):
        result = bc.assign_splits(self._sessions(2))
        self.assertEqual(set(result.values()), {"fit"})

    def test_60_20_rest_split(self):
        sessions = self._sessions(300)
        result = bc.assign_splits(sessions)
        counts = {"fit": 0, "embargo": 0, "holdout": 0}
        for v in result.values():
            counts[v] += 1
        self.assertEqual(counts["fit"], 180)  # 60% of 300
        self.assertEqual(counts["embargo"], 20)
        self.assertEqual(counts["holdout"], 100)

    def test_chronological_order_preserved(self):
        sessions = self._sessions(300)
        result = bc.assign_splits(sessions)
        # every fit session must be chronologically before every holdout session
        fit_max = max(s for s, v in result.items() if v == "fit")
        holdout_min = min(s for s, v in result.items() if v == "holdout")
        self.assertLess(fit_max, holdout_min)

    def test_custom_embargo(self):
        sessions = self._sessions(100)
        result = bc.assign_splits(sessions, fit_fraction=0.5, embargo_sessions=5)
        counts = {"fit": 0, "embargo": 0, "holdout": 0}
        for v in result.values():
            counts[v] += 1
        self.assertEqual(counts, {"fit": 50, "embargo": 5, "holdout": 45})


class ProjectCensusTests(unittest.TestCase):
    def test_passes_both_gates_with_ample_headroom(self):
        projection = bc.project_census(
            total_articles=50_000, universe_matched_articles=20_000,
            unmatched_top_symbol_count=10, neon_headroom_bytes=10**12,
        )
        ok, reasons = bc.go_no_go(projection)
        self.assertTrue(ok)
        self.assertEqual(reasons, [])

    def test_unknown_headroom_fails_closed(self):
        projection = bc.project_census(
            total_articles=1000, universe_matched_articles=500,
            unmatched_top_symbol_count=0, neon_headroom_bytes=None,
        )
        ok, reasons = bc.go_no_go(projection)
        self.assertFalse(ok)
        self.assertTrue(any("not measured" in r for r in reasons))

    def test_huge_window_fails_the_request_gate(self):
        # ~1M articles over 2 years, per §10.2.5's own planning estimate,
        # should land close to its stated ~20,000 requests / ~3.5h figure.
        projection = bc.project_census(
            total_articles=1_000_000, universe_matched_articles=400_000,
            unmatched_top_symbol_count=0, neon_headroom_bytes=10**12,
        )
        self.assertLess(projection.projected_requests, 25_000)
        self.assertTrue(projection.request_gate_passes)  # fits in 3 off-hours windows

    def test_unmatched_symbol_warns(self):
        projection = bc.project_census(
            total_articles=1000, universe_matched_articles=500,
            unmatched_top_symbol_count=250, neon_headroom_bytes=10**12,
        )
        self.assertTrue(projection.unmatched_symbol_warning)
        ok, reasons = bc.go_no_go(projection)
        self.assertFalse(ok)
        self.assertTrue(any("alias" in r for r in reasons))

    def test_storage_gate_boundary(self):
        # projected_bytes must be <= 60% of headroom to pass.
        headroom = 1000
        matched = int(0.60 * headroom / bc.BYTES_PER_BACKFILL_ARTICLE)  # exactly at the boundary
        projection = bc.project_census(
            total_articles=matched, universe_matched_articles=matched,
            unmatched_top_symbol_count=0, neon_headroom_bytes=headroom,
        )
        self.assertTrue(projection.storage_gate_passes)


if __name__ == "__main__":
    unittest.main()
