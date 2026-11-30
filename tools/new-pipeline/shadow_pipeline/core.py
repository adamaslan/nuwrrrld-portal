"""Provider adapters and deterministic outcome evaluation; no publication clients."""
from __future__ import annotations

import json
import math
import time
from datetime import datetime, timezone
from typing import Any

import httpx


class PipelineError(Exception):
    """A sanitized operational failure with a stable reason code."""


def utc_now() -> str:
    """Return an aware UTC timestamp."""
    return datetime.now(timezone.utc).isoformat()


def validate_bar(bar: dict, session: str) -> bool:
    """Check session and numeric OHLC integrity before analysis."""
    try:
        values = [float(bar[key]) for key in ('o', 'h', 'l', 'c', 'v')]
        o, h, low, c, volume = values
        timestamp = datetime.fromisoformat(bar['t'].replace('Z', '+00:00'))
        return (timestamp.tzinfo is not None and timestamp.date().isoformat() == session
                and all(math.isfinite(v) for v in values)
                and min(o, h, low, c) > 0 and volume >= 0
                and low <= min(o, c) <= max(o, c) <= h)
    except (KeyError, TypeError, ValueError):
        return False


class Alpaca:
    """Fetch all pages from the explicit Alpaca feed with bounded retries."""

    def __init__(self, client: Any, feed: str, adjustment: str, retries: int = 2):
        self.client, self.feed, self.adjustment = client, feed, adjustment
        self.max_retries, self.retries = retries, 0

    def fetch(self, symbols: list[str], session: str) -> dict:
        """Fetch a complete daily session, refusing repeated pagination tokens."""
        params = {'symbols': ','.join(symbols), 'timeframe': '1Day', 'start': session,
                  'end': session + 'T23:59:59Z', 'feed': self.feed,
                  'adjustment': self.adjustment, 'limit': 10000}
        bars, seen = {}, set()
        for _page in range(100):
            for attempt in range(self.max_retries + 1):
                try:
                    response = self.client.get('https://data.alpaca.markets/v2/stocks/bars', params=params)
                except (httpx.TransportError, TimeoutError, OSError):
                    if attempt == self.max_retries:
                        raise PipelineError('alpaca_transport_exhausted') from None
                    self.retries += 1
                    time.sleep(min(2 ** attempt, 4))
                    continue
                if response.status_code in (401, 403):
                    raise PipelineError('alpaca_auth_or_entitlement')
                if response.status_code == 429 or response.status_code >= 500:
                    if attempt == self.max_retries:
                        raise PipelineError('alpaca_retry_exhausted')
                    self.retries += 1
                    try:
                        delay = float(response.headers.get('Retry-After', 2 ** attempt))
                    except ValueError:
                        delay = 2 ** attempt
                    time.sleep(max(0, min(delay, 5)))
                    continue
                if response.status_code != 200:
                    raise PipelineError('alpaca_http_error')
                break
            try:
                payload = response.json()
                for symbol, rows in payload['bars'].items():
                    bars.setdefault(symbol, []).extend(rows)
                token = payload.get('next_page_token')
            except (ValueError, KeyError, TypeError, AttributeError):
                raise PipelineError('alpaca_invalid_payload') from None
            if not token:
                return bars
            if token in seen:
                raise PipelineError('alpaca_repeated_page')
            seen.add(token)
            params['page_token'] = token
        raise PipelineError('alpaca_page_limit')


ANALYSIS_SCHEMA = {'type': 'object', 'additionalProperties': False,
                   'properties': {'symbol': {'type': 'string'},
                                  'signal': {'type': 'string', 'enum': ['bullish', 'neutral', 'bearish']},
                                  'evidence_id': {'type': 'string'}},
                   'required': ['symbol', 'signal', 'evidence_id']}


class OpenRouter:
    """Bound paid calls using conservative per-attempt reservations."""

    def __init__(self, client: Any, config: dict):
        self.client, self.config = client, config
        self.reserved = 0.0
        self.usage = []

    def analyze(self, symbol: str, bar: dict) -> dict:
        """Validate structured output and exact evidence identity locally."""
        evidence = symbol + ':' + bar['t']
        prompt = json.dumps({
            'instruction': 'Classify supplied evidence only; return exact symbol and evidence_id.',
            'symbol': symbol, 'evidence_id': evidence,
            'bar': {key: bar[key] for key in ('t', 'o', 'h', 'l', 'c', 'v')}})
        prices = self.config['max_price']
        # UTF-8 byte count conservatively bounds input tokens; reserve template overhead.
        upper_cost = ((len(prompt.encode('utf-8')) + 4096) * prices['prompt']
                      + self.config['max_tokens'] * prices['completion']) / 1_000_000
        if upper_cost > self.config['max_attempt_cost_usd']:
            raise PipelineError('openrouter_attempt_reservation_too_small')
        for index, model in enumerate(self.config['models']):
            reservation = self.config['max_attempt_cost_usd']
            if self.reserved + reservation > self.config['job_budget_usd'] + 1e-12:
                raise PipelineError('openrouter_budget_exhausted')
            self.reserved += reservation
            record = {'requested_model': model, 'actual_model': 'unknown', 'provider': 'unknown',
                      'cost_usd': 'unknown', 'fallback': index > 0}
            self.usage.append(record)
            try:
                response = self.client.post('https://openrouter.ai/api/v1/chat/completions', json={
                    'model': model, 'max_tokens': self.config['max_tokens'],
                    'provider': {'require_parameters': True, 'allow_fallbacks': True, 'sort': 'price',
                                 'max_price': self.config['max_price']},
                    'response_format': {'type': 'json_schema', 'json_schema': {
                        'name': 'shadow_analysis', 'strict': True, 'schema': ANALYSIS_SCHEMA}},
                    'messages': [{'role': 'user', 'content': prompt}]})
                if response.status_code in (401, 403):
                    raise PipelineError('openrouter_auth')
                if response.status_code != 200:
                    continue
                body = response.json()
                record['actual_model'] = body.get('model', 'unknown')
                record['provider'] = body.get('provider', 'unknown')
                cost = body.get('usage', {}).get('cost')
                if isinstance(cost, (int, float)) and math.isfinite(cost) and cost >= 0:
                    record['cost_usd'] = cost
                choice = body['choices'][0]
                if choice.get('finish_reason') != 'stop':
                    continue
                result = json.loads(choice['message']['content'])
                if (set(result) == {'symbol', 'signal', 'evidence_id'} and result['symbol'] == symbol
                        and result['evidence_id'] == evidence
                        and result['signal'] in ('bullish', 'neutral', 'bearish')):
                    return result
            except (ValueError, KeyError, TypeError, IndexError, httpx.TransportError, TimeoutError, OSError):
                continue
        raise PipelineError('openrouter_invalid_or_unavailable')


def evaluate(symbols: list[str], bars: dict, analyses: dict, session: str, config: dict) -> tuple[list, dict]:
    """Evaluate unchanged eligible denominator, session freshness and critical coverage."""
    valid = {s for s in symbols if len(bars.get(s, [])) == 1 and validate_bar(bars[s][0], session)}
    total = len(symbols)
    data_coverage = len(valid) / total if total else 0
    ai_count = len(valid.intersection(analyses))
    ai_coverage = ai_count / total if total else 0
    failure_threshold = config['minimum_coverage']
    success_threshold = config['success_coverage']
    if not 0 <= failure_threshold <= success_threshold <= 1:
        raise PipelineError('invalid_coverage_thresholds')
    goals = [
        {'name': 'nonempty_universe', 'required': True, 'actual': total, 'threshold': 1, 'passed': total > 0},
        {'name': 'market_coverage', 'required': True, 'actual': data_coverage,
         'threshold': config['minimum_coverage'], 'passed': data_coverage >= config['minimum_coverage']},
        {'name': 'analysis_coverage', 'required': True, 'actual': ai_coverage,
         'threshold': config['minimum_coverage'], 'passed': ai_coverage >= config['minimum_coverage']},
        {'name': 'critical_symbols', 'required': True, 'actual': sorted(valid),
         'threshold': config['critical_symbols'], 'passed': set(config['critical_symbols']).issubset(valid)}]
    for goal in goals:
        if goal['name'] in ('market_coverage', 'analysis_coverage'):
            goal['success_threshold'] = success_threshold
            goal['severity'] = ('failed' if not goal['passed'] else
                                'warning' if goal['actual'] < success_threshold else 'success')
        else:
            goal['severity'] = 'success' if goal['passed'] else 'failed'
    return goals, {'raw': total, 'eligible': total, 'valid_market': len(valid), 'valid_analysis': ai_count,
                   'excluded': 0}
