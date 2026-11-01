"""G12 conservative resource guard and synthetic Core contracts; no model load."""
from copy import deepcopy
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys

import pytest

from astra_core.core import Core
from astra_core.security import CoreError

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('g12_monitor_fixture', ROOT / 'scripts/g12-monitor.py')
monitor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(monitor)


def sample(at=0, available=1024, swap_in=0, swap_out=0, oom=0):
    return {'type': 'sample', 'at': 'fixture', 'monotonic': float(at),
            'mem_available_bytes': available * monitor.MIB, 'swap_total_bytes': 4 * 1024 * monitor.MIB,
            'swap_free_bytes': 1900 * monitor.MIB, 'pswpin_pages_total': swap_in,
            'pswpout_pages_total': swap_out, 'pswpin_pages_delta': swap_in,
            'pswpout_pages_delta': swap_out, 'oom_kill_delta': oom,
            'cpu_percent': 10, 'gpu': {'devices': [{'index': 0, 'used_mib': 4000}]},
            'watched_processes': {}}


def test_low_memory_requires_ten_continuous_seconds_and_resets():
    guard = monitor.Guard()
    for at in range(10): assert guard.update(sample(at, available=511)) == []
    assert guard.update(sample(10, available=511))[0]['code'] == 'LOW_MEMORY_SUSTAINED'
    guard = monitor.Guard()
    assert guard.update(sample(0, available=511)) == []
    assert guard.update(sample(9, available=512)) == []  # Recovery resets, equality is not below threshold.
    assert guard.update(sample(15, available=511)) == []
    assert guard.update(sample(24, available=511)) == []
    assert guard.update(sample(25, available=511))[0]['code'] == 'LOW_MEMORY_SUSTAINED'


def test_new_oom_and_process_identity_loss_are_explicit_stop_alerts():
    guard = monitor.Guard()
    assert guard.update(sample(0, oom=1))[0]['code'] == 'OOM_EVENT'
    data = sample(1); data['watched_processes'] = {'owned_backend': {'alive': False, 'pid': 123}}
    assert guard.update(data)[0]['code'] == 'WATCHED_PROCESS_EXITED'


def test_used_swap_is_not_new_swapping_or_an_automatic_failure():
    guard = monitor.Guard()
    for at in range(15): assert guard.update(sample(at), interaction_lag=True) == []
    assert monitor.summary([sample(0), sample(10)], [])['initial_swap_used_mib'] > 2000
    assert monitor.summary([sample(0), sample(10)], [])['stop_requested'] is False


def test_sustained_swap_needs_separate_interaction_lag_evidence():
    guard = monitor.Guard()
    for at in range(10): assert guard.update(sample(at, swap_in=5), interaction_lag=False) == []
    alerts = guard.update(sample(10, swap_in=5), interaction_lag=True)
    assert alerts[0]['code'] == 'SWAPPING_WITH_OBSERVED_INTERACTION_LAG'


def test_multiple_resident_models_violates_single_model_contract():
    data = sample(); data['ollama'] = {'models': [{'name': 'selected'}, {'name': 'unexpected'}]}
    assert monitor.Guard().update(data)[0]['code'] == 'MULTIPLE_RESIDENT_MODELS'


def test_summary_reports_counter_deltas_and_whole_device_peak():
    first = sample(0, swap_in=100, swap_out=200)
    last = sample(5, available=768, swap_in=103, swap_out=207)
    last['gpu']['devices'][0]['used_mib'] = 7000
    result = monitor.summary([first, last], [])
    assert result['min_mem_available_mib'] == 768
    assert result['pswpin_pages_delta'] == 3 and result['pswpout_pages_delta'] == 7
    assert result['peak_device_vram_used_mib'] == {'0': 7000}
    assert result['swap_counter_page_bytes'] == os.sysconf('SC_PAGE_SIZE')


def test_cli_guard_emits_stop_request_without_signalling_any_process(tmp_path, monkeypatch, capsys):
    clock = [0.0]
    class FakeCollector:
        def __init__(self, *args): pass
        def sample(self): return sample(clock[0], available=400)
    monkeypatch.setattr(monitor, 'Collector', FakeCollector)
    monkeypatch.setattr(monitor.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(monitor.time, 'sleep', lambda seconds: clock.__setitem__(0, clock[0] + seconds))
    def forbidden(*args): raise AssertionError('Monitor must never signal a process')
    monkeypatch.setattr(monitor.os, 'kill', forbidden)
    monkeypatch.setattr(monitor.os, 'killpg', forbidden)
    log, report = tmp_path / 'samples.jsonl', tmp_path / 'summary.json'
    monkeypatch.setattr(sys, 'argv', ['g12-monitor.py', '--duration', '20', '--interval', '2', '--output', str(log), '--summary', str(report)])
    assert monitor.main() == 2
    result = json.loads(report.read_text())
    assert result['stop_requested'] is True
    assert result['alerts'][0]['code'] == 'LOW_MEMORY_SUSTAINED'
    assert result['elapsed_seconds'] == 10
    assert any(row['type'] == 'alert' for row in map(json.loads, log.read_text().splitlines()))


def test_cli_refuses_to_overwrite_evidence(tmp_path, monkeypatch):
    report = tmp_path / 'existing.json'
    report.write_text('SYNTHETIC_EXISTING_EVIDENCE')
    monkeypatch.setattr(sys, 'argv', ['g12-monitor.py', '--summary', str(report)])
    with pytest.raises(SystemExit) as exc: monitor.main()
    assert exc.value.code == 2
    assert report.read_text() == 'SYNTHETIC_EXISTING_EVIDENCE'


def test_loopback_residency_query_never_loads_a_model_or_uses_proxy(monkeypatch):
    from io import BytesIO
    class Opener:
        def open(self, url, timeout):
            assert url == 'http://127.0.0.1:11434/api/ps'
            assert timeout == 1.5
            return BytesIO(b'{"models":[{"name":"fixture-model","size":8,"size_vram":5,"secret":"omit"}]}')
    monkeypatch.setattr(monitor.urllib.request, 'build_opener', lambda handler: Opener())
    result = monitor.ollama_residency()
    assert result['models'][0]['size_vram'] == 5
    assert 'secret' not in result['models'][0]


def test_core_reminder_natural_time_contract_and_denial_use_fixture_only(tmp_path):
    # Fixture local time = 19:00 in Asia/Shanghai; requested 20:00 is unambiguous.
    at = datetime.fromisoformat('2026-11-01T11:00:00+00:00').timestamp()
    core = Core(tmp_path / 'fixture', clock=lambda: at)
    try:
        core.state()
        request = core.call_tool('reminder_create', {'title': 'SYNTHETIC 活动一下', 'notify_at': '2026-11-01T20:00:00+08:00', 'idempotency_key': 'g12-fixture'})
        assert request['status'] == 'pending'
        assert core.all('reminders') == []
        with pytest.raises(CoreError) as exc:
            core.call_tool('approval.resolve', {'request_id': request['id'], 'approve': True})
        assert exc.value.code == 'FORBIDDEN'
        core.call_ui('approval.resolve', {'request_id': request['id'], 'approve': False})
        assert core.all('reminders') == []
        for malformed in [{'text': '晚上八点叫我起来活动一下'}, {'text': '先别创建提醒，只聊怎么设计'}]:
            with pytest.raises(CoreError) as exc: core.call_tool('reminder_create', malformed)
            assert exc.value.code == 'INVALID_PARAMS'
        assert core.all('reminders') == []
    finally: core.close()


def test_fixture_sqlite_backup_and_restore_preserve_data_and_permissions(tmp_path):
    data = tmp_path / 'source'
    core = Core(data)
    try:
        todo = core.call_ui('todo.create', {'title': 'SYNTHETIC keep across rollback'})
        before = core.state()
        backup = tmp_path / 'backup.sqlite3'
        destination = sqlite3.connect(backup)
        core.db.backup(destination); destination.close()
        restored_dir = tmp_path / 'restored'
        restored_dir.mkdir(mode=0o700)
        source = sqlite3.connect(backup)
        restored_db = sqlite3.connect(restored_dir / 'core.sqlite3')
        source.backup(restored_db); source.close(); restored_db.close()
        restored = Core(restored_dir)
        try:
            after = restored.state()
            assert restored.get('todos', todo['id'])['title'] == 'SYNTHETIC keep across rollback'
            for field in ('projects', 'apps', 'services', 'settings', 'memories', 'memory_proposals', 'todos', 'reminders', 'study_sessions'):
                assert before[field] == after[field]
        finally: restored.close()
    finally: core.close()


@pytest.mark.parametrize('invalid_time', [
    '2026-11-01T20:00:00',  # no offset: do not infer a timezone
    '2026-11-01T18:59:59+08:00',  # past relative to the fixed 19:00 fixture clock
    '2026-11-01T19:00:00+08:00',  # already due is not a future proposal
    'tonight at eight',
])
def test_invalid_reminder_time_rejected_before_any_approval(tmp_path, invalid_time):
    at = datetime.fromisoformat('2026-11-01T11:00:00+00:00').timestamp()
    core = Core(tmp_path / 'fixture', clock=lambda: at)
    try:
        core.state()
        for action, call in [('reminder_create', core.call_tool), ('reminder.create', core.call_ui)]:
            with pytest.raises(CoreError) as exc:
                call(action, {'title': 'SYNTHETIC invalid time', 'notify_at': invalid_time})
            assert exc.value.code == 'INVALID_PARAMS'
            assert core.all('reminders') == []
            assert core.db.execute('SELECT COUNT(*) FROM approvals').fetchone()[0] == 0
    finally: core.close()


def test_valid_future_reminder_normalized_before_approval_and_rechecked_at_execution(tmp_path):
    clock = [datetime.fromisoformat('2026-11-01T11:00:00+00:00').timestamp()]
    core = Core(tmp_path / 'fixture', clock=lambda: clock[0])
    try:
        core.state()
        request = core.call_tool('reminder_create', {'title': 'SYNTHETIC time window', 'notify_at': '2026-11-01T19:00:10+08:00'})
        pending = core.state()['approvals'][0]
        assert pending['params']['notify_at'] == '2026-11-01T11:00:10+00:00'
        clock[0] += 11
        with pytest.raises(CoreError) as exc:
            core.call_ui('approval.resolve', {'request_id': request['id'], 'approve': True})
        assert exc.value.code == 'INVALID_PARAMS'
        assert core.all('reminders') == []
    finally: core.close()


def rollback_fixture(tmp_path):
    spec = importlib.util.spec_from_file_location('g12_rollback_fixture', ROOT / 'scripts/g12-rollback.py')
    rollback = importlib.util.module_from_spec(spec); spec.loader.exec_module(rollback)
    root = tmp_path / 'checkout'; root.mkdir()
    checkpoint = root / '.runtime/g12/checkpoint'; checkpoint.mkdir(parents=True)
    heads = {}
    for name, subpath in rollback.REPOSITORIES.items():
        repo = root / subpath; repo.mkdir(parents=True, exist_ok=True)
        def git(*args):
            return subprocess.run(['git', '-C', str(repo), *args], check=True, capture_output=True)
        git('init', '-q')
        (repo / 'code.txt').write_text('SYNTHETIC baseline ' + name)
        git('add', 'code.txt')
        git('-c', 'user.name=AC1 fixture', '-c', 'user.email=fixture@localhost', 'commit', '-qm', 'fixture baseline')
        heads[name] = {'head': git('rev-parse', 'HEAD').stdout.decode().strip(), 'status': ''}
        git('bundle', 'create', str(checkpoint / (name + '.bundle')), '--all')
    runtime_binary = tmp_path / 'user-runtime/bin/ollama'
    runtime_binary.parent.mkdir(parents=True)
    runtime_binary.write_text('SYNTHETIC unchanged user-local runtime')
    runtime_binary.chmod(0o755)
    heads['runtime_binary'] = str(runtime_binary)
    checkpoint_json = checkpoint / 'checkpoint.json'; checkpoint_json.write_text(json.dumps(heads))
    old_lock = checkpoint / 'files/docs/model-lock.json'; old_lock.parent.mkdir(parents=True)
    old_lock.write_text(json.dumps({'model': 'astra-qwen3:4b', 'digest': 'a' * 64}))
    (root / 'code.txt').write_text('SYNTHETIC upgraded')
    (root / 'new-module.py').write_text('# SYNTHETIC new source')
    (root / 'user-notes.txt').write_text('SYNTHETIC unknown user change')
    files = [{'repo': 'root', 'path': path, 'source': source, 'expected_current_sha256': rollback.sha256(root / path)}
             for path, source in [('code.txt', 'git'), ('new-module.py', 'absent')]]
    manifest = {'version': 1, 'checkpoint_sha256': rollback.sha256(checkpoint_json),
                'handoff_complete': True, 'files': files, 'runtime': {'changed': False,
                    'binary': str(runtime_binary), 'sha256': rollback.sha256(runtime_binary)}}
    manifest_path = checkpoint / 'rollback-manifest.json'; manifest_path.write_text(json.dumps(manifest))
    return rollback, root, manifest_path, manifest


def test_rollback_plan_checks_owned_files_bundles_and_preserves_unknown_changes(tmp_path):
    rollback, root, manifest_path, _ = rollback_fixture(tmp_path)
    plan = rollback.build_plan(root, manifest_path=manifest_path)
    assert plan['ready'] is True
    assert all(row['bundle_verified'] for row in plan['repositories'].values())
    assert 'user-notes.txt' in plan['preserved_outside_manifest']['root']
    assert plan['file_actions'][0]['command'][-3:] == ['--worktree', '--', 'code.txt']
    assert plan['file_actions'][1]['action'] == 'archive_known_new_file'
    assert (root / 'code.txt').read_text() == 'SYNTHETIC upgraded'
    assert (root / 'new-module.py').exists()


def test_rollback_dry_run_refuses_to_overwrite_later_user_edits(tmp_path):
    rollback, root, manifest_path, _ = rollback_fixture(tmp_path)
    (root / 'code.txt').write_text('SYNTHETIC later user edit')
    plan = rollback.build_plan(root, manifest_path=manifest_path)
    assert plan['ready'] is False
    assert plan['issues'][0]['code'] == 'CURRENT_FILE_CHANGED_PRESERVE'
    assert plan['file_actions'][0]['action'] == 'preserve_modified_or_unknown_file'
    assert (root / 'code.txt').read_text() == 'SYNTHETIC later user edit'


@pytest.mark.parametrize('unsafe', ['../escape', '.runtime/user.sqlite3', 'state.db', '.git/config', '/etc/passwd'])
def test_rollback_manifest_cannot_target_user_database_or_escaped_path(tmp_path, unsafe):
    rollback, root, manifest_path, manifest = rollback_fixture(tmp_path)
    manifest['files'][0]['path'] = unsafe
    manifest_path.write_text(json.dumps(manifest))
    plan = rollback.build_plan(root, manifest_path=manifest_path)
    assert plan['ready'] is False
    assert any(row['code'] == 'INVALID_CHECKPOINT_OR_MANIFEST' for row in plan['issues'])


def test_rollback_apply_requires_complete_manifest_before_any_real_action(monkeypatch):
    spec = importlib.util.spec_from_file_location('g12_rollback_no_apply', ROOT / 'scripts/g12-rollback.py')
    rollback = importlib.util.module_from_spec(spec); spec.loader.exec_module(rollback)
    monkeypatch.setattr(sys, 'argv', ['g12-rollback.py', '--apply'])
    monkeypatch.setattr(rollback, 'build_plan', lambda *args, **kwargs: {'ready': False, 'issues': [{'code': 'OWNED_CHANGE_MANIFEST_PENDING'}]})
    assert rollback.main() == 2


class RollbackIOFixture:
    def __init__(self, root, *, external=False, old_available=True, build_failure=False):
        self.root, self.events, self.started = root, [], False
        self.external, self.old_available, self.build_failure = external, old_available, build_failure

    def command(self, argv, *, cwd=None, timeout=180):
        self.events.append(('command', list(argv)))
        if argv[-1] == 'status':
            state = {name: {'ready': True, 'owned_process': True} for name in ('desktop', 'backend', 'core', 'ollama')}
            if self.external: state['ollama']['owned_process'] = False
            return subprocess.CompletedProcess(argv, 0, json.dumps(state).encode(), b'')
        if 'restore' in argv:
            assert str(self.root) in argv[argv.index('-C') + 1]
            return subprocess.run(argv, check=False, capture_output=True)
        if argv[1:] == ['run', 'build']:
            assert cwd == self.root / 'apps/desktop'
            assert (self.root / 'code.txt').read_text() == 'SYNTHETIC baseline root'
            return subprocess.CompletedProcess(argv, 1 if self.build_failure else 0, b'', b'')
        if argv[-1] == 'start':
            assert not (self.root / 'new-module.py').exists()
            self.started = True
        return subprocess.CompletedProcess(argv, 0, b'', b'')

    def api(self, service, path, payload=None, token=None):
        self.events.append(('api', service, path, payload))
        if path == '/api/tags':
            return {'models': [{'name': 'astra-qwen3:4b', 'digest': 'a' * 64}] if self.old_available else []}
        if path == '/api/ps':
            return {'models': [] if self.started else [{'name': 'gemma4:12b-it-qat', 'digest': 'b' * 64}]}
        if path == '/api/chat':
            assert payload == {'model': 'gemma4:12b-it-qat', 'messages': [], 'stream': False, 'keep_alive': 0}
            return {'done': True, 'done_reason': 'unload'}
        if path == '/ac1/status':
            assert service == 'backend' and token == 'fixture-token'
            return {'model': 'astra-qwen3:4b', 'cloud_enabled': False}
        raise AssertionError('Unexpected API')


def test_rollback_apply_fixture_orders_owned_shutdown_restore_rebuild_restart(tmp_path):
    rollback, root, manifest_path, manifest = rollback_fixture(tmp_path)
    backend_conf = root / 'upstream/Open-LLM-VTuber/conf.yaml'
    backend_conf.write_text('SYNTHETIC new model config')
    backup = root / '.runtime/g12/checkpoint/files/upstream/Open-LLM-VTuber/conf.yaml'
    backup.parent.mkdir(parents=True); backup.write_text('SYNTHETIC baseline config')
    manifest['files'].append({'repo': 'backend', 'path': 'conf.yaml', 'source': 'snapshot',
                              'expected_current_sha256': rollback.sha256(backend_conf)})
    manifest_path.write_text(json.dumps(manifest))
    user_data = tmp_path / 'user.sqlite3'; user_data.write_bytes(b'SYNTHETIC USER DATA DO NOT TOUCH')
    io = RollbackIOFixture(root)
    result = rollback.apply_rollback(root, manifest_path=manifest_path, io=io, token_reader=lambda: 'fixture-token')
    assert result['ok'] is True and result['model'] == 'astra-qwen3:4b'
    operations = []
    for event in io.events:
        if event[0] == 'command':
            command = event[1]
            if 'stop' in command: operations.append('stop:' + command[-1])
            elif 'restore' in command: operations.append('restore')
            elif command[1:] == ['run', 'build']: operations.append('build')
            elif command[-1] == 'start': operations.append('start')
        elif event[2] == '/api/chat': operations.append('unload')
    assert operations == ['stop:desktop', 'stop:backend', 'stop:core', 'unload', 'stop:ollama', 'restore', 'build', 'start']
    assert backend_conf.read_text() == 'SYNTHETIC baseline config'
    assert (root / 'user-notes.txt').read_text() == 'SYNTHETIC unknown user change'
    assert user_data.read_bytes() == b'SYNTHETIC USER DATA DO NOT TOUCH'
    assert list((root / '.runtime/g12/rollback-preserved-new').rglob('new-module.py'))
    assert list((root / '.runtime/g12/rollback-saved-upgrade').rglob('code.txt'))


@pytest.mark.parametrize('failure', ['file_changed', 'runtime_changed', 'external_ollama', 'old_tag_missing'])
def test_rollback_apply_preflight_failure_prevents_any_stop_or_restore(tmp_path, failure):
    rollback, root, manifest_path, manifest = rollback_fixture(tmp_path)
    if failure == 'file_changed': (root / 'code.txt').write_text('SYNTHETIC user edit after handoff')
    if failure == 'runtime_changed': Path(manifest['runtime']['binary']).write_text('SYNTHETIC replacement runtime')
    io = RollbackIOFixture(root, external=failure == 'external_ollama', old_available=failure != 'old_tag_missing')
    with pytest.raises(rollback.RollbackError):
        rollback.apply_rollback(root, manifest_path=manifest_path, io=io, token_reader=lambda: 'fixture-token')
    assert not any(event[0] == 'command' and ('stop' in event[1] or 'restore' in event[1] or event[1][-1] == 'start') for event in io.events)
    assert not any(event[0] == 'api' and event[2] == '/api/chat' for event in io.events)
    assert (root / 'new-module.py').exists()


def test_rollback_build_failure_does_not_start_mixed_or_unbuilt_old_app(tmp_path):
    rollback, root, manifest_path, _ = rollback_fixture(tmp_path)
    io = RollbackIOFixture(root, build_failure=True)
    with pytest.raises(rollback.RollbackError):
        rollback.apply_rollback(root, manifest_path=manifest_path, io=io, token_reader=lambda: 'fixture-token')
    assert io.started is False
    assert (root / 'user-notes.txt').exists()


def offline_old_model_fixture(tmp_path, monkeypatch, layout='manifests-v2/ollama.com/library'):
    import hashlib
    spec = importlib.util.spec_from_file_location('g12_offline_rollback_fixture', ROOT / 'scripts/g12-rollback.py')
    rollback = importlib.util.module_from_spec(spec); spec.loader.exec_module(rollback)
    monkeypatch.setenv('XDG_DATA_HOME', str(tmp_path / 'data'))
    data = tmp_path / 'data/astra-companion/ollama'
    (data / 'blobs').mkdir(parents=True)
    descriptors = []
    for content in (b'{"fixture_config":true}', b'SYNTHETIC OLD MODEL BYTES'):
        digest = hashlib.sha256(content).hexdigest()
        blob = data / 'blobs' / ('sha256-' + digest)
        blob.write_bytes(content)
        descriptors.append({'digest': 'sha256:' + digest, 'size': len(content)})
    contents = {'schemaVersion': 2, 'config': descriptors[0], 'layers': [descriptors[1]]}
    path = data / layout / 'astra-qwen3/4b'
    path.parent.mkdir(parents=True); path.write_text(json.dumps(contents))
    return rollback, data, path, contents


@pytest.mark.parametrize('layout', ['manifests-v2/ollama.com/library', 'manifests/registry.ollama.ai/library'])
def test_offline_old_model_accepts_v2_and_legacy_with_full_digest(tmp_path, monkeypatch, layout):
    rollback, data, path, contents = offline_old_model_fixture(tmp_path, monkeypatch, layout)
    assert rollback.offline_old_model_available('astra-qwen3:4b', rollback.sha256(path)) is True


@pytest.mark.parametrize('which', ['config', 'layer'])
def test_offline_old_model_missing_config_or_weight_blob_is_unavailable(tmp_path, monkeypatch, which):
    rollback, data, path, contents = offline_old_model_fixture(tmp_path, monkeypatch)
    descriptor = contents['config'] if which == 'config' else contents['layers'][0]
    (data / 'blobs' / descriptor['digest'].replace(':', '-')).unlink()
    assert rollback.offline_old_model_available('astra-qwen3:4b', rollback.sha256(path)) is False


@pytest.mark.parametrize('size', [-1, True, 1.5])
def test_offline_old_model_rejects_invalid_blob_size_metadata(tmp_path, monkeypatch, size):
    rollback, data, path, contents = offline_old_model_fixture(tmp_path, monkeypatch)
    contents['config']['size'] = size
    path.write_text(json.dumps(contents))
    assert rollback.offline_old_model_available('astra-qwen3:4b', rollback.sha256(path)) is False


@pytest.mark.parametrize('target', ['manifest', 'config_blob', 'blob_parent'])
def test_offline_old_model_never_follows_manifest_or_blob_symlinks(tmp_path, monkeypatch, target):
    rollback, data, path, contents = offline_old_model_fixture(tmp_path, monkeypatch)
    expected = rollback.sha256(path)
    source = path if target == 'manifest' else data / 'blobs' if target == 'blob_parent' else data / 'blobs' / contents['config']['digest'].replace(':', '-')
    held = tmp_path / 'held'
    source.rename(held); source.symlink_to(held, target_is_directory=target == 'blob_parent')
    assert rollback.offline_old_model_available('astra-qwen3:4b', expected) is False


def test_offline_old_model_rejects_missing_config_descriptor(tmp_path, monkeypatch):
    rollback, data, path, contents = offline_old_model_fixture(tmp_path, monkeypatch)
    del contents['config']; path.write_text(json.dumps(contents))
    assert rollback.offline_old_model_available('astra-qwen3:4b', rollback.sha256(path)) is False


def test_offline_old_model_rejects_wrong_full_manifest_digest(tmp_path, monkeypatch):
    rollback, data, path, contents = offline_old_model_fixture(tmp_path, monkeypatch)
    assert rollback.offline_old_model_available('astra-qwen3:4b', '0' * 64) is False


def test_offline_old_model_accepts_exact_v2_content_addressed_tag_pointer(tmp_path, monkeypatch):
    rollback, data, path, contents = offline_old_model_fixture(tmp_path, monkeypatch)
    expected = rollback.sha256(path)
    manifest_blob = data / 'blobs' / ('sha256-' + expected)
    manifest_blob.write_bytes(path.read_bytes())
    path.unlink(); path.symlink_to(os.path.relpath(manifest_blob, path.parent))
    assert rollback.offline_old_model_available('astra-qwen3:4b', expected) is True


def test_offline_old_model_rejects_v2_pointer_to_different_digest(tmp_path, monkeypatch):
    rollback, data, path, contents = offline_old_model_fixture(tmp_path, monkeypatch)
    expected = rollback.sha256(path)
    wrong_blob = data / 'blobs' / ('sha256-' + '0' * 64)
    wrong_blob.write_bytes(path.read_bytes())
    path.unlink(); path.symlink_to(os.path.relpath(wrong_blob, path.parent))
    assert rollback.offline_old_model_available('astra-qwen3:4b', expected) is False
