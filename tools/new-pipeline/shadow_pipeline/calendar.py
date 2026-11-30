"""Exchange calendar gate; never infer sessions from weekdays alone."""
from datetime import datetime, timezone


def market_gate(session: str, now: datetime | None = None) -> tuple[bool, str | None]:
    """Return whether XNYS is open on date, with real UTC close including early closes."""
    import exchange_calendars
    calendar = exchange_calendars.get_calendar('XNYS')
    if not calendar.is_session(session):
        return False, None
    close = calendar.session_close(session).to_pydatetime()
    return True, close.astimezone(timezone.utc).isoformat()


def require_settled(close_at: str, margin_minutes: int, now: datetime | None = None) -> None:
    """Reject incomplete daily sessions until actual close plus settlement margin."""
    from datetime import timedelta
    from .core import PipelineError
    if not isinstance(margin_minutes, int) or not 0 <= margin_minutes <= 1440:
        raise PipelineError('invalid_settlement_margin')
    current = now or datetime.now(timezone.utc)
    if current < datetime.fromisoformat(close_at) + timedelta(minutes=margin_minutes):
        raise PipelineError('market_session_not_settled')
