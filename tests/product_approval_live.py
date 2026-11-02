"""Explicit native pending-card check; the synthetic command is always denied."""
import argparse
import json
from pathlib import Path
import shutil
import time
from product_memory_live import UnixHTTP, RUNTIME, ROOT, core


def request(role, path, body):
    connection = UnixHTTP('localhost')
    try:
        connection.request('POST', path, json.dumps(body), headers={
            'Authorization': 'Bearer ' + (RUNTIME / (role + '.token')).read_text().strip(),
            'Content-Type': 'application/json'})
        response = connection.getresponse(); value = json.loads(response.read())
        assert response.status == 200 and value['ok'], value.get('error_code')
        return value['data']
    finally:
        connection.close()


def run():
    before = core(); proposal = None
    assert before['host_access']['approval_mode'] == 'per_action'
    try:
        proposal = request('tools', '/api/tool', {'name': 'host_exec', 'arguments': {
            'command': '/usr/bin/id -u # Astra UI synthetic proposal; deny only',
            'as_root': False, 'timeout_seconds': 5}})
        assert proposal['status'] == 'pending'
        time.sleep(4)
        current = core()
        row = next(r for r in current['approvals'] if r['id'] == proposal['request_id'])
        assert row['status'] == 'pending'
        status = json.loads((RUNTIME / 'desktop.status.json').read_text())
        assert status['pet']['chatOpen']
        shutil.copyfile(RUNTIME / 'desktop.pet.preview.png', ROOT / 'tests/product_approval.png')
        result = request('ui', '/api/action', {'action': 'approval.resolve', 'params': {
            'request_id': proposal['request_id'], 'params_hash': proposal['params_hash'], 'approve': False}})
        assert result['status'] == 'denied'
        after = core()
        assert before['settings'] == after['settings']
        assert len(before['memories']) == len(after['memories'])
        assert len(before['memory_proposals']) == len(after['memory_proposals'])
        assert after['host_access']['approval_mode'] == 'per_action'
        record = {'passed': True, 'case': 'native_pending_card_is_readable_and_denied',
            'request_id': proposal['request_id'], 'pending_before_denial': True,
            'chat_open': True, 'final_status': 'denied', 'command_executed': False,
            'settings_preserved': True, 'approval_mode': 'per_action',
            'scope': 'One synthetic proposal; exact ID/hash denied via authenticated Core. No command approved or executed. Screenshot is owned-renderer capture; physical user confirmation not claimed.'}
        (ROOT / 'tests/product_approval_live_results.json').write_text(json.dumps(record, indent=2) + '\n')
        print(json.dumps(record))
    finally:
        if proposal:
            # A failed screenshot/check must never leave this test pending.
            rows = core()['approvals']
            if any(r['id'] == proposal['request_id'] and r['status'] == 'pending' for r in rows):
                request('ui', '/api/action', {'action': 'approval.resolve', 'params': {
                    'request_id': proposal['request_id'], 'params_hash': proposal['params_hash'], 'approve': False}})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('--run', action='store_true')
    if parser.parse_args().run: run()
    else: print('Read-only plan; --run creates one synthetic proposal and denies it, never executes a command.')
