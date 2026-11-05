"""Opt-in live WS test for a single synthetic auto-saved preference and its lifecycle."""
import argparse
import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import time
from uuid import uuid4

from websockets.asyncio.client import connect

from product_memory_live import ROOT, RUNTIME, UnixHTTP, core, event


DEFAULT_OUTPUT = ROOT / 'tests/auto_memory_live_results.json'
TERMINAL = {'completed', 'cancelled', 'timeout', 'budget_exceeded', 'incomplete', 'error'}


def core_action(name, params, expected_error=None):
    connection = UnixHTTP('localhost')
    headers = {'Authorization': 'Bearer ' + (RUNTIME / 'ui.token').read_text().strip(),
               'Content-Type': 'application/json'}
    try:
        connection.request('POST', '/api/action', json.dumps({'action': name, 'params': params}), headers)
        response = connection.getresponse()
        result = json.loads(response.read())
    finally:
        connection.close()
    if expected_error:
        assert response.status == 400 and result['error_code'] == expected_error, 'WRONG_STALE_VERSION_RESULT'
        return result['error_code']
    assert response.status == 200 and result['ok'] is True, result.get('error_code') or 'CORE_ACTION_FAILED'
    return result['data']


def open_ws():
    return connect('ws://127.0.0.1:12393/client-ws', origin='http://astra.localhost',
                   additional_headers={'Authorization': 'Bearer ' + (RUNTIME / 'backend.token').read_text().strip()},
                   max_size=8 * 1024 * 1024, open_timeout=10)


async def send(ws, payload):
    await ws.send(json.dumps(payload, ensure_ascii=False))


@asynccontextmanager
async def new_chat(history_uids, use_memory, allow_proposals):
    async with open_ws() as ws:
        initial = await event(ws, 'session-memory-settings')
        await send(ws, {'type': 'fetch-history-list'})
        known = {row['uid'] for row in (await event(ws, 'history-list'))['histories']}
        nav_id = uuid4().hex
        await send(ws, {'type': 'create-new-history', 'navigation_id': nav_id})
        policy = await event(ws, 'session-memory-settings')
        created = await event(ws, 'new-history-created', lambda row: row.get('navigation_id') == nav_id)
        history_uid = created['history_uid']
        assert history_uid and history_uid not in known and history_uid not in history_uids, 'HISTORY_UID_NOT_FRESH'
        history_uids.add(history_uid)
        assert policy['session_id'] != initial['session_id'], 'FRESH_CHAT_SESSION_NOT_ESTABLISHED'
        await send(ws, {'type': 'session-memory-settings', 'use_memory': use_memory, 'allow_proposals': allow_proposals})
        ack = await event(ws, 'session-memory-settings')
        assert ack['session_id'] == policy['session_id'], 'CHAT_SESSION_CHANGED'
        assert ack['use_memory'] is use_memory and ack['allow_proposals'] is allow_proposals, 'POLICY_NOT_ACKNOWLEDGED'
        yield ws, ack['session_id']


async def generate(ws, request_id, text):
    record = {'request_id': request_id, 'stages': [], 'models': [], 'receipts': [], 'errors': [],
              'bundle': None, 'user_message_id': None, 'reply': ''}
    started = time.monotonic()
    await send(ws, {'type': 'text-input', 'mode': 'normal', 'request_id': request_id, 'text': text})
    display = []
    try:
        async with asyncio.timeout(160):
            while True:
                row = json.loads(await ws.recv())
                if row.get('request_id') != request_id:
                    continue
                kind = row['type']
                if kind == 'generation-state':
                    record['stages'].append(row['state'])
                    if row['state'] in TERMINAL:
                        break
                elif kind == 'memory-bundle':
                    record['bundle'] = row
                elif kind == 'memory-auto-saved':
                    record['receipts'].append({key: row.get(key) for key in ('session_id', 'request_id', 'memory_id',
                                                                             'version', 'saved_memory_revision')})
                elif kind == 'transcript-entry':
                    if row.get('role') == 'user' and row.get('content') == text:
                        record['user_message_id'] = row.get('message_id')
                    elif row.get('role') == 'assistant':
                        record['reply'] = row.get('content', '')
                elif kind == 'audio':
                    display.append((row.get('display_text') or {}).get('text', ''))
                elif kind == 'backend-synth-complete':
                    await send(ws, {'type': 'frontend-playback-complete', 'request_id': request_id})
                elif kind == 'model_generation_stats':
                    record['models'].append({key: row.get(key) for key in ('model', 'digest', 'thinking_seen')})
                elif kind == 'error':
                    code = row.get('message', '')
                    record['errors'].append(code if re.fullmatch(r'[A-Z0-9_]{1,80}', code) else 'UNCLASSIFIED_BACKEND_ERROR')
    except TimeoutError:
        record['errors'].append('WS_ACCEPTANCE_TIMEOUT')
        await send(ws, {'type': 'interrupt-signal', 'request_id': request_id, 'text': ''})
    record['elapsed_seconds'] = round(time.monotonic() - started, 3)
    record['reply'] = record['reply'] or ''.join(display)
    return record


def metadata(record, marker):
    bundle = record['bundle'] or {}
    items = bundle.get('items', [])
    reply = record['reply']
    stripped = re.sub(r'\[(?:neutral|joy|happy|sad|anger|angry|surprise|fear|disgust)\]', '', reply, flags=re.I)
    recognized = stripped.strip(' \r\n。！!.“”"[]')
    return {'request_id': record['request_id'], 'stages': record['stages'], 'models': record['models'],
            'elapsed_seconds': record['elapsed_seconds'], 'errors': record['errors'], 'receipts': record['receipts'],
            'user_message_id': record['user_message_id'], 'memory_revision': bundle.get('memory_revision'),
            'bundle_enabled': bundle.get('enabled'), 'bundle_item_count': len(items),
            'fixture_bundle_items': [{key: row.get(key) for key in ('id', 'version', 'source_kind', 'content', 'short_content')}
                                     for row in items if marker in (row.get('short_content') or row.get('content') or '')],
            'reply_sha256': hashlib.sha256(reply.encode()).hexdigest(), 'reply_characters': len(reply),
            'recognized_reply': recognized if recognized in {'标题', '末尾', '无这条记忆'} else None}


def record_checks(evidence, case, checks, **extra):
    row = {'case': case, 'passed': all(checks.values()), 'checks': checks, **extra}
    evidence['cases'].append(row)
    print(json.dumps({'case': case, 'passed': row['passed'], 'checks': checks}, ensure_ascii=False), flush=True)


def core_row_matches(row, content, session, request):
    reference = row.get('source_ref') or {}
    return (row.get('source_kind') == 'auto_user_statement' and row.get('content') == content
            and reference.get('kind') == 'auto_user_statement' and reference.get('session_id') == session
            and reference.get('request_id') == request)


def model_completed(record):
    return (record['stages'][-1:] == ['completed'] and not record['errors'] and bool(record['reply'].strip())
            and bool(record['models']) and all(row.get('model') == 'gemma4:12b-it-qat' for row in record['models']))


def recall_check(evidence, case, record, marker, memory_id, version, body, revision, answer):
    summary = metadata(record, marker)
    items = (record['bundle'] or {}).get('items', [])
    match = [row for row in items if row.get('id') == memory_id]
    checks = {'model_completed': model_completed(record), 'recall_enabled': summary['bundle_enabled'] is True,
              'bundle_revision_current': summary['memory_revision'] == revision,
              'expected_version_only': (len(match) == 1 and match[0].get('version') == version
                                        and (match[0].get('short_content') or match[0].get('content')) == body)
              if version else not match and not summary['fixture_bundle_items'],
              'reply_uses_expected_preference': summary['recognized_reply'] == answer,
              'no_auto_capture_in_recall_sessions': not record['receipts']}
    record_checks(evidence, case, checks, **summary)


async def cleanup_histories(history_uids):
    if not history_uids:
        return []
    deleted = []
    async with open_ws() as ws:
        await event(ws, 'session-memory-settings')
        for history_uid in sorted(history_uids):
            nav = uuid4().hex
            await send(ws, {'type': 'delete-history', 'history_uid': history_uid, 'navigation_id': nav})
            row = await event(ws, 'history-deleted', lambda row: row.get('navigation_id') == nav)
            assert row['history_uid'] == history_uid and row['success'] is True, 'EXACT_HISTORY_CLEANUP_FAILED'
            deleted.append(history_uid)
    return deleted


async def run(output):
    if output.exists():
        raise RuntimeError('FIRST_RESULT_ALREADY_EXISTS')
    marker = 'astromem' + uuid4().hex[:10]
    original = f'我喜欢把 {marker} 放在代码示例的标题。'
    corrected = f'我喜欢把 {marker} 放在代码示例的末尾。'
    prompt = (f'只依据本轮长期记忆中关于 {marker} 的条目。这个标记应放在代码示例的标题还是末尾？'
              '只回答“标题”“末尾”或“无这条记忆”，没有条目就答“无这条记忆”。')
    evidence = {'started_at': datetime.now(timezone.utc).isoformat(), 'fixture': {'marker': marker, 'original': original,
                'corrected': corrected, 'recall_prompt': prompt}, 'cases': [], 'failure': None, 'cleanup_errors': []}
    stage = 'preflight'
    history_uids = set()
    before = None
    capture_session = None
    capture_request = uuid4().hex
    memory_id = None
    try:
        before = core()
        assert before['mt1_memory_enabled'] is True and before['settings']['enable_memory'] is True, 'MEMORY_NOT_ENABLED'
        assert before['settings']['auto_memory_enabled'] is True, 'AUTO_CAPTURE_NOT_ENABLED'
        assert before['host_access']['approval_mode'] == 'per_action', 'UNEXPECTED_APPROVAL_POLICY'
        assert all(marker not in row.get('content', '') for row in before['memories']), 'SYNTHETIC_FIXTURE_COLLISION'
        assert not any(row.get('source_kind') in ('chat_summary', 'user_message', 'model_proposal')
                       for row in before['memory_proposals']), 'USER_PREVIEWS_WOULD_BE_INVALIDATED'

        stage = 'capture'
        async with new_chat(history_uids, use_memory=False, allow_proposals=True) as (ws, capture_session):
            record = await generate(ws, capture_request, original)
        snapshot = core()
        rows = [row for row in snapshot['memories'] if core_row_matches(row, original, capture_session, capture_request)]
        row = rows[0] if len(rows) == 1 else {}
        memory_id = row.get('id')
        expected_receipt = {'session_id': capture_session, 'request_id': capture_request, 'memory_id': memory_id,
                            'version': 1, 'saved_memory_revision': before['memory_revision']}
        record_checks(evidence, stage, {
            'model_completed': model_completed(record), 'independent_recall_off_capture_on': (record['bundle'] or {}).get('session_memory_disabled') is True,
            'remembering_phase': 'remembering' in record['stages'], 'actual_durable_acceptance': bool(memory_id) and row.get('version') == 1
            and row.get('status') == 'accepted' and row.get('type') == 'preference' and row.get('scope') == {'kind': 'personal'}
            and row.get('allow_cloud') is False and row.get('source_status') == 'automatically_saved_user_statement',
            'source_bound_to_real_user_message': bool(record['user_message_id']) and (row.get('source_ref') or {}).get('message_refs')
            == [{'id': record['user_message_id'], 'kind': 'user_statement'}],
            'exact_receipt': record['receipts'] == [expected_receipt],
            'save_preserved_revision': snapshot['memory_revision'] == before['memory_revision'],
        }, **metadata(record, marker))
        assert memory_id, 'FIRST_AUTO_CAPTURE_NOT_COMMITTED'

        stage = 'fresh_session_recall'
        async with new_chat(history_uids, use_memory=True, allow_proposals=False) as (ws, first_recall_session):
            assert first_recall_session != capture_session, 'CAPTURE_SESSION_REUSED'
            recall_check(evidence, stage, await generate(ws, uuid4().hex, prompt), marker, memory_id, 1, original,
                         snapshot['memory_revision'], '标题')

        stage = 'version_bound_correction'
        rejected = core_action('memory.update', {'memory_id': memory_id, 'expected_version': 2, 'content': corrected}, 'VERSION_CONFLICT')
        update = core_action('memory.update', {'memory_id': memory_id, 'expected_version': 1, 'content': corrected})
        record_checks(evidence, stage, {'stale_update_refused': rejected == 'VERSION_CONFLICT',
                      'same_record_now_version_two': update['id'] == memory_id and update['version'] == 2 and update['content'] == corrected,
                      'revision_advanced': update['memory_revision'] > snapshot['memory_revision']},
                      memory_id=memory_id, memory_revision=update['memory_revision'])

        async with new_chat(history_uids, use_memory=True, allow_proposals=False) as (ws, corrected_session):
            stage = 'corrected_fresh_session_recall'
            assert corrected_session not in (first_recall_session, capture_session), 'FRESH_RECALL_SESSION_REUSED'
            recall_check(evidence, stage, await generate(ws, uuid4().hex, prompt), marker, memory_id, 2, corrected,
                         update['memory_revision'], '末尾')

            stage = 'version_bound_delete'
            rejected = core_action('memory.delete', {'memory_id': memory_id, 'expected_version': 1}, 'VERSION_CONFLICT')
            deletion = core_action('memory.delete', {'memory_id': memory_id, 'expected_version': 2})
            record_checks(evidence, stage, {'stale_delete_refused': rejected == 'VERSION_CONFLICT',
                          'real_record_removed': deletion['deleted'] is True and not any(row['id'] == memory_id for row in core()['memories']),
                          'revision_advanced': deletion['memory_revision'] > update['memory_revision']},
                          memory_id=memory_id, memory_revision=deletion['memory_revision'])

            stage = 'same_session_does_not_recall_deleted_memory'
            recall_check(evidence, stage, await generate(ws, uuid4().hex, prompt), marker, memory_id, None, None,
                         deletion['memory_revision'], '无这条记忆')
    except Exception as error:
        code = str(error)
        evidence['failure'] = {'stage': stage, 'type': type(error).__name__,
                               'code': code if re.fullmatch(r'[A-Z0-9_]{1,100}', code) else 'ACCEPTANCE_EXCEPTION'}
    finally:
        if before and capture_session:
            try:
                original_ids = {row['id'] for row in before['memories']}
                for row in core()['memories']:
                    if row['id'] not in original_ids and any(core_row_matches(row, body, capture_session, capture_request)
                                                              for body in (original, corrected)):
                        core_action('memory.delete', {'memory_id': row['id'], 'expected_version': row['version']})
            except Exception:
                evidence['cleanup_errors'].append('EXACT_MEMORY_CLEANUP_FAILED')
        try:
            evidence['removed_history_uids'] = await cleanup_histories(history_uids)
        except Exception:
            evidence['cleanup_errors'].append('EXACT_HISTORY_CLEANUP_FAILED')
        if before:
            try:
                after = core()
                record_checks(evidence, 'user_state_preserved', {
                    'original_memories_preserved': {row['id']: row for row in before['memories']} == {row['id']: row for row in after['memories']},
                    'original_previews_preserved': {row['id']: row for row in before['memory_proposals']}
                    == {row['id']: row for row in after['memory_proposals']},
                    'settings_preserved': after['settings'] == before['settings'],
                    'approval_policy_preserved': after['host_access']['approval_mode'] == before['host_access']['approval_mode'],
                    'all_fixture_histories_removed': set(evidence.get('removed_history_uids', [])) == history_uids,
                })
            except Exception:
                evidence['cleanup_errors'].append('FINAL_STATE_NOT_VERIFIED')
        evidence['passed'] = not evidence['failure'] and not evidence['cleanup_errors'] and all(case['passed'] for case in evidence['cases'])
        with output.open('x', encoding='utf-8') as target:
            json.dump(evidence, target, ensure_ascii=False, indent=2)
            target.write('\n')
        print(json.dumps({key: evidence[key] for key in ('passed', 'failure', 'cleanup_errors')}), flush=True)
    return evidence['passed']


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', action='store_true')
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    if args.run:
        raise SystemExit(0 if asyncio.run(run(args.output)) else 1)
