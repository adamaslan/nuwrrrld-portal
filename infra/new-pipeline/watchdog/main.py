"""Independent result watchdog; Google clients load only at request time."""
import json
import os
from datetime import datetime, timedelta, timezone
from functools import lru_cache


@lru_cache(maxsize=8)
def exchange_calendar(year: int):
    """Load the pinned offline NYSE calendar over an explicit bounded range."""
    import exchange_calendars

    return exchange_calendars.get_calendar("XNYS", start=f"{year - 1}-01-01", end=f"{year + 1}-12-31")


def expected_session(now: datetime, deadline_hour: int) -> str:
    """Return latest NYSE session whose close and UTC deadline have elapsed."""
    calendar = exchange_calendar(now.year)
    sessions = calendar.sessions_in_range((now - timedelta(days=30)).date(), now.date())
    for session in reversed(sessions):
        close = calendar.session_close(session).to_pydatetime()
        deadline = datetime.combine(session.date(), datetime.min.time(), tzinfo=timezone.utc).replace(hour=deadline_hour)
        if now >= max(close, deadline):
            return session.date().isoformat()
    raise ValueError("No completed NYSE session in the calendar search window")


def outcome_health(payload: dict, session: str) -> bool:
    """Require a successful, completed outcome for the expected session."""
    if not isinstance(payload, dict):
        return False
    if payload.get("dry_run") is not False or payload.get("slot") != "new-pipeline":
        return False
    if payload.get("status") not in {"success", "completed", "ok"}:
        return False
    completed = payload.get("completed_at")
    if not isinstance(completed, str):
        return False
    try:
        timestamp = datetime.fromisoformat(completed.replace("Z", "+00:00"))
    except ValueError:
        return False
    return timestamp.tzinfo is not None and timestamp.date().isoformat() >= session and timestamp <= datetime.now(timezone.utc)


def latest_outcome(payloads, now: datetime):
    """Select the most recent parseable terminal outcome, including failures."""
    candidates = []
    for payload in payloads:
        if not isinstance(payload, dict) or payload.get("status") not in {"success", "completed", "ok", "failed", "failure", "cancelled", "timed_out", "warning"}:
            continue
        try:
            completed = datetime.fromisoformat(payload.get("completed_at", "").replace("Z", "+00:00"))
        except (ValueError, TypeError, AttributeError):
            continue
        if completed.tzinfo is not None and completed <= now:
            candidates.append((completed, payload))
    return max(candidates, key=lambda item: item[0])[1] if candidates else None


def check() -> bool:
    """Read the expected immutable outcome and publish health as heartbeat."""
    from google.api_core.exceptions import GoogleAPIError
    from google.cloud import monitoring_v3, storage

    now = datetime.now(timezone.utc)
    session = expected_session(now, int(os.environ.get("DEADLINE_HOUR_UTC", "23")))
    prefix = f"outcomes/new-pipeline/eod-analysis/{session}/"
    healthy = False
    try:
        client = storage.Client()
        payloads = []
        for blob in client.list_blobs(os.environ["RESULT_BUCKET"], prefix=prefix):
            if not blob.name.endswith(".json"):
                continue
            try:
                payloads.append(json.loads(blob.download_as_text()))
            except (ValueError, TypeError):
                continue
        healthy = outcome_health(latest_outcome(payloads, now), session)
    except GoogleAPIError:
        healthy = False
    print(json.dumps({"severity": "INFO" if healthy else "ERROR", "event": "new_pipeline_watchdog", "session": session, "healthy": healthy}), flush=True)
    project = os.environ["PROJECT_ID"]
    series = monitoring_v3.TimeSeries()
    series.metric.type = "custom.googleapis.com/new_pipeline/watchdog_health"
    series.resource.type = "global"
    series.resource.labels["project_id"] = project
    point = monitoring_v3.Point()
    point.value.int64_value = int(healthy)
    point.interval.end_time.FromDatetime(now)
    series.points = [point]
    monitoring_v3.MetricServiceClient().create_time_series(name=f"projects/{project}", time_series=[series])
    return healthy


def application(environ, start_response):
    """Handle authenticated Scheduler calls; metric write failures fail request."""
    healthy = check()
    body = json.dumps({"healthy": healthy}).encode()
    start_response("200 OK", [("Content-Type", "application/json")])
    return [body]
