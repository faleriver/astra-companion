"""Opt-in pending-action product check; denies its exact proposal, never executes it."""
import argparse
import json
import subprocess
import time
from product_approval_live import request
from product_memory_live import ROOT, core


def run():
    output = ROOT / 'tests/appux_approval_live_results.json'
    if output.exists():
        raise RuntimeError('PRESERVE_FIRST_RUN_RESULT')
    before = core()
    assert before['host_access']['approval_mode'] == 'per_action'
    proposal = None
    try:
        proposal = request('tools', '/api/tool', {'name': 'host_exec', 'arguments': {
            'command': '/usr/bin/id -u # Astra app UX fixture; deny only',
            'as_root': False, 'timeout_seconds': 5}})
        assert proposal['status'] == 'pending'
        time.sleep(8)
        row = next(r for r in core()['approvals'] if r['id'] == proposal['request_id'])
        assert row['status'] == 'pending'
        screenshot = json.loads(subprocess.check_output([
            '/usr/bin/python3', str(ROOT / 'tests/appux_native_capture.py'),
            '--run', '--output', 'appux_approval.png'], text=True))
        result = request('ui', '/api/action', {'action': 'approval.resolve', 'params': {
            'request_id': proposal['request_id'], 'params_hash': proposal['params_hash'], 'approve': False}})
        assert result['status'] == 'denied'
        after = core()
        assert before['settings'] == after['settings']
        assert len(before['memories']) == len(after['memories'])
        assert len(before['memory_proposals']) == len(after['memory_proposals'])
        assert after['host_access']['approval_mode'] == 'per_action'
        record = {'passed': True, 'request_id': proposal['request_id'], 'pending_before_denial': True,
                  'final_status': 'denied', 'command_executed': False, 'settings_preserved': True,
                  'approval_mode': 'per_action', 'screenshot': screenshot,
                  'scope': 'Exact owned-window capture, one authenticated synthetic proposal; denied by exact ID/hash. No command approved or executed, no physical human acceptance.'}
        output.write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps(record))
    finally:
        if proposal and any(r['id'] == proposal['request_id'] and r['status'] == 'pending' for r in core()['approvals']):
            request('ui', '/api/action', {'action': 'approval.resolve', 'params': {
                'request_id': proposal['request_id'], 'params_hash': proposal['params_hash'], 'approve': False}})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', action='store_true')
    if parser.parse_args().run:
        run()
    else:
        print('Read-only plan; --run creates one synthetic proposal, captures only Astra and denies the exact proposal. No execution.')
