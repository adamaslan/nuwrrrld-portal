"""Conservative, create-only shared daily canary reservation."""
import json
import math
import os
import re
import subprocess
import tempfile
from datetime import datetime, timezone

from .core import PipelineError


def reserve_daily(config: dict, session: str, run_id: str) -> None:
    """Reserve the entire daily allowance before any provider call.

    The same day and same session must both be locked, preventing arbitrary session
    selection from bypassing a calendar-day cap. Failed/partial attempts retain locks.
    """
    ai = config['openrouter']
    job, daily = ai['job_budget_usd'], ai['daily_budget_usd']
    if not all(isinstance(v, (float, int)) and math.isfinite(v) and v > 0 for v in (job, daily)) or job > daily:
        raise PipelineError('invalid_budget_configuration')
    bucket = os.environ.get('NWF_SHADOW_BUCKET', '')
    if not re.fullmatch(r'[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]', bucket):
        raise PipelineError('missing_or_invalid_shadow_bucket')
    if not any(os.environ.get(key) for key in ('CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE',
                                               'GOOGLE_APPLICATION_CREDENTIALS',
                                               'CLOUDSDK_AUTH_ACCESS_TOKEN')):
        raise PipelineError('missing_gcloud_environment_credentials')
    today = datetime.now(timezone.utc).date().isoformat()
    # One call is sufficient for the normal session=today case. Separate session
    # lock also blocks the same market session on a later UTC calendar day.
    keys = [('budget/new-pipeline/' + today + '.json')]
    if session != today:
        keys.append('budget/new-pipeline/sessions/' + session + '.json')
    with tempfile.TemporaryDirectory(prefix='nwf-shadow-budget-') as temporary:
        from pathlib import Path
        marker = Path(temporary) / 'reservation.json'
        marker.write_text(json.dumps({'slot': 'new-pipeline', 'run_id': run_id,
                                      'market_session': session, 'reservation_day': today,
                                      'reserved_usd': daily}))
        for key in keys:
            try:
                outcome = subprocess.run(['gcloud', 'storage', 'cp', str(marker),
                                          'gs://' + bucket + '/' + key,
                                          '--if-generation-match=0', '--quiet'],
                                         capture_output=True, text=True, timeout=30, check=False)
            except (OSError, subprocess.TimeoutExpired):
                raise PipelineError('daily_budget_reservation_unavailable') from None
            if outcome.returncode:
                if any(code in outcome.stderr for code in ('412', 'conditionNotMet', 'PreconditionException')):
                    raise PipelineError('daily_budget_already_reserved')
                raise PipelineError('daily_budget_reservation_unavailable')
