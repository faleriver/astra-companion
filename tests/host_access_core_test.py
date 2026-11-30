"""Synthetic full-host capability, approval durability and cancellation tests.

All filesystem writes and commands target pytest temporary directories. No
privilege is acquired and the real administrator broker is never activated.
"""
from concurrent.futures import ThreadPoolExecutor
import asyncio
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import threading
import time

import pytest
import httpx
from astra_core.core import Core
from astra_core.host_access import HostAccess
from astra_core.security import CoreError
from astra_core.server import create_app


class Admin:
    def __init__(self, active=False): self.active = active; self.calls = []
    def status(self): return {'active': self.active, 'installed': True, 'running_count': 0}
    def start(self): self.active = True
    def stop(self): self.active = False
    def call(self, op, params, **kwargs):
        self.calls.append((op, dict(params)))
        return {'operation': op, 'success': True, 'text': 'synthetic root text', 'uid': 0, 'exit_code': 0, 'output': '0\n', 'timed_out': False, 'cancelled': False}


@pytest.fixture
def fixture(tmp_path):
    cfg = {'schema_version': 1, 'enabled': True, 'approval_mode': 'per_action'}
    admin = Admin()
    core = Core(tmp_path / 'data', host_config=lambda: cfg, host_admin=admin)
    core.state()
    yield core, cfg, admin, tmp_path
    core.close()


def approve(core, request):
    return core.call_ui('approval.resolve', {'request_id': request['request_id'], 'approve': True, 'params_hash': request['params_hash']})


def test_feature_disabled_denies_all_file_and_command_capabilities(fixture):
    core, cfg, _, path = fixture; cfg['enabled'] = False
    assert core.call_tool('host_access_status', {})['enabled'] is False
    for name, arguments in [('host_list', {'path': '/'}), ('host_read', {'path': '/etc/os-release'}),
            ('host_exec', {'command': 'true'}), ('host_write', {'path': str(path / 'new'), 'content': 'x', 'create': True})]:
        with pytest.raises(CoreError, match='HOST_ACCESS_DISABLED'): core.call_tool(name, arguments)
    assert not (path / 'new').exists()


def test_full_user_access_does_not_need_a_project_grant_or_exclude_dotfiles(fixture):
    core, _, _, path = fixture; file = path / '.env.synthetic'; file.write_text('fixture-private-value')
    listed = core.call_tool('host_list', {'path': str(path)})
    assert '.env.synthetic' in [item['name'] for item in listed['entries']]
    read = core.call_tool('host_read', {'path': str(file)})
    assert read['text'] == 'fixture-private-value' and read['as_root'] is False
    assert read['sha256'] == hashlib.sha256(file.read_bytes()).hexdigest()
    assert core.state()['projects'] == []


def test_root_operations_require_active_broker_and_model_cannot_activate_it(fixture):
    core, _, admin, _ = fixture
    with pytest.raises(CoreError, match='ADMIN_SESSION_REQUIRED'):
        core.call_tool('host_read', {'path': '/root/synthetic', 'as_root': True})
    for name in ('host_admin_start', 'host.admin.start', 'host_cancel'):
        with pytest.raises(CoreError): core.call_tool(name, {})
    assert not admin.calls
    assert core.call_ui('host.admin.start', {})['admin_active'] is True
    assert core.call_tool('host_read', {'path': '/root/synthetic', 'as_root': True})['authority'] == 'root_broker'
    assert admin.calls[-1] == ('read', {'path': '/root/synthetic', 'offset': 0, 'max_bytes': 16384})


def test_write_pending_exact_hash_accept_and_no_persistent_body(fixture):
    core, _, _, path = fixture; file = path / 'new'; text = 'SYNTHETIC_PRIVATE_WRITE_BODY'
    pending = core.call_tool('host_write', {'path': str(file), 'content': text, 'create': True})
    assert pending['status'] == 'pending' and not file.exists()
    state = core.state(); preview = next(r for r in state['approvals'] if r['id'] == pending['id'])
    assert preview['params']['content'] == text
    assert text not in core.db.execute('SELECT params FROM approvals WHERE id=?', (pending['id'],)).fetchone()[0]
    with pytest.raises(CoreError, match='PARAMS_CHANGED'):
        core.call_ui('approval.resolve', {'request_id': pending['id'], 'approve': True, 'params_hash': '0' * 64})
    assert not file.exists()
    result = approve(core, pending)
    assert result['status'] == 'executed' and result['success'] is True and file.read_text() == text
    with pytest.raises(CoreError, match='ALREADY_RESOLVED'): approve(core, pending)
    assert text not in '\n'.join(core.db.iterdump())


def test_existing_write_requires_current_hash_and_refuses_changed_file(fixture):
    core, _, _, path = fixture; file = path / 'existing'; file.write_text('original')
    with pytest.raises(CoreError, match='EXPECTED_HASH_REQUIRED'):
        core.call_tool('host_write', {'path': str(file), 'content': 'new'})
    digest = hashlib.sha256(file.read_bytes()).hexdigest()
    pending = core.call_tool('host_write', {'path': str(file), 'content': 'new', 'expected_sha256': digest})
    file.write_text('external change')
    with pytest.raises(CoreError, match='FILE_CHANGED'): approve(core, pending)
    assert file.read_text() == 'external change'
    second = core.call_tool('host_write', {'path': str(file), 'content': 'new', 'expected_sha256': hashlib.sha256(file.read_bytes()).hexdigest()})
    assert approve(core, second)['success'] and file.read_text() == 'new'


def test_create_never_overwrites_an_existing_file(fixture):
    core, _, _, path = fixture; file = path / 'existing'; file.write_text('keep')
    request = core.call_tool('host_write', {'path': str(file), 'content': 'replace', 'create': True})
    with pytest.raises(CoreError, match='FILE_EXISTS'): approve(core, request)
    assert file.read_text() == 'keep'


def test_session_auto_is_only_effective_during_active_root_session(fixture):
    core, cfg, admin, path = fixture; cfg['approval_mode'] = 'session_auto'
    assert core.state()['host_access']['approval_mode'] == 'per_action'
    first = core.call_tool('host_write', {'path': str(path / 'one'), 'content': 'one', 'create': True})
    assert first['status'] == 'pending'
    core.call_ui('host.admin.start', {})
    assert core.state()['host_access']['approval_mode'] == 'session_auto'
    second = core.call_tool('host_write', {'path': str(path / 'two'), 'content': 'two', 'create': True})
    assert second['status'] == 'executed' and (path / 'two').exists()
    core.call_ui('host.admin.stop', {})
    assert not admin.active and core.state()['host_access']['approval_mode'] == 'per_action'
    third = core.call_tool('host_exec', {'command': 'true'})
    assert third['status'] == 'pending'


def test_denial_restart_and_expiry_never_execute_or_retain_private_parameters(tmp_path):
    cfg = lambda: {'enabled': True, 'approval_mode': 'per_action'}
    core = Core(tmp_path / 'db', host_config=cfg, host_admin=Admin()); core.state()
    command = 'printf SYNTHETIC_COMMAND_BODY'
    first = core.call_tool('host_exec', {'command': command})
    core.call_ui('approval.resolve', {'request_id': first['id'], 'approve': False, 'params_hash': first['params_hash']})
    assert first['id'] not in core._host_pending
    second = core.call_tool('host_exec', {'command': command}); core.close()
    core = Core(tmp_path / 'db', host_config=cfg, host_admin=Admin()); core.state()
    with pytest.raises(CoreError, match='EXPIRED'): approve(core, second)
    assert not core._host_pending and command not in '\n'.join(core.db.iterdump()); core.close()


def test_true_exec_receipt_nonzero_is_not_success_and_output_is_not_persisted(fixture):
    core, _, _, _ = fixture
    request = core.call_tool('host_exec', {'command': 'printf SYNTHETIC_PRIVATE_STDOUT; exit 7'})
    result = approve(core, request)
    assert result['status'] == 'executed' and result['success'] is False
    assert result['result']['exit_code'] == 7 and result['result']['output'] == 'SYNTHETIC_PRIVATE_STDOUT'
    assert 'SYNTHETIC_PRIVATE_STDOUT' not in '\n'.join(core.db.iterdump())
    assert core.state()['host_access']['running_count'] == 0


def test_read_list_exec_output_and_time_bounds(fixture):
    core, _, _, path = fixture; file = path / 'large'; file.write_text('x' * 40000)
    result = core.call_tool('host_read', {'path': str(file), 'max_bytes': 10})
    assert result['text'] == 'x' * 10 and result['truncated'] and 'sha256' not in result
    request = core.call_tool('host_exec', {'command': "/usr/bin/python3 -c 'print(\"x\"*60000)'"})
    result = approve(core, request)['result']
    assert result['success'] and result['truncated'] and result['output_bytes'] == 32768
    request = core.call_tool('host_exec', {'command': 'printf before_timeout; sleep 5', 'timeout_seconds': 1})
    result = approve(core, request)['result']
    assert result['timed_out'] and not result['success'] and result['duration_seconds'] < 2
    assert 'before_timeout' in result['output']


def test_long_command_does_not_block_state_or_stop_and_stop_reaps_it(fixture):
    core, _, _, _ = fixture
    request = core.call_tool('host_exec', {'command': 'sleep 30', 'timeout_seconds': 60})
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(approve, core, request)
        end = time.monotonic() + 3
        while time.monotonic() < end and not core.host_access.status()['running_count']: time.sleep(.01)
        started = time.monotonic(); assert core.state()['host_access']['running_count'] == 1
        assert time.monotonic() - started < .3
        core.call_ui('host.cancel', {})
        result = future.result(timeout=3)['result']
    assert result['cancelled'] and not result['success'] and core.host_access.status()['running_count'] == 0


def test_stopped_auto_lease_cannot_start_a_late_user_command(fixture):
    core, cfg, admin, path = fixture; cfg['approval_mode'] = 'session_auto'; admin.active = True
    original = core._execute_host
    def late(request_id, action, params, **kwargs):
        core.call_ui('host.admin.stop', {})
        return original(request_id, action, params, **kwargs)
    core._execute_host = late
    with pytest.raises(CoreError, match='ADMIN_SESSION_CHANGED'):
        core.call_tool('host_exec', {'command': 'touch ' + shlex.quote(str(path / 'must-not-exist'))})
    assert not (path / 'must-not-exist').exists()


@pytest.mark.parametrize('as_root', [False, True])
@pytest.mark.parametrize('operation', ['exec', 'write'])
def test_per_action_stop_after_approval_cannot_start_a_late_operation(fixture, as_root, operation):
    core, _, admin, path = fixture; admin.active = as_root
    marker = path / 'must-not-exist'
    params = {'as_root': as_root}
    if operation == 'exec':
        params['command'] = 'touch ' + shlex.quote(str(marker))
    else:
        params.update(path=str(marker), content='must-not-be-written', create=True)
    pending = core.call_tool('host_' + operation, params)
    original = core._execute_host
    def late(request_id, action, values, **kwargs):
        assert core.db.execute('SELECT status FROM approvals WHERE id=?', (request_id,)).fetchone()[0] == 'executing'
        core.call_ui('host.cancel', {})
        return original(request_id, action, values, **kwargs)
    core._execute_host = late
    with pytest.raises(CoreError, match='ADMIN_SESSION_CHANGED'):
        approve(core, pending)
    assert not marker.exists()
    assert not any(op in ('exec', 'write') for op, _ in admin.calls)
    assert core.call_tool('host_last_result', {})['status'] == 'failed'


def test_auto_execution_still_requires_live_admin_when_its_epoch_did_not_change(fixture):
    core, cfg, admin, path = fixture; cfg['approval_mode'] = 'session_auto'; admin.active = True
    original = core._execute_host
    def late(request_id, action, params, **kwargs):
        admin.active = False
        return original(request_id, action, params, **kwargs)
    core._execute_host = late
    with pytest.raises(CoreError, match='ADMIN_SESSION_CHANGED'):
        core.call_tool('host_exec', {'command': 'touch ' + shlex.quote(str(path / 'must-not-exist'))})
    assert not (path / 'must-not-exist').exists()


def test_current_user_spawn_and_cancel_registration_race_is_closed(fixture, monkeypatch):
    core, _, _, path = fixture; host = core.host_access
    original = host._exec
    def delayed(*args, **kwargs):
        host.cancel()
        return original(*args, **kwargs)
    monkeypatch.setattr(host, '_exec', delayed)
    with pytest.raises(CoreError, match='HOST_REQUEST_CANCELLED'):
        host.call('exec', {'command': 'touch ' + shlex.quote(str(path / 'late')), 'timeout_seconds': 5})
    assert not (path / 'late').exists()


def test_atomic_write_failure_keeps_original_and_cleans_temporary_file(fixture, monkeypatch):
    core, _, _, path = fixture; file = path / 'existing'; file.write_text('unchanged')
    digest = hashlib.sha256(file.read_bytes()).hexdigest()
    pending = core.call_tool('host_write', {'path': str(file), 'content': 'new', 'expected_sha256': digest})
    def full_disk(*args): raise OSError('synthetic full disk')
    monkeypatch.setattr('astra_core.host_access.os.write', full_disk)
    with pytest.raises(CoreError, match='HOST_IO_FAILED'): approve(core, pending)
    assert file.read_text() == 'unchanged' and not list(path.glob('.astra-host-*'))


def test_abrupt_core_parent_death_reaps_ordinary_command_group(tmp_path):
    marker = tmp_path / 'command.pid'
    command = 'printf %s $$ > ' + shlex.quote(str(marker)) + '; exec sleep 30'
    script = '''from astra_core.host_access import HostAccess
from types import SimpleNamespace
import json,sys
h=HostAccess(config_loader=lambda:{'enabled':True,'approval_mode':'per_action'},admin=SimpleNamespace(status=lambda:{'active':False},stop=lambda:None))
h.call('exec',{'command':json.loads(sys.argv[1]),'timeout_seconds':60})
'''
    parent = subprocess.Popen([sys.executable, '-c', script, json.dumps(command)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        end = time.monotonic() + 4
        while not marker.exists() and time.monotonic() < end: time.sleep(.01)
        assert marker.exists(), 'supervised command did not start'
        child = int(marker.read_text())
        parent.kill(); parent.wait(timeout=2)
        def active():
            try: return Path(f'/proc/{child}/stat').read_text().rsplit(')',1)[1].split()[0] not in ('Z','X')
            except FileNotFoundError: return False
        end = time.monotonic() + 3
        while active() and time.monotonic() < end: time.sleep(.02)
        assert not active(), 'ordinary command outlived its exact Core lifetime'
    finally:
        if parent.poll() is None: parent.kill(); parent.wait(timeout=2)


def test_new_host_tools_retain_role_isolation_on_actual_http_route(fixture):
    core, _, admin, path = fixture
    async def check():
        app = create_app(core, 'fixture-ui', 'fixture-tools', memory_token='fixture-memory', scheduler=False)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://core') as client:
            for token in ('fixture-tools', 'fixture-memory'):
                denied = await client.post('/api/action', headers={'Authorization':'Bearer ' + token}, json={'action':'host.admin.start','params':{}})
                assert denied.status_code == 403 and denied.json()['error_code'] == 'FORBIDDEN'
            assert not admin.active
            status = await client.post('/api/tool', headers={'Authorization':'Bearer fixture-tools'}, json={'name':'host_access_status','arguments':{}})
            assert status.json()['data']['enabled'] and not status.json()['data']['admin_active']
            denied = await client.post('/api/tool', headers={'Authorization':'Bearer fixture-memory'}, json={'name':'host_read','arguments':{'path':'/etc/os-release'}})
            assert denied.status_code == 403
            pending = await client.post('/api/tool', headers={'Authorization':'Bearer fixture-tools'}, json={'name':'host_write','arguments':{'path':str(path / 'http-new'),'content':'fixture','create':True}})
            assert pending.json()['data']['status'] == 'pending' and not (path / 'http-new').exists()
    asyncio.run(check())


def backend_receipt(data):
    path = Path(__file__).resolve().parents[1] / 'upstream/Open-LLM-VTuber/src/open_llm_vtuber/ac1_host_tools.py'
    spec = importlib.util.spec_from_file_location('host_receipt_contract', path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module.host_receipt(json.dumps({'ok': True, 'data': data}))


@pytest.mark.parametrize('exit_code,timed_out,cancelled', [(1,False,False),(0,True,False),(0,False,True),(0,False,False)])
def test_raw_root_exec_protocol_is_normalized_and_nonzero_cannot_pass_backend_gate(fixture, exit_code, timed_out, cancelled):
    core, _, admin, _ = fixture; admin.active = True
    # This is the root helper's actual primitive result shape: no operation or
    # success fields. The adapter must derive these, never default to success.
    admin.call = lambda op, params, **kw: {'uid':0,'exit_code':exit_code,'timed_out':timed_out,'cancelled':cancelled,'output':'synthetic raw result'}
    pending = core.call_tool('host_exec', {'command':'fixture-only', 'as_root':True})
    result = approve(core, pending)
    expected = exit_code == 0 and not timed_out and not cancelled
    assert result['result']['operation'] == 'exec' and result['success'] is expected
    assert backend_receipt(result)['success'] is expected


def test_raw_root_read_list_and_write_protocols_are_normalized(fixture):
    core, _, admin, path = fixture; admin.active = True
    def raw(op, params, **kw):
        if op == 'read': return {'uid':0,'content':'synthetic','path':params['path'],'bytes_read':9,'sha256':hashlib.sha256(b'synthetic').hexdigest()}
        if op == 'list': return {'uid':0,'entries':[],'path':params['path'],'truncated':False}
        return {'uid':0,'path':params['path'],'bytes_written':len(params['content'].encode()),'sha256':hashlib.sha256(params['content'].encode()).hexdigest()}
    admin.call = raw
    read = core.call_tool('host_read', {'path':'/root/synthetic', 'as_root':True})
    assert read['operation'] == 'read' and read['text'] == 'synthetic' and 'content' not in read
    assert backend_receipt(read)['success'] is True
    listed = core.call_tool('host_list', {'path':'/root', 'as_root':True})
    assert listed['operation'] == 'list' and backend_receipt(listed)['success']
    pending = core.call_tool('host_write', {'path':str(path / 'fake-root'), 'content':'synthetic', 'create':True, 'as_root':True})
    result = approve(core, pending)
    assert result['success'] and backend_receipt(result)['success']


def test_incomplete_root_write_receipt_cannot_be_a_success(fixture):
    core, _, admin, path = fixture; admin.active = True
    admin.call = lambda op, params, **kw: {'uid':0,'bytes_written':1}
    pending = core.call_tool('host_write', {'path':str(path / 'fake'), 'content':'abc', 'create':True, 'as_root':True})
    result = approve(core, pending)
    assert not result['success'] and not backend_receipt(result)['success']


def test_background_command_with_exited_shell_is_still_owned_and_times_out(fixture):
    core, _, _, path = fixture; marker = path / 'background.pid'
    command = 'sleep 30 >/dev/null 2>&1 & echo $! > ' + shlex.quote(str(marker))
    pending = core.call_tool('host_exec', {'command':command,'timeout_seconds':1})
    result = approve(core, pending)['result']
    assert result['timed_out'] and not result['success']
    child = int(marker.read_text())
    end = time.monotonic() + 1
    while time.monotonic() < end:
        try:
            if Path(f'/proc/{child}/stat').read_text().rsplit(')',1)[1].split()[0] in ('Z','X'):break
        except FileNotFoundError:break
        time.sleep(.02)
    else: raise AssertionError('background child survived its command group')


def test_large_script_stdin_is_bounded_by_timeout_and_does_not_block_stop(fixture):
    core, _, _, _ = fixture
    command = 'exec sleep 30\n#' + '😊' * 11900
    pending = core.call_tool('host_exec', {'command':command,'timeout_seconds':1})
    result = approve(core, pending)['result']
    assert result['timed_out'] and not result['success'] and result['duration_seconds'] < 2


def test_ordinary_command_process_does_not_gain_setuid_privilege(fixture):
    core, _, _, _ = fixture
    pending = core.call_tool('host_exec', {'command':"grep '^NoNewPrivs:' /proc/self/status"})
    result = approve(core, pending)['result']
    assert result['success'] and result['output'].split()[-1] == '1'


def test_last_result_is_parameterless_and_cannot_execute_a_pending_request(fixture):
    core, _, _, path = fixture
    with pytest.raises(CoreError, match='NO_RESULT'): core.call_tool('host_last_result', {})
    pending = core.call_tool('host_exec', {'command':'touch ' + shlex.quote(str(path / 'not-yet'))})
    receipt = core.call_tool('host_last_result', {})
    assert receipt['status'] == 'pending' and receipt['request_id'] == pending['id']
    assert not receipt['success'] and 'result' not in receipt and not (path / 'not-yet').exists()
    with pytest.raises(CoreError, match='INVALID_PARAMS'):
        core.call_tool('host_last_result', {'request_id':'forged','approve':True})
    core.call_ui('approval.resolve', {'request_id':pending['id'],'approve':False,'params_hash':pending['params_hash']})
    assert core.call_tool('host_last_result', {})['status'] == 'denied'
    assert not core.call_tool('host_last_result', {})['success']


def test_last_result_reports_only_real_approved_output_and_survives_root_stop(fixture):
    core, _, _, _ = fixture
    pending = core.call_tool('host_exec', {'command':'printf SYNTHETIC_APPROVED_RECEIPT'})
    result = approve(core, pending)
    core.call_ui('host.admin.stop', {})
    receipt = core.call_tool('host_last_result', {})
    assert receipt['status'] == 'executed' and receipt['success'] and not receipt['output_unavailable']
    assert receipt['params_hash'] == pending['params_hash'] and receipt['result'] == result['result']
    assert receipt['result']['output'] == 'SYNTHETIC_APPROVED_RECEIPT'
    assert 'SYNTHETIC_APPROVED_RECEIPT' not in '\n'.join(core.db.iterdump())
    failed = core.call_tool('host_exec', {'command':'exit 17'})
    approve(core, failed)
    receipt = core.call_tool('host_last_result', {})
    assert receipt['status'] == 'executed' and not receipt['success'] and receipt['result']['exit_code'] == 17


def test_last_result_after_restart_exposes_metadata_without_inventing_output(tmp_path):
    cfg = lambda: {'enabled':True,'approval_mode':'per_action'}
    core = Core(tmp_path / 'db', host_config=cfg, host_admin=Admin()); core.state()
    pending = core.call_tool('host_exec', {'command':'printf SYNTHETIC_LOST_VOLATILE_OUTPUT'})
    approve(core, pending); core.close()
    core = Core(tmp_path / 'db', host_config=cfg, host_admin=Admin()); core.state()
    receipt = core.call_tool('host_last_result', {})
    assert receipt['request_id'] == pending['id'] and receipt['status'] == 'executed' and receipt['success']
    assert receipt['output_unavailable'] and receipt['result']['exit_code'] == 0 and 'output' not in receipt['result']
    assert 'SYNTHETIC_LOST_VOLATILE_OUTPUT' not in json.dumps(receipt)
    core.db.execute("UPDATE approvals SET status='unknown' WHERE id=?", (pending['id'],))
    assert not core.call_tool('host_last_result', {})['success']
    core.close()


@pytest.mark.parametrize('name,args', [('host_exec', {'command': 'true', 'timeout_seconds': 301}),
        ('host_read', {'path': '/tmp', 'max_bytes': 32769}), ('host_read', {'path': 'relative'}),
        ('host_write', {'path': '/tmp/x', 'content': 'x', 'create': True, 'approved': True})])
def test_schema_rejects_unbounded_or_forged_permission_parameters(fixture, name, args):
    with pytest.raises(CoreError, match='INVALID_PARAMS'): fixture[0].call_tool(name, args)


def test_auto_approval_mode_dev_tools_write_mkdirs_edit_and_search(fixture):
    core, cfg, admin, path = fixture
    cfg['approval_mode'] = 'auto'
    assert core.state()['host_access']['approval_mode'] == 'auto'

    # host_write auto-creates nested directories and supports >32KB content without per-action approval.
    nested = path / 'app' / 'src' / 'main.py'
    big_comment = '#' + ('a' * 40000) + '\n'
    body = big_comment + 'def greet(name):\n    return f"hi {name}"\n'
    written = core.call_tool('host_write', {'path': str(nested), 'content': body, 'create': True})
    assert written['status'] == 'executed' and written['success'] is True and nested.is_file()

    # host_write with overwrite=True replaces cleanly without needing expected_sha256.
    overwritten = core.call_tool('host_write', {'path': str(nested), 'content': 'def greet(name):\n    return f"hello {name}"\n', 'overwrite': True})
    assert overwritten['status'] == 'executed' and overwritten['success'] is True
    assert 'hello' in nested.read_text()

    # host_edit performs surgical search-and-replace and rejects missing/ambiguous targets cleanly.
    edited = core.call_tool('host_edit', {'path': str(nested), 'old_text': 'hello', 'new_text': 'welcome'})
    assert edited['status'] == 'executed' and edited['success'] is True and edited['result']['replacements'] == 1
    assert 'welcome' in nested.read_text()
    with pytest.raises(CoreError, match='EDIT_TARGET_NOT_FOUND'):
        core.call_tool('host_edit', {'path': str(nested), 'old_text': 'NOT_PRESENT', 'new_text': 'x'})

    dup = path / 'app' / 'dup.txt'
    core.call_tool('host_write', {'path': str(dup), 'content': 'foo\nfoo\n', 'create': True})
    with pytest.raises(CoreError, match='EDIT_TARGET_AMBIGUOUS'):
        core.call_tool('host_edit', {'path': str(dup), 'old_text': 'foo', 'new_text': 'bar'})
    all_res = core.call_tool('host_edit', {'path': str(dup), 'old_text': 'foo', 'new_text': 'bar', 'replace_all': True})
    assert all_res['result']['replacements'] == 2 and dup.read_text() == 'bar\nbar\n'

    # host_search finds files & literal matches while skipping junk dirs like node_modules/.git.
    junk = path / 'app' / 'node_modules' / 'pkg.js'
    junk.parent.mkdir(parents=True)
    junk.write_text('welcome junk')
    listed = core.call_tool('host_search', {'path': str(path / 'app'), 'glob': '*.py'})
    assert [m['path'] for m in listed['matches']] == ['src/main.py']
    found = core.call_tool('host_search', {'path': str(path / 'app'), 'pattern': 'welcome'})
    assert len(found['matches']) == 1 and found['matches'][0]['path'] == 'src/main.py'

    # Root execution under approval_mode=auto works seamlessly once admin session is active.
    admin.active = True
    root_res = core.call_tool('host_exec', {'command': 'id -u', 'as_root': True})
    assert root_res['status'] == 'executed' and root_res['success'] is True and root_res['result']['as_root'] is True

    # Large (>32KB) as_root=True write stages via private temp file and cleans it up.
    import subprocess
    orig_call = admin.call
    def staging_call(op, params, **kw):
        if op == 'exec' and '.astra-root-stage-' in params.get('command', ''):
            proc = subprocess.run(['/bin/bash', '-lc', params['command']], capture_output=True, text=True, check=False)
            return {'uid': 0, 'cwd': '/', 'exit_code': proc.returncode, 'output': proc.stdout + proc.stderr, 'output_bytes': len(proc.stdout + proc.stderr), 'truncated': False, 'timed_out': False, 'cancelled': False, 'duration_seconds': 0.01}
        return orig_call(op, params, **kw)
    admin.call = staging_call
    big_root = path / 'app' / 'big_root.txt'
    big_payload = 'R' * 45000
    root_write = core.call_tool('host_write', {'path': str(big_root), 'content': big_payload, 'create': True, 'as_root': True})
    assert root_write['status'] == 'executed' and root_write['success'] is True and root_write['result']['as_root'] is True
    assert big_root.read_text() == big_payload
