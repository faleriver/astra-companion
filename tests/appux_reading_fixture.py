"""Opt-in first-answer reading fixture on the real backend; exact-UID cleanup only.

Use upstream/Open-LLM-VTuber/.venv/bin/python tests/appux_reading_fixture.py --run.
The created history remains available for native rendering/copy verification.
--cleanup deletes only that recorded fixture after checking its exact contents.
"""
import argparse
import asyncio
from datetime import datetime, timezone
import hashlib
import json
import os
import re
import time
from uuid import uuid4

from mt1_backend_ws import opened, receive, identity_ok
from product_memory_live import ROOT, event, core

OUTPUT = ROOT / 'tests/appux_reading_fixture_results.json'
CASE = 'appux_reading_fixture_v1'
PROMPT = '【界面验证】仅用于聊天排版展示，不调用任何工具。请用一个二级标题、三条简短列表和Java代码块展示如何输出Hello Astra，结尾一个emoji。'
ID = re.compile(r'[A-Za-z0-9_-]{1,128}\Z')


def snapshot():
    state = core()
    return {'settings': state['settings'], 'memories': len(state['memories']),
            'memory_proposals': len(state['memory_proposals']),
            'approval_mode': state['host_access']['approval_mode'],
            'admin_active': state['host_access']['admin_active']}


def write(record):
    assert OUTPUT.is_file() and not OUTPUT.is_symlink() and OUTPUT.stat().st_uid == os.getuid()
    OUTPUT.write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n')


def content_hash(messages):
    content = [{'role': row.get('role'), 'content': row.get('content')} for row in messages]
    return hashlib.sha256(json.dumps(content, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


async def run():
    # A result is never overwritten by a second generated answer.
    with OUTPUT.open('x') as target:
        record = {'case': CASE, 'passed': False, 'prompt': PROMPT,
                  'timestamp_utc': datetime.now(timezone.utc).isoformat(),
                  'history_reserved_for_native': True, 'history_uid': None,
                  'scope': 'One fixed first answer on the real locked Gemma/backend and one extra WS. The prompt requests no tools; observed tool events are recorded and fail that check. No consent, voice, permission or model settings changed and no answer selection. The exact synthetic history is retained until native UI verification.'}
        json.dump(record, target, ensure_ascii=False, indent=2); target.write('\n')
    before = snapshot(); record['core_before'] = before; write(record)
    ws = await opened()
    try:
        navigation_id = uuid4().hex
        await ws.send(json.dumps({'type': 'create-new-history', 'navigation_id': navigation_id}))
        created = await event(ws, 'new-history-created', lambda row: row.get('navigation_id') == navigation_id)
        history_uid = created.get('history_uid')
        assert isinstance(history_uid, str) and ID.fullmatch(history_uid), 'INVALID_CREATED_HISTORY_UID'
        record.update(history_uid=history_uid, navigation_id=navigation_id, created_ack=created)
        write(record)
        request_id = uuid4().hex; start = time.monotonic()
        await ws.send(json.dumps({'type': 'text-input', 'mode': 'normal', 'request_id': request_id, 'text': PROMPT}))
        result = await receive(ws, request_id, start)
        record.update(result)
        # Preserve the exact history body for ownership checks during cleanup.
        load_id = uuid4().hex
        await ws.send(json.dumps({'type': 'fetch-and-set-history', 'history_uid': history_uid, 'navigation_id': load_id}))
        loaded = await event(ws, 'history-data', lambda row: row.get('history_uid') == history_uid and row.get('navigation_id') == load_id)
        messages = loaded.get('messages')
        assert isinstance(messages, list), 'INVALID_FIXTURE_HISTORY'
        record['history_contents_sha256'] = content_hash(messages)
        after = snapshot(); record['core_after'] = after
        reply = result['reply']
        checks = {'same_locked_model': identity_ok(result['generations']),
                  'terminal_completed': bool(result['stages']) and result['stages'][-1]['state'] == 'completed',
                  'no_tools': not result['tools'], 'no_errors': not result['errors'],
                  'has_heading': bool(re.search(r'^ {0,3}#{1,6}[ \t]+\S', reply, re.M)),
                  'has_list': bool(re.search(r'^ {0,3}(?:[-+*]|\d+[.)])[ \t]+\S', reply, re.M)),
                  'has_level_two_heading': bool(re.search(r'^ {0,3}##[ \t]+\S', reply, re.M)),
                  'has_three_list_items': len(re.findall(r'^ {0,3}(?:[-+*]|\d+[.)])[ \t]+\S', reply, re.M)) >= 3,
                  'has_java_fence': bool(re.search(r'^ {0,3}`{3,}java\b', reply, re.M | re.I)),
                  'has_hello_astra': 'Hello Astra' in reply,
                  'has_unicode_emoji': any(0x1F000 <= ord(char) <= 0x1FAFF or 0x2600 <= ord(char) <= 0x27BF for char in reply),
                  'settings_and_memory_preserved': before == after,
                  'created_uid_acknowledged': created['navigation_id'] == navigation_id and loaded['history_uid'] == history_uid}
        record.update(checks=checks, passed=all(checks.values()))
        write(record)
        print(json.dumps({'passed': record['passed'], 'history_uid': history_uid, 'checks': checks, 'reply': reply}, ensure_ascii=False), flush=True)
        return record['passed']
    except Exception as error:
        record['failure_type'] = type(error).__name__; record['core_after'] = snapshot(); write(record)
        raise
    finally:
        await ws.close()


async def cleanup(requested_uid=None):
    assert OUTPUT.is_file() and not OUTPUT.is_symlink() and OUTPUT.stat().st_uid == os.getuid(), 'UNTRUSTED_FIXTURE_RESULT'
    record = json.loads(OUTPUT.read_text()); uid = record.get('history_uid'); created = record.get('created_ack') or {}
    assert record.get('case') == CASE and record.get('prompt') == PROMPT, 'NOT_THIS_FIXTURE'
    assert isinstance(uid, str) and ID.fullmatch(uid), 'EMPTY_OR_INVALID_FIXTURE_UID'
    assert uid == created.get('history_uid') and record.get('navigation_id') == created.get('navigation_id'), 'FIXTURE_UID_MISMATCH'
    assert requested_uid is None or requested_uid == uid, 'NON_FIXTURE_UID_REFUSED'
    if record.get('cleanup_deleted') is True:
        print(json.dumps({'already_cleaned': True, 'history_uid': uid})); return True
    expected_hash = record.get('history_contents_sha256')
    assert isinstance(expected_hash, str) and re.fullmatch(r'[a-f0-9]{64}', expected_hash), 'FIXTURE_CONTENTS_NOT_RECORDED'
    ws = await opened()
    try:
        navigation_id = uuid4().hex
        await ws.send(json.dumps({'type': 'fetch-and-set-history', 'history_uid': uid, 'navigation_id': navigation_id}))
        loaded = await event(ws, 'history-data', lambda row: row.get('history_uid') == uid and row.get('navigation_id') == navigation_id)
        messages = loaded.get('messages'); assert isinstance(messages, list), 'INVALID_HISTORY_CONTENTS'
        assert content_hash(messages) == expected_hash, 'HISTORY_CHANGED_REFUSE_DELETE'
        assert any(row.get('role') == 'human' and row.get('content') == PROMPT for row in messages), 'NOT_FIXTURE_CONTENTS'
        await ws.send(json.dumps({'type': 'delete-history', 'history_uid': uid}))
        removed = await event(ws, 'history-deleted', lambda row: row.get('history_uid') == uid)
        assert removed.get('success') is True, 'FIXTURE_DELETE_NOT_CONFIRMED'
        record.update(cleanup_deleted=True, cleanup_ack=removed,
                      cleanup_timestamp_utc=datetime.now(timezone.utc).isoformat(), history_reserved_for_native=False)
        write(record); print(json.dumps({'cleanup_deleted': True, 'history_uid': uid})); return True
    finally:
        await ws.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(); mode.add_argument('--run', action='store_true'); mode.add_argument('--cleanup', action='store_true')
    parser.add_argument('--history-uid', help='Optional guard: must equal this fixture result UID, never an arbitrary deletion target')
    args = parser.parse_args()
    if args.run: raise SystemExit(0 if asyncio.run(run()) else 1)
    if args.cleanup: raise SystemExit(0 if asyncio.run(cleanup(args.history_uid)) else 1)
    if args.history_uid: parser.error('--history-uid is only a cleanup guard; supply --cleanup')
    print('Read-only plan. --run creates one retained synthetic reading fixture and records its first answer. --cleanup removes only its exact UID after checking the unchanged fixture contents; no other history is touched.')
