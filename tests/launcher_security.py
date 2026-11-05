import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time

import pytest

BASE = Path(__file__).resolve().parents[1]


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, BASE / 'scripts' / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def launcher(tmp_path, monkeypatch):
    module = load('launcher_test', 'ac1.py')
    monkeypatch.setattr(module, 'ROOT', tmp_path)
    monkeypatch.setattr(module, 'STATE', tmp_path / '.runtime')
    monkeypatch.setattr(module, 'RUNTIME', tmp_path / 'runtime')
    monkeypatch.setattr(module, 'DATA', tmp_path / 'data')
    monkeypatch.setattr(module, 'PIDFILE', tmp_path / '.runtime/processes.json')
    monkeypatch.setattr(module, 'STOP_GRACE_SECONDS', .4)
    module.prepare()
    return module


def spawn_worker(module, tmp_path):
    ready = tmp_path / 'synthetic-child.ready'
    child_code = 'import signal,time;from pathlib import Path;signal.signal(signal.SIGTERM,signal.SIG_IGN);Path(' + repr(str(ready)) + ').write_text("ready");time.sleep(60)'
    code = f'''
import importlib.util,sys
from pathlib import Path
spec=importlib.util.spec_from_file_location('worker_fixture',{str(BASE / 'scripts/ac1.py')!r})
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
m.ROOT=Path({str(tmp_path)!r});m.STATE=m.ROOT/'.runtime';m.RUNTIME=m.ROOT/'runtime';m.DATA=m.ROOT/'data'
m.WORKER_GRACE_SECONDS=.3
m.commands=lambda name: ([sys.executable,'-c',{child_code!r}],m.ROOT)
sys.exit(m.worker('backend'))
'''
    wrapper = subprocess.Popen([sys.executable, '-c', code], start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    for _ in range(100):
        if ready.exists() and (module.STATE / 'backend.worker.json').exists(): break
        assert wrapper.poll() is None
        time.sleep(.02)
    assert ready.exists()
    record = module.worker_record('backend')
    module.save_pids({'backend': record['leader']})
    return wrapper, record


def cleanup(proc):
    try: os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError: pass
    proc.wait(timeout=5)
    if proc.stderr: proc.stderr.close()


def test_worker_keeps_leader_until_resistant_child_group_stops(launcher, tmp_path):
    wrapper, record = spawn_worker(launcher, tmp_path)
    unrelated = subprocess.Popen([sys.executable, '-c', 'import time;time.sleep(60)'], start_new_session=True)
    try:
        os.killpg(wrapper.pid, signal.SIGTERM)
        time.sleep(.05)
        assert wrapper.poll() is None  # Supervisor must survive its child's cleanup interval.
        assert launcher.alive(record['child'])
        launcher.stop('backend')
        assert launcher.group_members(wrapper.pid) == []
        assert not launcher.alive(record['child'])
        assert launcher.read_pids() == {}
        assert unrelated.poll() is None
    finally:
        cleanup(wrapper); cleanup(unrelated)


def test_orphan_child_is_identified_after_supervisor_crash(launcher, tmp_path):
    wrapper, record = spawn_worker(launcher, tmp_path)
    try:
        wrapper.kill(); wrapper.wait(timeout=5)
        assert launcher.owns_group('backend', record['leader'])
        launcher.stop('backend')
        assert launcher.group_members(wrapper.pid) == []
        assert launcher.read_pids() == {}
    finally: cleanup(wrapper)


def test_stale_pid_identity_does_not_stop_unrelated_process(launcher):
    unrelated = subprocess.Popen([sys.executable, '-c', 'import time;time.sleep(60)'], start_new_session=True)
    try:
        launcher.save_pids({'backend': {'pid': unrelated.pid, 'start_ticks': 'wrong-start-time'}})
        launcher.stop('backend')
        assert unrelated.poll() is None
        assert not launcher.alive({'pid': 999999999, 'start_ticks': None})
    finally: cleanup(unrelated)


@pytest.mark.parametrize('required', [False, True])
def test_failed_legacy_history_checkpoint_leaves_all_services_running(launcher, monkeypatch, required):
    if not required:
        (launcher.RUNTIME / 'backend.token').touch(mode=0o600)
    entries = {'backend': {'pid': 101}, 'desktop': {'pid': 102}}
    monkeypatch.setattr(launcher, 'read_pids', lambda: entries)
    monkeypatch.setattr(launcher, 'owns_group', lambda name, entry: entry is not None)
    monkeypatch.setattr(launcher, 'ready', lambda name: name == 'backend' and not required)

    def fail_checkpoint(operation):
        assert operation == 'checkpoint'
        raise SystemExit('migration failed')

    def unexpected_signal(*args):
        pytest.fail('a service was stopped before its legacy history was protected')

    monkeypatch.setattr(launcher, 'preserve_legacy_history', fail_checkpoint)
    monkeypatch.setattr(launcher.os, 'killpg', unexpected_signal)
    with pytest.raises(SystemExit, match='migration failed'):
        launcher.stop(require_checkpoint=required)
    assert entries == {'backend': {'pid': 101}, 'desktop': {'pid': 102}}


@pytest.mark.parametrize('desktop_open,clients,durable,owned,upgrades', [
    (False, False, False, True, True),
    (True, False, False, True, False),
    (False, True, False, True, False),
    (False, False, True, True, False),
    (False, False, None, True, False),
    (False, False, False, False, False),
])
def test_reopening_desktop_upgrades_only_idle_owned_legacy_backend(
        launcher, monkeypatch, desktop_open, clients, durable, owned, upgrades):
    from types import SimpleNamespace

    (launcher.DATA / 'legacy-chat-checkpoint.json').touch(mode=0o600)
    entries = {'ollama': {'pid': 1}, 'core': {'pid': 2}, 'backend': {'pid': 3}}
    if desktop_open:
        entries['desktop'] = {'pid': 4}
    launcher.save_pids(entries)
    listening = set(entries)
    events = []

    def stop(name, *, require_checkpoint):
        assert name == 'backend' and require_checkpoint
        events.append('stop legacy backend')
        listening.remove(name)
        remaining = launcher.read_pids()
        del remaining[name]
        launcher.save_pids(remaining)

    def launch(command, **_kwargs):
        name = command[-1]
        events.append(f'start {name}')
        listening.add(name)
        return SimpleNamespace(pid=100 + len(events))

    monkeypatch.setattr(launcher, 'owns_group', lambda name, entry: bool(entry) and (name != 'backend' or owned))
    monkeypatch.setattr(launcher, 'ready', listening.__contains__)
    monkeypatch.setattr(launcher, 'desktop_ready', lambda entry: 'desktop' in listening)
    monkeypatch.setattr(launcher, 'backend_features', lambda: {'chat_persistence': durable})
    monkeypatch.setattr(launcher, 'backend_has_clients', lambda: clients)
    monkeypatch.setattr(launcher, 'preserve_legacy_history', events.append)
    monkeypatch.setattr(launcher, 'stop', stop)
    monkeypatch.setattr(launcher, 'commands', lambda name: ([sys.executable], launcher.ROOT))
    monkeypatch.setattr(launcher, 'start_ticks', lambda pid: 'fixture')
    monkeypatch.setattr(launcher.subprocess, 'Popen', launch)
    launcher.start()
    expected = ['stop legacy backend', 'restore', 'start backend'] if upgrades else []
    if not desktop_open:
        expected.append('start desktop')
    assert events == expected


def test_status_requires_react_mount_and_rejects_renderer_failure(launcher, monkeypatch, capsys):
    main = subprocess.Popen([sys.executable, '-c', 'import time;time.sleep(60)'], start_new_session=True)
    try:
        entry = {'pid': main.pid, 'start_ticks': launcher.start_ticks(main.pid)}
        launcher.save_pids({'desktop': entry})
        path = launcher.RUNTIME / 'desktop.status.json'
        state = {'pid': main.pid, 'renderer_loaded': True, 'ready_to_show': True, 'react_mounted': False, 'closed': False, 'load_failure': None}
        path.write_text(json.dumps(state))
        assert not launcher.desktop_ready(entry)
        state['react_mounted'] = True
        path.write_text(json.dumps(state))
        assert launcher.desktop_ready(entry)
        state['load_failure'] = 'synthetic renderer failed'
        path.write_text(json.dumps(state))
        assert not launcher.desktop_ready(entry)
        monkeypatch.setattr(launcher, 'ready', lambda name: True)
        monkeypatch.setattr(launcher, 'model_available', lambda: False)
        launcher.status()
        result = json.loads(capsys.readouterr().out)
        assert result['ollama']['ready'] is True
        assert result['ollama']['model_available'] is False
        assert result['desktop']['ready'] is False
        assert result['desktop']['visual_desktop_verified'] is False
        state.update(pid=os.getpid(), load_failure=None)
        path.write_text(json.dumps(state))
        assert not launcher.desktop_ready(entry)
    finally: cleanup(main)


def test_model_readiness_requires_full_locked_identity(launcher, monkeypatch):
    cfg={'model':'gemma4:12b-it-qat','digest':'a'*64}
    monkeypatch.setattr(launcher,'load_runtime',lambda root:cfg)
    monkeypatch.setattr(launcher,'verify_identity',lambda supplied:{'ok':False,'error_code':'MODEL_DIGEST_MISMATCH'})
    assert not launcher.model_available()
    monkeypatch.setattr(launcher,'verify_identity',lambda supplied:{'ok':supplied==cfg})
    assert launcher.model_available()


@pytest.fixture
def installer(tmp_path, monkeypatch):
    module = load('installer_test', 'install-launcher.py')
    monkeypatch.setattr(module, 'ROOT', tmp_path / 'checkout')
    monkeypatch.setenv('XDG_DATA_HOME', str(tmp_path / 'xdg-data'))
    monkeypatch.setenv('XDG_CONFIG_HOME', str(tmp_path / 'xdg-config'))
    calls = []
    def fake_systemctl(args):
        calls.append(args)
        output = ''
        if args and args[0] == 'show':
            file = module.locations()[1] / args[-1]
            if file.exists(): output = str(file)
        return subprocess.CompletedProcess(args, 0, output, '')
    monkeypatch.setattr(module, 'systemctl', fake_systemctl)
    module.calls = calls
    return module


def test_installer_refuses_unknown_files_before_any_partial_install(installer):
    applications, units = installer.locations()
    applications.mkdir(parents=True)
    existing = applications / 'astra-companion.desktop'
    existing.write_text('SYNTHETIC_UNRELATED_APP')
    with pytest.raises(RuntimeError, match='Refusing to overwrite'):
        installer.install()
    assert existing.read_text() == 'SYNTHETIC_UNRELATED_APP'
    assert not (units / 'astra-core.service').exists()
    assert not any(args[0] in ('enable', 'disable') for args in installer.calls)


def test_installer_owned_reinstall_and_exact_uninstall(installer):
    installer.install()
    manifest = json.loads((installer.ROOT / '.runtime/launcher-install.json').read_text())
    assert len(manifest['files']) == 4
    for row in manifest['files']:
        assert installer.digest(Path(row['path']).read_bytes()) == row['sha256']
        assert manifest['owner'] in Path(row['path']).read_text()
    installer.install()
    assert not any(args[0] == 'enable' for args in installer.calls)
    installer.uninstall()
    assert all(not Path(row['path']).exists() for row in manifest['files'])
    assert len([args for args in installer.calls if args[0] == 'disable']) == 3
    assert not (installer.ROOT / '.runtime/launcher-install.json').exists()


def test_uninstall_preserves_edited_files_and_does_not_stop_them(installer):
    installer.install()
    core = installer.locations()[1] / 'astra-core.service'
    core.write_text(core.read_text() + '# User modification\n')
    installer.calls.clear()
    installer.uninstall()
    assert core.exists() and 'User modification' in core.read_text()
    assert ['disable', '--now', 'astra-core.service'] not in installer.calls
    retained = json.loads((installer.ROOT / '.runtime/launcher-install.json').read_text())
    assert [row['path'] for row in retained['files']] == [str(core)]


def test_no_manifest_never_removes_or_stops_existing_named_service(installer):
    units = installer.locations()[1]
    units.mkdir(parents=True)
    core = units / 'astra-core.service'
    core.write_text('SYNTHETIC_UNRELATED_UNIT')
    installer.uninstall()
    assert core.read_text() == 'SYNTHETIC_UNRELATED_UNIT'
    assert not any(args[0] == 'disable' for args in installer.calls)


def test_install_refuses_symlink_destination(installer, tmp_path):
    applications = installer.locations()[0]
    applications.mkdir(parents=True)
    outside = tmp_path / 'outside'
    outside.write_text('SYNTHETIC_PRIVATE_SENTINEL')
    (applications / 'astra-companion.desktop').symlink_to(outside)
    with pytest.raises(OSError): installer.install()
    assert outside.read_text() == 'SYNTHETIC_PRIVATE_SENTINEL'


def test_installer_does_not_mask_unit_from_different_location(installer, monkeypatch):
    monkeypatch.setattr(installer, 'systemctl', lambda args: subprocess.CompletedProcess(args, 0, '/etc/systemd/user/astra-core.service', ''))
    with pytest.raises(RuntimeError, match='Refusing to mask'):
        installer.install()
    assert not (installer.locations()[0] / 'astra-companion.desktop').exists()


def test_interrupted_install_journal_can_safely_remove_partial_files(installer, monkeypatch):
    original = installer.atomic_write
    def fail(path, data, mode):
        if path.name == 'astra-backend.service': raise OSError('synthetic full disk')
        return original(path, data, mode)
    monkeypatch.setattr(installer, 'atomic_write', fail)
    with pytest.raises(OSError, match='synthetic full disk'): installer.install()
    record = json.loads((installer.ROOT / '.runtime/launcher-install.json').read_text())
    assert record['files']
    assert (installer.locations()[0] / 'astra-companion.desktop').exists()
    monkeypatch.setattr(installer, 'atomic_write', original)
    installer.uninstall()
    assert not any(Path(row['path']).exists() for row in record['files'])


def test_uninstall_never_stops_unit_resolved_outside_owned_path(installer, monkeypatch):
    installer.install()
    original = installer.systemctl
    def foreign(args):
        if args[0] == 'show' and args[-1] == 'astra-core.service':
            installer.calls.append(args)
            return subprocess.CompletedProcess(args, 0, '/etc/systemd/user/astra-core.service', '')
        return original(args)
    monkeypatch.setattr(installer, 'systemctl', foreign)
    installer.calls.clear()
    installer.uninstall()
    assert (installer.locations()[1] / 'astra-core.service').exists()
    assert ['disable', '--now', 'astra-core.service'] not in installer.calls
