"""Opt-in history navigation protocol checks on one authenticated local socket.

Only empty histories created by this test are deleted. No LLM, tools, memory
consent, microphone, speech setting or host permission request is made.
"""
import argparse
import asyncio
from datetime import datetime, timezone
import json
from pathlib import Path
import time
from urllib.request import Request, urlopen
from uuid import uuid4

from product_memory_live import opened, event, core, ROOT, RUNTIME

OUTPUT = ROOT / 'tests/appux_protocol_live_results.json'


async def ready():
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        try:
            token = (RUNTIME / 'backend.token').read_text().strip()
            request = Request('http://127.0.0.1:12393/health', headers={'Authorization': 'Bearer ' + token})
            with urlopen(request, timeout=1) as response:
                if response.status == 200:
                    return
        except Exception:
            pass
        await asyncio.sleep(.25)
    raise AssertionError('BACKEND_HEALTH_NOT_READY')


async def send(ws, value):
    await ws.send(json.dumps(value))


async def until_event(ws, kind, predicate=lambda _value: True):
    seen = []
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        value = json.loads(await asyncio.wait_for(ws.recv(), max(.1, deadline - time.monotonic())))
        seen.append(value.get('type'))
        if value.get('type') == kind and predicate(value):
            return value, seen
    raise AssertionError('EVENT_NOT_RECEIVED_' + kind)


async def same_session(ws, session_id):
    # The unchanged preferences request is an authoritative read/ACK, not consent.
    await send(ws, {'type': 'session-memory-settings', 'use_memory': True, 'allow_proposals': True})
    ack = await event(ws, 'session-memory-settings')
    assert ack['session_id'] == session_id, 'HISTORY_ERROR_RESET_SESSION'
    return ack['session_id']


async def run():
    if OUTPUT.exists():
        raise RuntimeError('RESULT_ALREADY_EXISTS_PRESERVE_FIRST_RUN')
    records = []
    created = set()
    ws = None
    stage = 'health'
    failure = None
    cleanup_errors = []
    before = None
    try:
        await ready()
        before = core()
        ws, initial = await opened()
        await send(ws, {'type': 'fetch-history-list'})
        listing = await event(ws, 'history-list')
        original_uids = {row['uid'] for row in listing['histories']}

        stage = 'first_unbound_bootstrap'
        await send(ws, {'type': 'create-new-history'})
        bootstrap_policy = await event(ws, 'session-memory-settings')
        bootstrap = await event(ws, 'new-history-created')
        bootstrap_uid = bootstrap['history_uid']; created.add(bootstrap_uid)
        assert bootstrap_uid and 'navigation_id' not in bootstrap
        assert bootstrap_policy['session_id'] != initial['session_id']
        records.append({'case': stage, 'passed': True, 'history_uid': bootstrap_uid,
                        'new_session_ack': True, 'navigation_id_absent': True})

        stage = 'delete_exact_bootstrap_fixture'
        cleanup_navigation = uuid4().hex
        await send(ws, {'type': 'delete-history', 'history_uid': bootstrap_uid, 'navigation_id': cleanup_navigation})
        removed = await event(ws, 'history-deleted')
        assert removed['history_uid'] == bootstrap_uid and removed['navigation_id'] == cleanup_navigation and removed['success'] is True
        created.remove(bootstrap_uid)
        records.append({'case': stage, 'passed': True})

        stage = 'bound_new_history'
        new_navigation = uuid4().hex
        await send(ws, {'type': 'create-new-history', 'navigation_id': new_navigation})
        created_policy = await event(ws, 'session-memory-settings')
        new = await event(ws, 'new-history-created')
        uid = new['history_uid']; created.add(uid)
        assert new['navigation_id'] == new_navigation and uid != bootstrap_uid
        records.append({'case': stage, 'passed': True, 'history_uid': uid,
                        'navigation_id': new_navigation})

        stage = 'load_real_empty_history'
        load_navigation = uuid4().hex
        await send(ws, {'type': 'fetch-and-set-history', 'history_uid': uid, 'navigation_id': load_navigation})
        loaded_policy = await event(ws, 'session-memory-settings')
        loaded = await event(ws, 'history-data')
        assert loaded['history_uid'] == uid and loaded['navigation_id'] == load_navigation
        assert loaded['messages'] == []
        assert loaded_policy['session_id'] != created_policy['session_id']
        session_id = loaded_policy['session_id']
        records.append({'case': stage, 'passed': True, 'messages_empty': True,
                        'real_metadata_exists': True, 'bound_history_uid': uid})

        stage = 'missing_history_error_is_bound_and_does_not_reset'
        missing = 'appux_missing_' + uuid4().hex; missing_navigation = uuid4().hex
        await send(ws, {'type': 'fetch-and-set-history', 'history_uid': missing, 'navigation_id': missing_navigation})
        rejected, seen = await until_event(ws, 'history-error')
        assert rejected == {'type': 'history-error', 'history_uid': missing,
                            'error_code': 'HISTORY_NOT_FOUND', 'navigation_id': missing_navigation}
        assert 'transcript-reset' not in seen and 'session-memory-settings' not in seen
        await same_session(ws, session_id)
        records.append({'case': stage, 'passed': True, 'error_code': rejected['error_code'],
                        'bound_uid_and_navigation': True, 'session_unchanged': True})

        stage = 'invalid_navigation_is_rejected_without_echo_or_reset'
        private_sentinel = 'PRIVATE_NAVIGATION_' + uuid4().hex + '/do-not-echo'
        await send(ws, {'type': 'create-new-history', 'navigation_id': private_sentinel})
        rejected, seen = await until_event(ws, 'history-error')
        assert rejected == {'type': 'history-error', 'error_code': 'INVALID_HISTORY_NAVIGATION'}
        assert private_sentinel not in json.dumps(rejected)
        assert 'transcript-reset' not in seen and 'session-memory-settings' not in seen
        await same_session(ws, session_id)
        records.append({'case': stage, 'passed': True, 'error_code': rejected['error_code'],
                        'private_payload_not_echoed': True, 'session_unchanged': True})

        stage = 'delete_exact_bound_fixture'
        deletion_navigation = uuid4().hex
        await send(ws, {'type': 'delete-history', 'history_uid': uid, 'navigation_id': deletion_navigation})
        deleted = await event(ws, 'history-deleted')
        assert deleted['history_uid'] == uid and deleted['navigation_id'] == deletion_navigation and deleted['success'] is True
        created.remove(uid)
        records.append({'case': stage, 'passed': True})

        stage = 'original_visible_histories_preserved'
        await send(ws, {'type': 'fetch-history-list'})
        listing = await event(ws, 'history-list')
        remaining = {row['uid'] for row in listing['histories']}
        assert original_uids.issubset(remaining), 'ORIGINAL_VISIBLE_HISTORY_REMOVED'
        assert uid not in remaining and bootstrap_uid not in remaining
        records.append({'case': stage, 'passed': True, 'original_visible_history_count': len(original_uids),
                        'test_histories_removed': True})

        stage = 'core_settings_preserved'
        after = core()
        checks = {'settings': before['settings'] == after['settings'],
                  'memories': len(before['memories']) == len(after['memories']),
                  'candidates': len(before['memory_proposals']) == len(after['memory_proposals']),
                  'approval_mode': before['host_access']['approval_mode'] == after['host_access']['approval_mode'],
                  'administrator': before['host_access']['admin_active'] == after['host_access']['admin_active']}
        assert all(checks.values()), 'CORE_SETTINGS_CHANGED'
        records.append({'case': stage, 'passed': True, 'checks': checks,
                        'settings': after['settings'], 'approval_mode': after['host_access']['approval_mode']})
    except Exception as error:
        failure = {'stage': stage, 'type': type(error).__name__, 'reason': str(error)[:240]}
    finally:
        if ws:
            for uid in list(created):
                try:
                    navigation = uuid4().hex
                    await send(ws, {'type': 'delete-history', 'history_uid': uid, 'navigation_id': navigation})
                    deleted = await event(ws, 'history-deleted', lambda value: value.get('history_uid') == uid)
                    assert deleted.get('success') is True
                    created.remove(uid)
                except Exception:
                    cleanup_errors.append({'history_uid': uid, 'code': 'EXACT_FIXTURE_CLEANUP_FAILED'})
            await ws.close()
    result = {'passed': failure is None and not cleanup_errors, 'timestamp_utc': datetime.now(timezone.utc).isoformat(),
              'records': records, 'first_failure': failure, 'cleanup_errors': cleanup_errors,
              'temporary_history_uids_remaining': sorted(created),
              'scope': 'One extra authenticated local WS, empty synthetic histories only, exact-UID cleanup. No LLM, tools, user history deletion, memory consent, voice, microphone or host permission changes. First run is never overwritten.'}
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'passed': result['passed'], 'cases': len(records), 'first_failure': failure,
                      'cleanup_errors': cleanup_errors}, ensure_ascii=False), flush=True)
    return result['passed']


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('--run', action='store_true')
    if parser.parse_args().run:
        raise SystemExit(0 if asyncio.run(run()) else 1)
    print('Read-only plan; --run uses one authenticated local socket, creates/deletes only exact empty fixtures, validates history navigation ACK/errors, never requests LLM/tools/consent changes.')
