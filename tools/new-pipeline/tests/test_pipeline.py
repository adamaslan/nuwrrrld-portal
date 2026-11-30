"""Fixture-backed tests for provider and outcome failure paths."""
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from shadow_pipeline.core import Alpaca, OpenRouter, PipelineError, evaluate

ROOT = Path(__file__).parents[1]
CONFIG = json.loads((ROOT / 'config/pipeline-goals.json').read_text())
FIXTURE = json.loads((ROOT / 'tests/fixtures/session.json').read_text())


class Response:
    def __init__(self, body, status=200):
        self.body, self.status_code, self.headers = body, status, {}

    def json(self):
        return self.body


class Client:
    def __init__(self, responses):
        self.responses, self.calls = iter(responses), []

    def get(self, url, **kwargs):
        self.calls.append((url, kwargs))
        return next(self.responses)

    post = get


def test_second_page_is_required_and_collected():
    client = Client([Response({'bars': {'AAPL': FIXTURE['bars']['AAPL']}, 'next_page_token': 'two'}),
                     Response({'bars': {'MSFT': FIXTURE['bars']['MSFT']}})])
    bars = Alpaca(client, 'iex', 'raw').fetch(['AAPL', 'MSFT'], '2026-10-14')
    assert set(bars) == {'AAPL', 'MSFT'}
    assert client.calls[1][1]['params']['page_token'] == 'two'
    assert client.calls[1][1]['params']['feed'] == 'iex'


def test_permission_failure_does_not_retry():
    client = Client([Response({}, 403)])
    with pytest.raises(PipelineError, match='entitlement'):
        Alpaca(client, 'sip', 'raw').fetch(['AAPL'], '2026-10-14')
    assert len(client.calls) == 1


def test_missing_page_and_stale_session_fail_goals():
    goals, counts = evaluate(['AAPL', 'MSFT'], {'AAPL': FIXTURE['bars']['AAPL']},
                             FIXTURE['analyses'], '2026-10-14', CONFIG)
    assert counts['eligible'] == 2 and counts['valid_market'] == 1
    assert not all(g['passed'] for g in goals)
    goals, _ = evaluate(['AAPL'], FIXTURE['bars'], FIXTURE['analyses'], '2026-10-15', CONFIG)
    assert not all(g['passed'] for g in goals)


def test_invalid_json_fallback_and_unknown_cost():
    valid = {'model': 'fallback', 'choices': [{'finish_reason': 'stop', 'message': {
        'content': json.dumps(FIXTURE['analyses']['AAPL'])}}]}
    client = Client([Response({'choices': [{'finish_reason': 'stop', 'message': {'content': 'bad'}}]}), Response(valid)])
    config = dict(CONFIG['openrouter'], models=['primary', 'fallback'])
    ai = OpenRouter(client, config)
    assert ai.analyze('AAPL', FIXTURE['bars']['AAPL'][0])['signal'] == 'bullish'
    assert ai.usage[1]['fallback'] and ai.usage[1]['actual_model'] == 'fallback'
    assert ai.usage[1]['cost_usd'] == 'unknown'


def test_budget_stops_before_call():
    client = Client([])
    ai = OpenRouter(client, dict(CONFIG['openrouter'], models=['model'], job_budget_usd=0))
    with pytest.raises(PipelineError, match='budget_exhausted'):
        ai.analyze('AAPL', FIXTURE['bars']['AAPL'][0])
    assert not client.calls


def test_cli_fixture_success_and_sanitized_missing_credentials(tmp_path):
    env = {k: v for k, v in os.environ.items() if k not in ('ALPACA_API_KEY', 'ALPACA_SECRET_KEY', 'OPENROUTER_API_KEY')}
    env['PYTHONPATH'] = str(ROOT)
    for execute, expected in [(False, 0), (True, 1)]:
        output = tmp_path / ('live.json' if execute else 'dry.json')
        command = [sys.executable, '-m', 'shadow_pipeline', 'run', '--output', str(output)]
        if execute:
            command.append('--execute')
        result = subprocess.run(command, env=env, capture_output=True, text=True)
        assert result.returncode == expected, result.stderr
        body = json.loads(output.read_text())
        assert body['slot'] == 'new-pipeline' and body['shadow'] is True
        assert body['completed_at'] and body['destinations'] == []
        if execute:
            assert body['diagnostics'] == ['missing_provider_credentials']


def test_atomic_daily_reservation_before_provider_calls(monkeypatch):
    from shadow_pipeline import budget
    from types import SimpleNamespace
    monkeypatch.setenv('NWF_SHADOW_BUCKET', 'fixture-shadow-bucket')
    monkeypatch.setenv('CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE', '/fixture/credential-reference')
    calls = []

    def reserve(command, **kwargs):
        marker = json.loads(Path(command[3]).read_text())
        assert marker['reserved_usd'] == CONFIG['openrouter']['daily_budget_usd']
        assert '--if-generation-match=0' in command
        calls.append(command)
        return SimpleNamespace(returncode=0, stderr='')

    monkeypatch.setattr(budget.subprocess, 'run', reserve)
    budget.reserve_daily(CONFIG, '2026-10-14', 'fixture-run')
    assert calls
    monkeypatch.setattr(budget.subprocess, 'run', lambda *a, **k: SimpleNamespace(returncode=1, stderr='412 conditionNotMet'))
    with pytest.raises(PipelineError, match='daily_budget_already_reserved'):
        budget.reserve_daily(CONFIG, '2026-10-14', 'duplicate-run')


def test_daily_budget_rejects_oversized_job_without_gcloud(monkeypatch):
    from shadow_pipeline import budget
    config = dict(CONFIG, openrouter=dict(CONFIG['openrouter'], job_budget_usd=1))
    with pytest.raises(PipelineError, match='invalid_budget_configuration'):
        budget.reserve_daily(config, '2026-10-14', 'fixture')


def test_exchange_holiday_and_early_close():
    from shadow_pipeline.calendar import market_gate
    assert market_gate('2026-12-25') == (False, None)
    assert market_gate('2026-11-27') == (True, '2026-11-27T18:00:00+00:00')


def test_closed_exchange_skips_without_credentials_or_reservation(tmp_path):
    output = tmp_path / 'holiday.json'
    env = dict(os.environ, PYTHONPATH=str(ROOT))
    result = subprocess.run([sys.executable, '-m', 'shadow_pipeline', 'run', '--execute',
                             '--session', '2026-12-25', '--output', str(output)],
                            env=env, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    body = json.loads(output.read_text())
    assert body['status'] == 'skipped_expected'
    assert body['diagnostics'] == ['exchange_closed']


def test_early_close_waits_for_settlement_margin():
    from datetime import datetime, timezone
    from shadow_pipeline.calendar import market_gate, require_settled
    _, close = market_gate('2026-11-27')
    with pytest.raises(PipelineError, match='market_session_not_settled'):
        require_settled(close, 90, datetime(2026, 11, 27, 19, 29, tzinfo=timezone.utc))
    require_settled(close, 90, datetime(2026, 11, 27, 19, 30, tzinfo=timezone.utc))


@pytest.mark.parametrize('valid_count,expected', [(97, 'warning'), (94, 'failed')])
def test_coverage_severity_bands(valid_count, expected):
    symbols = ['S' + str(index) for index in range(100)]
    config = dict(CONFIG, critical_symbols=[])
    bars = {symbol: FIXTURE['bars']['AAPL'] for symbol in symbols[:valid_count]}
    analyses = {symbol: {} for symbol in symbols[:valid_count]}
    goals, counts = evaluate(symbols, bars, analyses, '2026-10-14', config)
    coverage = [g for g in goals if g['name'] in ('market_coverage', 'analysis_coverage')]
    assert counts['eligible'] == 100
    assert all(g['severity'] == expected for g in coverage)
    assert all(g['passed'] == (expected != 'failed') for g in coverage)
