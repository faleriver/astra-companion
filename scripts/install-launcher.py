#!/usr/bin/env python3
"""Install/uninstall only proven checkout-owned files; never enable autostart."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import uuid

ROOT = Path(__file__).resolve().parent.parent

def digest(data):
    return hashlib.sha256(data).hexdigest()

def recorded_hashes(item):
    return {item.get('sha256'), item.get('previous_sha256')} - {None}

def locations():
    return (Path(os.environ.get('XDG_DATA_HOME', str(Path.home() / '.local/share'))) / 'applications',
            Path(os.environ.get('XDG_CONFIG_HOME', str(Path.home() / '.config'))) / 'systemd/user')

def private_state():
    state = ROOT / '.runtime'
    if state.is_symlink(): raise RuntimeError('Unsafe checkout state directory')
    state.mkdir(parents=True, exist_ok=True, mode=0o700)
    state.chmod(0o700)
    return state

def read_regular(path):
    import stat
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1 or info.st_size > 100000:
            raise RuntimeError('Unsafe install file')
        return os.read(fd, 100001)
    finally: os.close(fd)

def atomic_write(path, data, mode):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.' + secrets.token_hex(8) + '.tmp')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data); stream.flush(); os.fsync(stream.fileno())
        temp.chmod(mode)
        temp.replace(path)
    finally: temp.unlink(missing_ok=True)

def owner_id(state):
    path = state / 'checkout-id'
    if path.exists() or path.is_symlink():
        value = read_regular(path).decode().strip()
        uuid.UUID(value)
        return value
    value = str(uuid.uuid4())
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as stream: stream.write(value)
    return value

def manifest(state, owner):
    path = state / 'launcher-install.json'
    if not path.exists() and not path.is_symlink(): return {'version': 1, 'owner': owner, 'root': str(ROOT), 'files': []}
    obj = json.loads(read_regular(path))
    if obj.get('owner') != owner or obj.get('root') != str(ROOT) or obj.get('version') != 1:
        raise RuntimeError('Install manifest belongs to another checkout')
    return obj

def quote_systemd(path):
    value = str(path)
    if any(ord(c) < 32 for c in value): raise RuntimeError('Invalid checkout path')
    return '"' + value.replace('\\', '\\\\').replace('"', '\\"').replace('%', '%%') + '"'

def render(owner):
    applications, units = locations()
    marker = '# AC1 checkout owner: ' + owner
    launch = str(ROOT / 'scripts/launch.sh').replace('\\', '\\\\').replace('"', '\\"').replace('`', '\\`').replace('$', '\\$').replace('%', '%%')
    files = [{'path': str(applications / 'astra-companion.desktop'), 'kind': 'desktop', 'content': f'''{marker}
[Desktop Entry]
Type=Application
Name=Astra Companion
Name[zh_CN]=Astra 桌面伴侣
Comment=本地 Live2D 智能助手
Exec="{launch}"
Icon={ROOT}/config/astra-icon.svg
Terminal=false
Categories=Utility;Education;
StartupNotify=true
X-AC1-Owner={owner}
'''.encode()}]
    for service in ('core', 'backend', 'ollama'):
        files.append({'path': str(units / f'astra-{service}.service'), 'kind': 'unit', 'service': f'astra-{service}.service', 'content': f'''{marker}
[Unit]
Description=Astra Companion {service} (manual opt-in)
After=graphical-session.target
PartOf=graphical-session.target

[Service]
Type=simple
WorkingDirectory={quote_systemd(ROOT)}
ExecStart=/usr/bin/python3 {quote_systemd(ROOT / 'scripts/ac1.py')} _worker {service}
Restart=on-failure
RestartSec=5
TimeoutStopSec=10
KillMode=control-group
UMask=0077

[Install]
WantedBy=default.target
'''.encode()})
    return files

def systemctl(args):
    try:
        return subprocess.run(['/usr/bin/systemctl', '--user', *args], capture_output=True, text=True, timeout=10, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return subprocess.CompletedProcess(args, 1, '', '')

def install():
    state = private_state(); owner = owner_id(state)
    previous = manifest(state, owner)
    owned = {row['path']: row for row in previous['files']}
    files = render(owner)
    # Check every destination before writing any application/unit file.
    for item in files:
        path = Path(item['path'])
        if path.exists() or path.is_symlink():
            old = owned.get(str(path))
            data = read_regular(path)
            if old is None or digest(data) not in recorded_hashes(old) or ('# AC1 checkout owner: ' + owner).encode() not in data:
                raise RuntimeError(f'Refusing to overwrite an unowned or edited file: {path}')
        if item['kind'] == 'unit':
            response = systemctl(['show', '--property=FragmentPath', '--value', item['service']])
            fragment = response.stdout.strip()
            if response.returncode == 0 and fragment and Path(fragment) != path:
                raise RuntimeError(f'Refusing to mask an existing unit: {item["service"]}')
    rows = []
    for item in files:
        row = {k: v for k, v in item.items() if k != 'content'} | {'sha256': digest(item['content'])}
        if Path(item['path']).exists(): row['previous_sha256'] = digest(read_regular(Path(item['path'])))
        rows.append(row)
    # Journal planned content before any write. An interrupted install remains
    # reviewable/removable, and only exact known old/new content is ever adopted.
    atomic_write(state / 'launcher-install.json', json.dumps({'version': 1, 'owner': owner, 'root': str(ROOT), 'files': rows}, indent=2).encode(), 0o600)
    for item in files: atomic_write(Path(item['path']), item['content'], 0o644)
    for row in rows: row.pop('previous_sha256', None)
    atomic_write(state / 'launcher-install.json', json.dumps({'version': 1, 'owner': owner, 'root': str(ROOT), 'files': rows}, indent=2).encode(), 0o600)
    systemctl(['daemon-reload'])
    print('Installed checkout-owned menu entry and user-service templates; none enabled.')

def uninstall():
    state = private_state(); owner = owner_id(state)
    record = manifest(state, owner)
    expected = {item['path']: item for item in render(owner)}
    retained = []
    for item in record['files']:
        path = Path(item['path'])
        planned = expected.get(item['path'])
        if planned is None or item.get('kind') != planned['kind'] or item.get('service') != planned.get('service'):
            retained.append(item); print('Preserved unexpected manifest path'); continue
        if not path.exists() and not path.is_symlink(): continue
        try:
            data = read_regular(path)
        except (OSError, RuntimeError):
            retained.append(item); print(f'Preserved unsafe or replaced file: {path}'); continue
        if digest(data) not in recorded_hashes(item) or ('# AC1 checkout owner: ' + owner).encode() not in data:
            retained.append(item); print(f'Preserved edited or unowned file: {path}'); continue
        if item['kind'] == 'unit':
            response = systemctl(['show', '--property=FragmentPath', '--value', item['service']])
            fragment = response.stdout.strip()
            if response.returncode == 0 and fragment and Path(fragment) != path:
                retained.append(item); print(f'Preserved unit resolved elsewhere: {path}'); continue
            if response.returncode == 0 and fragment:
                disabled = systemctl(['disable', '--now', item['service']])
                if disabled.returncode != 0:
                    retained.append(item); print(f'Preserved unit that could not be stopped: {path}'); continue
        path.unlink()
    if retained:
        atomic_write(state / 'launcher-install.json', json.dumps(record | {'files': retained}, indent=2).encode(), 0o600)
    else:
        (state / 'launcher-install.json').unlink(missing_ok=True)
    systemctl(['daemon-reload'])
    print('Removed only matching checkout-owned launch files. Source, runtimes, models and personal data retained.')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--uninstall', action='store_true')
    args = parser.parse_args()
    try:
        uninstall() if args.uninstall else install()
    except (OSError, RuntimeError, ValueError) as exc:
        raise SystemExit(str(exc)) from None
