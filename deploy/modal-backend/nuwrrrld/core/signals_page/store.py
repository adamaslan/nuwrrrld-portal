"""The only database and digest I/O for the signals-page job. Pure logic lives in the sibling modules.

Writes go to `precomputed_ai` only, and only when dry_run is False. Every read here is read-only.
"""
from __future__ import annotations

import datetime as dt
import json
import os
from zoneinfo import ZoneInfo

import pandas as pd

from nuwrrrld.core.signals_page import constants as K
from nuwrrrld.core.signals_page.facts import build_facts_payload

ET = ZoneInfo("America/New_York")
SETTLED_AFTER = dt.time(16, 15)   # bars stored before this are a partial midday load
BAR_LOOKBACK = 300
FACTS_VERSION = "2026-12-30.1"

# Stage -> the precomputed_ai kind its output lands in. A stage with a stored asOf equal to
# the session is done, so a rerun skips it.
STAGE_KIND = {"facts": "signal_facts", "scans": "fast_scans"}

BARS_READY_SQL = """
SELECT 1 FROM daily_bars
WHERE ticker = 'SPY' AND feed = 'sip' AND bar_date = %(session)s
  AND fetched_at >= (%(session)s::date + time '16:15') AT TIME ZONE 'America/New_York'
"""

BARS_SQL = """
SELECT ticker, bar_date::text AS d, open, high, low, close, volume FROM (
  SELECT *, row_number() OVER (PARTITION BY ticker ORDER BY bar_date DESC) AS rn
  FROM daily_bars
  WHERE feed = 'sip' AND bar_date <= %(session)s AND ticker = ANY(%(tickers)s)
) s WHERE rn <= %(lookback)s ORDER BY ticker, bar_date
"""

SAVE_SQL = """
INSERT INTO precomputed_ai (kind, subject, payload, model, generated_at)
VALUES (%(kind)s, %(subject)s, %(payload)s::jsonb, NULL, now())
ON CONFLICT (kind, subject) DO UPDATE
  SET payload = EXCLUDED.payload, generated_at = EXCLUDED.generated_at
"""


def session_on_or_before(now: dt.datetime, is_session) -> dt.date:
    """The last completed session at `now`. Today counts only after the bars settle at 16:15 ET."""
    local = now.astimezone(ET)
    today = local.date()
    if is_session(today) and local.time() >= SETTLED_AFTER:
        return today
    probe = today - dt.timedelta(days=1)
    while not is_session(probe):
        probe -= dt.timedelta(days=1)
    return probe


def bars_ready(conn, session: dt.date) -> bool:
    """True once SPY's SIP bar for the session was stored after the settle time (not a midday partial)."""
    with conn.cursor() as cur:
        cur.execute(BARS_READY_SQL, {"session": session})
        return cur.fetchone() is not None


def stage_done(conn, stage: str, session: dt.date) -> bool:
    kind = STAGE_KIND.get(stage)
    if kind is None:
        return False
    with conn.cursor() as cur:
        cur.execute("SELECT payload->>'asOf' AS asof FROM precomputed_ai WHERE kind = %s AND subject = 'latest'",
                    (kind,))
        row = cur.fetchone()
    return row is not None and row["asof"] == session.isoformat()


def load_bars(conn, tickers: list[str], session: dt.date, lookback: int = BAR_LOOKBACK) -> dict[str, pd.DataFrame]:
    """Up to `lookback` SIP bars per ticker, ending at the session. Returns {ticker: frame indexed by date}."""
    if not tickers:
        return {}
    with conn.cursor() as cur:
        cur.execute(BARS_SQL, {"session": session, "tickers": tickers, "lookback": lookback})
        rows = cur.fetchall()
    out: dict[str, list[dict]] = {}
    for r in rows:
        out.setdefault(r["ticker"], []).append(r)
    frames = {}
    for t, rs in out.items():
        df = pd.DataFrame(rs)
        df.index = pd.to_datetime(df["d"])
        frames[t] = df[["open", "high", "low", "close", "volume"]].astype(float)
    return frames


def load_digest(portal_url: str, push_secret: str) -> list[dict]:
    """The digest the page shows, read through the same route with the push secret. Returns signal rows."""
    import httpx

    res = httpx.get(f"{portal_url.rstrip('/')}/api/signals/digest",
                    headers={"Authorization": f"Bearer {push_secret}"}, timeout=60)
    res.raise_for_status()
    return list(res.json().get("signals", []))


def load_previous_snapshot(conn, session: dt.date) -> tuple[dt.date | None, dict | None]:
    """The most recent stored signal_snapshot before this session, for P15 and P18."""
    with conn.cursor() as cur:
        cur.execute("SELECT subject, payload FROM precomputed_ai WHERE kind = 'signal_snapshot' "
                    "AND subject < %s ORDER BY subject DESC LIMIT 1", (session.isoformat(),))
        row = cur.fetchone()
    if row is None:
        return None, None
    return dt.date.fromisoformat(row["subject"]), row["payload"]


def save(conn, kind: str, subject: str, payload: dict) -> None:
    with conn.cursor() as cur:
        cur.execute(SAVE_SQL, {"kind": kind, "subject": subject, "payload": json.dumps(payload)})


def run_facts(conn, session: dt.date, sessions: list[dt.date], dry_run: bool = True,
              digest_rows: list[dict] | None = None, portal_url: str | None = None,
              push_secret: str | None = None) -> dict:
    """Stage 1: build signal_facts and signal_snapshot for the session. Raises when coverage is below the bar."""
    rows = digest_rows if digest_rows is not None else load_digest(
        portal_url or os.environ.get("PORTAL_URL", "https://financial.nuwrrrld.com"),
        push_secret or os.environ["PORTAL_PUSH_SECRET"])
    tickers = sorted({str(r.get("ticker", "")) for r in rows if r.get("ticker")})
    bars = load_bars(conn, tickers + ["SPY"], session)
    spy = bars.pop("SPY", None)
    prev_session, prev_snapshot = load_previous_snapshot(conn, session)
    prev_expected = set(prev_snapshot) if prev_snapshot else None

    out = build_facts_payload(session, rows, bars, spy, prev_snapshot, prev_expected, FACTS_VERSION, sessions)
    cov = out["payload"]["coverage"]
    summary = {"session": session.isoformat(), "tickers": len(tickers), "facts": len(out["payload"]["tickers"]),
               "errors": len(out["payload"]["errors"]), "coverage_ok": cov["ok"], "previous": str(prev_session)}
    if not cov["ok"]:
        raise RuntimeError(f"coverage below {K.COVERAGE_MIN_PRESENT:.0%}: {summary}")
    if not dry_run:
        save(conn, "signal_facts", "latest", out["payload"])
        save(conn, "signal_snapshot", session.isoformat(), out["snapshot"])
    return summary
