"""Run an isolated shadow outcome; the only write is the requested local artifact."""
import argparse
import json
import os
import re
import time
from datetime import date
from pathlib import Path
from uuid import uuid4

from .calendar import market_gate, require_settled
from .budget import reserve_daily
from .core import Alpaca, OpenRouter, PipelineError, evaluate, utc_now, validate_bar


class ExpectedMarketSkip(Exception):
    """Internal control flow for an expected exchange closure."""


def main() -> int:
    """Execute the CLI, preserving required failures in a sanitized result."""
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['run'])
    parser.add_argument('--config', type=Path, default=Path(__file__).parents[1] / 'config/pipeline-goals.json')
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--symbols', default='AAPL,MSFT')
    parser.add_argument('--session', default='2026-10-14')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--dry-run', action='store_true', default=True)
    mode.add_argument('--execute', action='store_true')
    args = parser.parse_args()
    started = time.monotonic()
    github_run = os.environ.get('GITHUB_RUN_ID', '')
    github_attempt = os.environ.get('GITHUB_RUN_ATTEMPT', '')
    github_sha = os.environ.get('GITHUB_SHA', '')
    result = {'schema_version': '1.0', 'slot': 'new-pipeline', 'job': 'eod-analysis',
              'run_id': github_run if re.fullmatch(r'[0-9]{1,30}', github_run) else str(uuid4()),
              'run_attempt': int(github_attempt) if re.fullmatch(r'[1-9][0-9]{0,8}', github_attempt) else 1,
              'commit_sha': github_sha if re.fullmatch(r'[a-fA-F0-9]{40,64}', github_sha) else 'unknown', 'image_digest': 'unknown', 'market_session': args.session,
              'started_at': utc_now(), 'dry_run': not args.execute, 'shadow': True,
              'destinations': [], 'diagnostics': [], 'retries': 0, 'models': [],
              'cost': {'actual_usd': 'unknown', 'reserved_upper_bound_usd': 0},
              'counts': {'raw': 0, 'eligible': 0, 'valid_market': 0, 'valid_analysis': 0, 'excluded': 0},
              'source': {'name': 'alpaca', 'feed': 'unknown', 'as_of': None}, 'goals': []}
    try:
        config = json.loads(args.config.read_text())
        symbols = list(dict.fromkeys(s.strip().upper() for s in args.symbols.split(',') if s.strip()))
        date.fromisoformat(args.session)
        if len(symbols) > config['max_symbols'] or any(not re.fullmatch(r'[A-Z][A-Z0-9.\-]{0,14}', s) for s in symbols):
            raise PipelineError('invalid_symbol_scope')
        config['feed'] = os.environ.get('ALPACA_DATA_FEED', config['feed'])
        if config['feed'] not in ('iex', 'sip'):
            raise PipelineError('explicit_feed_required')
        result['deadline_seconds'] = config['max_runtime_seconds']
        result['source'].update(feed=config['feed'], adjustment=config['adjustment'])
        if not args.execute:
            fixture = json.loads((Path(__file__).parents[1] / 'tests/fixtures/session.json').read_text())
            bars, analyses = fixture['bars'], fixture['analyses']
            result['source']['name'] = 'alpaca_fixture'
        else:
            is_session, close = market_gate(args.session)
            result['market_close_at'] = close
            if not is_session:
                result['status'] = 'skipped_expected'
                raise ExpectedMarketSkip()
            require_settled(close, config['settlement_margin_minutes'])
            if not all(os.environ.get(k) for k in ('ALPACA_API_KEY', 'ALPACA_SECRET_KEY', 'OPENROUTER_API_KEY')):
                raise PipelineError('missing_provider_credentials')
            primary = os.environ.get('OPENROUTER_MODEL', '').strip()
            if not primary:
                raise PipelineError('missing_openrouter_model')
            models = [primary] + [m.strip() for m in os.environ.get('OPENROUTER_FALLBACK_MODELS', '').split(',') if m.strip()]
            if len(models) > 3 or any(not re.fullmatch(r'[A-Za-z0-9_./:\-]{1,160}', m) for m in models):
                raise PipelineError('invalid_openrouter_model_scope')
            config['openrouter']['models'] = list(dict.fromkeys(models))
            reserve_daily(config, args.session, result['run_id'])
            import httpx
            with httpx.Client(timeout=20, headers={'APCA-API-KEY-ID': os.environ['ALPACA_API_KEY'],
                                                   'APCA-API-SECRET-KEY': os.environ['ALPACA_SECRET_KEY']}) as client:
                alpaca = Alpaca(client, config['feed'], config['adjustment'])
                bars = alpaca.fetch(symbols, args.session)
                result['retries'] = alpaca.retries
            analyses = {}
            with httpx.Client(timeout=20, headers={'Authorization': 'Bearer ' + os.environ['OPENROUTER_API_KEY']}) as client:
                ai = OpenRouter(client, config['openrouter'])
                for symbol in symbols:
                    if time.monotonic() - started >= config['max_runtime_seconds']:
                        raise PipelineError('runtime_deadline')
                    if len(bars.get(symbol, [])) == 1 and validate_bar(bars[symbol][0], args.session):
                        try:
                            analyses[symbol] = ai.analyze(symbol, bars[symbol][0])
                        except PipelineError as error:
                            result['diagnostics'].append(str(error))
                result['models'] = ai.usage
                result['cost']['reserved_upper_bound_usd'] = ai.reserved
                if ai.usage and all(isinstance(u['cost_usd'], (int, float)) for u in ai.usage):
                    result['cost']['actual_usd'] = sum(u['cost_usd'] for u in ai.usage)
        result['goals'], result['counts'] = evaluate(symbols, bars, analyses, args.session, config)
        timestamps = [rows[0]['t'] for symbol, rows in bars.items() if symbol in symbols and len(rows) == 1 and validate_bar(rows[0], args.session)]
        result['source']['as_of'] = min(timestamps) if timestamps else None
        result['status'] = ('failed' if any(g['severity'] == 'failed' for g in result['goals']) else
                            'warning' if any(g['severity'] == 'warning' for g in result['goals']) else 'success')
    except ExpectedMarketSkip:
        result['diagnostics'].append('exchange_closed')
    except (PipelineError, ValueError, KeyError, TypeError, OSError) as error:
        result['status'] = 'failed'
        result['diagnostics'].append(str(error) if isinstance(error, PipelineError) else 'configuration_or_input_error')
    except ImportError:
        result['status'] = 'failed'
        result['diagnostics'].append('missing_httpx_dependency')
    result['state'] = result['status']
    result['completed_at'] = utc_now()
    result['runtime_seconds'] = round(time.monotonic() - started, 3)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    # Exclusive creation avoids replacing any existing result or credential file.
    with args.output.open('x') as output:
        json.dump(result, output, indent=2, allow_nan=False)
        output.write('\n')
    print(json.dumps({'status': result['status'], 'slot': 'new-pipeline', 'dry_run': not args.execute}))
    return 1 if result['status'] == 'failed' else 0


if __name__ == '__main__':
    raise SystemExit(main())
