#!/usr/bin/env python3
"""Install the reviewed standalone helper; default is a read-only plan.

--activate binds a root session to this checkout's already-running Core only.
No sudoers change, system service, stored password or root Electron process.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
HELPER = Path('/usr/local/libexec/astra-companion-admin')


def core_identity():
    runtime = Path(os.environ.get('XDG_RUNTIME_DIR', f'/run/user/{os.getuid()}')) / 'astra-companion/core.sock'
    import socket, struct
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.connect(str(runtime))
        pid, uid, _ = struct.unpack('3i', client.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize('3i')))
    if uid != os.getuid() or pid <= 1: raise ValueError('CORE_IDENTITY_REQUIRED')
    start = Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()[19]
    return {'pid': pid, 'uid': uid, 'start_ticks': start}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--activate', action='store_true', help='With --apply, open a root session bound to the current Core process')
    args = parser.parse_args()
    source = ROOT / 'scripts/astra-admin-broker.py'
    fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022: raise ValueError('UNSAFE_HELPER_SOURCE')
        raw = os.read(fd, 131073)
    finally: os.close(fd)
    if len(raw) > 131072 or not raw.startswith(b'#!/usr/bin/python3 -I\n'): raise ValueError('INVALID_STANDALONE_HELPER')
    compile(raw, str(source), 'exec')
    from importlib.util import spec_from_file_location, module_from_spec
    spec = spec_from_file_location('astra_host_policy_installer', ROOT / 'host_runtime.py')
    policy = module_from_spec(spec); spec.loader.exec_module(policy)
    cfg = policy.load_host_access(ROOT)
    if not cfg['enabled']: raise ValueError('HOST_FEATURE_DISABLED')
    identity = core_identity() if args.activate else None
    plan = {'mode': 'apply' if args.apply else 'dry-run', 'source_sha256': hashlib.sha256(raw).hexdigest(),
        'target': str(HELPER), 'owner': 'root:root', 'permissions': '0755', 'approval_mode': cfg['approval_mode'],
        'activate_for_core': identity, 'sudoers_changed': False, 'system_service_installed': False,
        'password_stored': False, 'model_or_gui_root': False}
    print(json.dumps(plan, ensure_ascii=False, indent=2), flush=True)
    if not args.apply: return
    for parent in (Path('/usr'), Path('/usr/local')):
        info = parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022: raise ValueError('UNSAFE_INSTALL_PARENT')
    if HELPER.parent.exists():
        info = HELPER.parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022: raise ValueError('UNSAFE_INSTALL_PARENT')
    else:
        subprocess.run(['/usr/bin/sudo', '--', '/usr/bin/install', '-d', '-o', 'root', '-g', 'root', '-m', '0755', str(HELPER.parent)], check=True)
    if HELPER.is_symlink(): raise ValueError('HELPER_SYMLINK_REFUSED')
    # Pass the already reviewed immutable bytes through stdin. This works with
    # sudo implementations that isolate /proc views or close caller descriptors.
    # The isolated privileged installer verifies the digest before atomic publish.
    installer = r'''
import hashlib,os,pathlib,stat,sys,uuid
target=pathlib.Path(sys.argv[1]);expected=sys.argv[2]
raw=sys.stdin.buffer.read(131073)
if len(raw)>131072 or hashlib.sha256(raw).hexdigest()!=expected:raise SystemExit('HELPER_DIGEST_CHANGED')
parent=os.open(target.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
info=os.fstat(parent)
if info.st_uid!=0 or info.st_mode&0o022:raise SystemExit('UNSAFE_PARENT')
name='.astra-admin-'+uuid.uuid4().hex
fd=os.open(name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=parent)
try:
 offset=0
 while offset<len(raw):offset+=os.write(fd,raw[offset:])
 os.fchown(fd,0,0);os.fchmod(fd,0o755);os.fsync(fd)
finally:os.close(fd)
os.replace(name,target.name,src_dir_fd=parent,dst_dir_fd=parent);os.fsync(parent);os.close(parent)
'''
    subprocess.run(['/usr/bin/sudo', '--', '/usr/bin/python3', '-I', '-c', installer,
        str(HELPER), plan['source_sha256']], input=raw, check=True)
    installed = HELPER.lstat()
    if installed.st_uid != 0 or installed.st_mode & 0o022 or hashlib.sha256(HELPER.read_bytes()).hexdigest() != plan['source_sha256']:
        raise ValueError('INSTALLED_HELPER_VERIFICATION_FAILED')
    if identity:
        # Explicit terminal authorization starts only this Core lifetime. The
        # GUI's later start button uses pkexec plus a cancellable stdin lease.
        command = ['/usr/bin/sudo', '--', str(HELPER), '--uid', str(identity['uid']), '--core-pid', str(identity['pid']),
            '--core-start', identity['start_ticks'], '--no-stdin-lease', '--detach']
        log = ROOT / '.runtime/host-admin-bootstrap.log'
        log.parent.mkdir(mode=0o700, exist_ok=True)
        with log.open('ab') as output:
            log.chmod(0o600)
            process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=output, stderr=output)
        # Keep the authenticated TTY alive until sudo has actually started the
        # detached helper. Returning directly can kill a still-starting sudo.
        if process.wait(timeout=30) != 0: raise ValueError('ADMIN_ACTIVATION_FAILED')
        import socket, struct
        address = Path('/run/astra-companion-admin') / str(identity['uid']) / f"core-{identity['pid']}-{identity['start_ticks']}.sock"
        deadline = time.monotonic() + 5; peer_pid = None
        while time.monotonic() < deadline:
            try:
                with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
                    connection.connect(str(address))
                    peer_pid, peer_uid, _ = struct.unpack('3i', connection.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize('3i')))
                    if peer_uid != 0: raise ValueError('ADMIN_PEER_NOT_ROOT')
                    break
            except OSError: time.sleep(.05)
        if peer_pid is None: raise ValueError('ADMIN_ACTIVATION_NOT_READY')
        print(json.dumps({'installed': True, 'activation_started': True, 'activation_verified': True, 'root_helper_pid': peer_pid}), flush=True)
    else: print(json.dumps({'installed': True, 'activation_started': False}), flush=True)


if __name__ == '__main__': main()
