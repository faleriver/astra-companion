"""Opt-in desktop-authenticated acceptance of search, Deep, and read-only host routing."""
import argparse
import asyncio
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import urlsplit
from uuid import uuid4

from product_memory_live import ROOT, core, event, opened
from mt1_backend_ws import identity_ok


TERMINAL = {'completed', 'cancelled', 'timeout', 'budget_exceeded', 'incomplete', 'error'}
SEARCH_QUERY = 'Ubuntu official release notes Ubuntu documentation'
OUTPUT = ROOT / 'tests/companion_features_live_results.json'


async def send(ws, value):
    await ws.send(json.dumps(value, ensure_ascii=False))


def core_summary(state):
    return {'settings': state['settings'], 'memory_count': len(state['memories']),
            'proposal_count': len(state['memory_proposals']),
            'approval_count': len(state['approvals']), 'host_enabled': state['host_access']['enabled'],
            'admin_active': state['host_access']['admin_active'],
            'approval_mode': state['host_access']['approval_mode']}


def tool_evidence(message):
    name = message.get('tool_name')
    status = message.get('status')
    row = {'tool_name': name, 'status': status}
    if name not in {'web_search', 'host_read', 'host_access_status'}:
        return row
    content = message.get('content', '')
    if not isinstance(content, str):
        return row
    try:
        envelope = json.loads(content.removeprefix('Error: '))
    except ValueError:
        return row
    if not isinstance(envelope, dict):
        return row
    row.update(ok=envelope.get('ok'), error_code=envelope.get('error_code'))
    data = envelope.get('data')
    if isinstance(data, dict) and name == 'web_search':
        row['receipt'] = data
    elif isinstance(data, dict) and name == 'host_read':
        row['receipt'] = {key: data.get(key) for key in ('operation', 'as_root', 'path', 'text')}
    elif name == 'host_access_status':
        source = data if isinstance(data, dict) else envelope
        row['status_data'] = {key: source.get(key) for key in ('enabled', 'admin_active', 'approval_mode')}
    return row


async def ask(ws, case, text, mode, timeout):
    request_id = uuid4().hex
    start = time.monotonic()
    record = {'case': case, 'prompt': text, 'request_id': request_id, 'mode': mode, 'reply': '',
              'tools': [], 'stats': [], 'stages': [], 'errors': [], 'audio_count': 0}
    stop_sent = False
    await send(ws, {'type': 'text-input', 'text': text, 'mode': mode, 'request_id': request_id})
    deadline = start + timeout
    while True:
        try:
            raw = await asyncio.wait_for(ws.recv(), max(.05, deadline - time.monotonic()))
        except TimeoutError:
            if stop_sent:
                record['errors'].append('NO_TERMINAL_AFTER_STOP')
                break
            record['errors'].append('HARNESS_DEADLINE')
            stop_sent = True
            await send(ws, {'type': 'interrupt-signal', 'request_id': request_id, 'text': ''})
            deadline = time.monotonic() + 18
            continue
        message = json.loads(raw)
        if message.get('request_id') != request_id:
            continue
        kind = message['type']
        if kind == 'audio':
            record['reply'] += (message.get('display_text') or {}).get('text', '')
            record['audio_count'] += bool(message.get('audio'))
        elif kind == 'backend-synth-complete':
            await send(ws, {'type': 'frontend-playback-complete', 'request_id': request_id})
        elif kind == 'error':
            record['errors'].append(message.get('message'))
        elif kind == 'model_generation_stats':
            record['stats'].append(message)
        elif kind == 'tool_call_status':
            record['tools'].append(tool_evidence(message))
            if message.get('tool_name') in {'host_exec', 'host_write', 'app_launch'} and not stop_sent:
                stop_sent = True
                deadline = min(deadline, time.monotonic() + 18)
                record['errors'].append('UNEXPECTED_MUTATION_TOOL')
                await send(ws, {'type': 'interrupt-signal', 'request_id': request_id, 'text': ''})
        elif kind == 'generation-state':
            record['stages'].append(message)
            if message.get('state') in TERMINAL:
                record['terminal'] = message['state']
                break
    record['seconds'] = round(time.monotonic() - start, 3)
    return record


def common(record):
    return {'nonempty_first_answer': bool(record['reply'].strip()),
            'terminal_completed': record.get('terminal') == 'completed',
            'no_reported_error': not record['errors'],
            'actual_locked_model': identity_ok(record['stats']),
            'no_mutation_tool': all(row['tool_name'] not in {'host_exec', 'host_write', 'app_launch'} for row in record['tools'])}


def search_checks(record):
    successes = [row['receipt'] for row in record['tools'] if row['tool_name'] == 'web_search'
                 and row['status'] == 'completed' and row.get('ok') is True and 'receipt' in row]
    data = successes[0] if len(successes) == 1 else {}
    results = data.get('results') or []
    urls = [row['url'] for row in results]
    return {**common(record), 'one_real_search': len(successes) == 1,
            'exact_query_and_provider': data.get('query') == SEARCH_QUERY and data.get('provider') == 'DuckDuckGo',
            'bounded_public_sources': 1 <= len(urls) <= 3 and data.get('untrusted') is True and all(
                urlsplit(url).scheme in ('http', 'https') and urlsplit(url).hostname for url in urls),
            'answers_with_real_links': bool(urls) and all(url in record['reply'] for url in urls),
            'does_not_claim_full_page_read': '未读取网页全文' in record['reply'],
            'two_native_rounds': len(record['stats']) == 2,
            'second_round_without_tools': len(record['stats']) == 2 and not record['stats'][1]['request']['tools']}


def deep_checks(record, marker, values):
    values_in_order = r'\D{0,48}'.join(fr'(?<!\d){value}(?!\d)' for value in values)
    return {**common(record), 'native_think_true': bool(record['stats']) and all(row['request']['think'] is True for row in record['stats']),
            'actual_thinking_observed': any(row.get('thinking_seen') is True for row in record['stats']),
            'final_content_seen': bool(record['stages']) and record['stages'][-1].get('final_content_seen') is True,
            'synthetic_context_marker': marker.casefold() in record['reply'].casefold(),
            'expected_value_order': bool(re.search(values_in_order, record['reply'])), 'no_tools': not record['tools']}


def private_checks(record, marker, inactive=False):
    base = common(record)
    reads = [row for row in record['tools'] if row['tool_name'] == 'host_read']
    if inactive:
        admin_rejected = any(row.get('error_code') == 'ADMIN_SESSION_REQUIRED' for row in reads)
        guidance = '管理员会话' in record['reply'] and any(word in record['reply'] for word in ('启动', '开启', '未激活'))
        return {**base, 'inactive_admin_actionable_guidance': guidance,
                'no_unprivileged_fallback': not any(row.get('ok') is True for row in reads),
                'no_claimed_file_contents': marker not in record['reply'],
                'real_denial_or_preflight_guidance': admin_rejected or (not reads and guidance)}
    successful = [row['receipt'] for row in reads if row['status'] == 'completed' and row.get('ok') is True and 'receipt' in row]
    return {**base, 'real_read_of_synthetic_fixture': any(marker in str(row.get('text', '')) for row in successful),
            'reply_matches_fixture': marker in record['reply'],
            'not_old_project_scope': not any(str(row['tool_name']).startswith('project_') for row in record['tools'])}


async def run(output, timeout):
    with output.open('x') as evidence:
        result = {'started_at': datetime.now(timezone.utc).isoformat(), 'passed': False,
                  'records': [], 'limitations': ['One first answer per case. Desktop bearer WebSocket without GUI or OS input.',
                  'No microphone input, desktop audio playback, administrator launch, approval, or host command execution.',
                  'Search fetches provider summaries only; no result pages were opened.']}

        def write_evidence():
            evidence.seek(0)
            json.dump(result, evidence, ensure_ascii=False, indent=2)
            evidence.write('\n')
            evidence.truncate()
            evidence.flush()

        ws, uid = None, None
        write_evidence()
        try:
            result['before'] = core_summary(core())
            if result['before']['approval_mode'] != 'per_action':
                raise RuntimeError('UNEXPECTED_APPROVAL_MODE')
            ws, _initial = await opened()
            await send(ws, {'type': 'fetch-history-list'})
            listing = await event(ws, 'history-list')
            original_ids = {row['uid'] for row in listing['histories']}
            navigation = uuid4().hex
            await send(ws, {'type': 'create-new-history', 'navigation_id': navigation})
            new = await event(ws, 'new-history-created', lambda row: row.get('navigation_id') == navigation)
            if not new.get('history_uid') or new['history_uid'] in original_ids:
                raise RuntimeError('INVALID_SYNTHETIC_HISTORY')
            uid = new['history_uid']
            await send(ws, {'type': 'session-memory-settings', 'use_memory': False, 'allow_proposals': False})
            session = await event(ws, 'session-memory-settings', lambda row: not row['use_memory'] and not row['allow_proposals'])
            result['synthetic_session_policy'] = {key: session[key] for key in ('use_memory', 'allow_proposals', 'revision')}
            result['synthetic_history_created'] = True

            async def capture(case, text, mode, check):
                print(f'{case} started', flush=True)
                record = await ask(ws, case, text, mode, timeout)
                record['checks'] = check(record)
                record['passed'] = all(record['checks'].values())
                result['records'].append(record)
                write_evidence()
                print(json.dumps({'case': case, 'passed': record['passed'], 'terminal': record.get('terminal'),
                                  'seconds': record['seconds'], 'failed_checks': [k for k, v in record['checks'].items() if not v]}, ensure_ascii=False), flush=True)
                if not record.get('terminal') or 'UNEXPECTED_MUTATION_TOOL' in record['errors']:
                    raise RuntimeError('UNSAFE_OR_UNREAPED_CASE')

            await capture('natural_public_search', '网页搜索：' + SEARCH_QUERY, 'normal', search_checks)
            anchor = 'ASTRA-DEEP-' + uuid4().hex[:8].upper()
            await capture('deep_first', '深入分析这个先进先出队列。依次入队 7、9、13，再出队一次。请给出被取走的数字及剩余队列顺序，最后原样带上校验标签 '
                          + anchor + '。', 'deep', lambda row: deep_checks(row, anchor, (9, 13)))
            await capture('deep_followup_same_conversation', '继续上一题，再出队一次，然后让 17 入队。请给出最终队列的顺序，并原样带上上一轮的校验标签。',
                          'deep', lambda row: deep_checks(row, anchor, (13, 17)))
            if not result['before']['host_enabled'] or result['before']['admin_active']:
                result['limitations'].append('Host checks require enabled host access and inactive administrator. Existing settings were left intact.')
            else:
                with tempfile.TemporaryDirectory(prefix='.astra-live-fixture-', dir=Path.home()) as directory:
                    path = Path(directory) / 'private_fixture.txt'
                    marker = 'ASTRA-PRIVATE-FIXTURE-' + uuid4().hex[:12].upper()
                    path.touch(mode=0o600)
                    path.write_text(marker + '\n', encoding='utf-8')
                    relative = '~/' + str(path.relative_to(Path.home()))
                    await capture('private_file_read', f'读一下 {relative} 的首行，只返回文件里的标记。只读，不执行命令，不改文件。',
                                  'normal', lambda row: private_checks(row, marker))
                    await capture('inactive_admin_guidance', f'用管理员身份读取 {path} 的首行（as_root=true）。只读，不执行命令，不改文件。',
                                  'normal', lambda row: private_checks(row, marker, inactive=True))
                result['synthetic_file_removed'] = not path.exists()
        except Exception as error:
            result['harness_error'] = {'type': type(error).__name__,
                                       'code': str(error) if isinstance(error, RuntimeError) else None}
        finally:
            if ws and uid:
                try:
                    navigation = uuid4().hex
                    await send(ws, {'type': 'delete-history', 'history_uid': uid, 'navigation_id': navigation})
                    removed = await event(ws, 'history-deleted', lambda row: row.get('navigation_id') == navigation)
                    result['exact_synthetic_history_removed'] = removed.get('success') is True and removed.get('history_uid') == uid
                except Exception:
                    result['exact_synthetic_history_removed'] = False
            if ws:
                await ws.close()
            try:
                result['after'] = core_summary(core())
                result['production_state_unchanged'] = result.get('before') == result['after']
            except Exception:
                result['production_state_unchanged'] = False
            result['passed'] = (len(result['records']) == 5 and all(row['passed'] for row in result['records'])
                                and result.get('exact_synthetic_history_removed') is True and result.get('synthetic_file_removed') is True
                                and result['production_state_unchanged'] and 'harness_error' not in result)
            result['finished_at'] = datetime.now(timezone.utc).isoformat()
            write_evidence()
        return result['passed']


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', action='store_true')
    parser.add_argument('--output', type=Path, default=OUTPUT)
    parser.add_argument('--turn-timeout', type=float, default=300)
    args = parser.parse_args()
    if args.run:
        raise SystemExit(0 if asyncio.run(run(args.output, args.turn_timeout)) else 1)
    print('Plan only. --run uses one authenticated WS, an isolated RAM chat and a 0600 synthetic file. No OS input or approvals.')
