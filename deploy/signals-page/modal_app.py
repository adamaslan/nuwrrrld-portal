"""nwf-signals-page: nightly facts and fast scans for /dashboard/signals.

Stages built so far:
  1. facts  Python in Modal -> signal_facts, signal_snapshot (nuwrrrld.core.signals_page.store)
  2. scans  calls the portal -> fast_scans (POST /api/pipeline/fast-scans)

Not in this app yet: AI text (needs the signals-ai route) and outcomes (needs stored snapshots).

Dry run by default. Nothing is written unless you pass --live, and the live run needs owner approval.

  cd deploy/modal-backend && PYTHONPATH=. modal run ../signals-page/modal_app.py            # dry run
  cd deploy/modal-backend && PYTHONPATH=. modal run ../signals-page/modal_app.py --live     # writes; approval first

The schedule is NOT enabled in code by default. See SCHEDULE_ENABLED below.
"""
import datetime as dt
import os

import modal

ET_TZ = "America/New_York"
LAST_SLOT = dt.time(23, 25)
SCHEDULE_ENABLED = False  # flip only together with owner approval for live writes

app = modal.App("nwf-signals-page")
image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install("pandas~=2.2", "numpy~=2.1", "psycopg[binary]~=3.2", "httpx~=0.28",
                 "exchange_calendars~=4.5")
    .add_local_python_source("nuwrrrld")
)
db_secret = modal.Secret.from_name("nuwrrrld-db")              # DATABASE_URL
portal_secret = modal.Secret.from_name("nuwrrrld-precompute")  # PORTAL_PUSH_SECRET, PORTAL_URL


def call_portal(path: str, body: dict) -> dict:
    import httpx

    base = os.environ.get("PORTAL_URL", "https://financial.nuwrrrld.com").rstrip("/")
    headers = {"Authorization": f"Bearer {os.environ['PORTAL_PUSH_SECRET']}"}
    res = httpx.post(f"{base}{path}", headers=headers, json=body, timeout=300)
    res.raise_for_status()
    return res.json()


@app.function(image=image, secrets=[db_secret, portal_secret], timeout=3600, max_containers=1,
              schedule=modal.Cron("*/30 6,19-23 * * 1-6", timezone=ET_TZ) if SCHEDULE_ENABLED else None)
def nightly(dry_run: bool = True, session_override: str | None = None) -> dict:
    from nuwrrrld.calendar import TradingCalendar
    from nuwrrrld.core.signals_page import store
    from nuwrrrld.db import sync_connect

    cal = TradingCalendar()
    now = dt.datetime.now(store.ET)
    session = (dt.date.fromisoformat(session_override) if session_override
               else store.session_on_or_before(now, cal.is_session))
    sessions = cal.sessions_between(session - dt.timedelta(days=400), session)

    report: dict = {"session": session.isoformat(), "dry_run": dry_run}
    with sync_connect() as conn:
        if not store.bars_ready(conn, session):
            if now.time() >= LAST_SLOT:
                raise RuntimeError(f"no settled bars for {session}")
            return {**report, "status": "waiting for bars"}

        failed = []
        try:
            if not dry_run and store.stage_done(conn, "facts", session):
                report["facts"] = "already done"
            else:
                report["facts"] = store.run_facts(conn, session, sessions, dry_run=dry_run)
        except Exception as exc:  # one stage must not block the next
            report["facts"] = f"failed: {type(exc).__name__}: {exc}"
            failed.append("facts")

        try:
            if not dry_run and store.stage_done(conn, "scans", session):
                report["scans"] = "already done"
            else:
                digest_tickers = sorted({r["ticker"] for r in store.load_digest(
                    os.environ.get("PORTAL_URL", "https://financial.nuwrrrld.com"),
                    os.environ["PORTAL_PUSH_SECRET"]) if r.get("ticker")})
                report["scans"] = call_portal("/api/pipeline/fast-scans", {
                    "session": session.isoformat(), "tickers": digest_tickers, "dryRun": dry_run})
        except Exception as exc:
            report["scans"] = f"failed: {type(exc).__name__}: {exc}"
            failed.append("scans")

    print(report)
    if failed:
        raise RuntimeError(f"stages failed: {failed}")
    return report


@app.local_entrypoint()
def main(live: bool = False, session: str | None = None):
    print(nightly.remote(dry_run=not live, session_override=session))
