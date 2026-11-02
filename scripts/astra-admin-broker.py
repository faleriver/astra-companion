#!/usr/bin/python3 -I
"""Root-owned local executor. Accept only the bound Core PID, never TCP.

Installed standalone: stdlib only, no imports from a user-writable checkout.
No sudoers rule, background system service, shell transcript or password file.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import select
import selectors
import signal
import socket
import socketserver
import stat
import struct
import subprocess
import sys
import threading
import time
import uuid

MAX_WIRE = 131072
MAX_OUTPUT = 32768
MAX_HASH = 16 * 1024 * 1024
ACTIVE = set()
ACTIVE_EPOCHS = {}
CANCELLED = set()
ACTIVE_LOCK = threading.RLock()
HALT = threading.Event()


class Denied(Exception):
    pass


def identity(pid):
    try:
        path = Path(f'/proc/{pid}')
        fields = (path / 'stat').read_text().rsplit(')', 1)[1].split()
        return None if fields[0] in ('Z', 'X') else (path.stat().st_uid, fields[19])
    except (OSError, ValueError, IndexError):
        return None


def absolute(value):
    if not isinstance(value, str) or not value.startswith('/') or '\0' in value or len(value) > 4096:
        raise Denied('INVALID_PATH')
    return str(Path(value).resolve(strict=False))


def parent_fd(path):
    # Callers resolve the parent first. Do not resolve the final write target:
    # its O_NOFOLLOW open must reject a replaced/late symbolic link.
    parts = Path(path).parts
    if len(parts) < 2:
        raise Denied('INVALID_FILE_PATH')
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in parts[1:-1]:
            next_fd = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd); fd = next_fd
        return fd, parts[-1]
    except BaseException:
        os.close(fd); raise


def file_hash(fd):
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode):
        raise Denied('NOT_REGULAR_FILE')
    if info.st_size > MAX_HASH:
        return None
    digest = hashlib.sha256(); os.lseek(fd, 0, os.SEEK_SET)
    left = MAX_HASH + 1
    while left:
        chunk = os.read(fd, min(left, 65536))
        if not chunk: return digest.hexdigest()
        digest.update(chunk); left -= len(chunk)
    return None


def write_file(p):
    content = p.get('content')
    if not isinstance(content, str) or len(content.encode()) > 32768:
        raise Denied('WRITE_LIMIT_EXCEEDED')
    create = p.get('create', False)
    if type(create) is not bool: raise Denied('INVALID_PARAMS')
    if not create and (not isinstance(p.get('expected_sha256'), str) or len(p['expected_sha256']) != 64):
        raise Denied('EXPECTED_SHA256_REQUIRED')
    value = p.get('path')
    if not isinstance(value, str) or not value.startswith('/') or '\0' in value or len(value) > 4096:
        raise Denied('INVALID_PATH')
    supplied = Path(value)
    path = str(supplied.parent.resolve(strict=True) / supplied.name)
    directory, name = parent_fd(path)
    temp = '.astra-host-' + uuid.uuid4().hex
    old = None; exists = False
    try:
        try:
            old = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
            exists = True
        except FileNotFoundError:
            if not create: raise Denied('NOT_FOUND') from None
        if exists:
            if create: raise Denied('ALREADY_EXISTS')
            old_info = os.fstat(old)
            if old_info.st_nlink != 1: raise Denied('MULTIPLE_HARDLINKS_USE_EXPLICIT_EXEC')
            digest = file_hash(old)
            if digest is None: raise Denied('HASH_SIZE_LIMIT_USE_EXPLICIT_EXEC')
            if digest != p['expected_sha256']: raise Denied('CONTENT_CHANGED')
        target = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
        try:
            raw = content.encode(); offset = 0
            while offset < len(raw): offset += os.write(target, raw[offset:])
            if exists:
                os.fchown(target, old_info.st_uid, old_info.st_gid)
                os.fchmod(target, stat.S_IMODE(old_info.st_mode))
                # Keep ACLs/extended metadata when atomically replacing a file.
                for attribute in os.listxattr(old):
                    os.setxattr(target, attribute, os.getxattr(old, attribute))
            os.fsync(target)
        finally:
            os.close(target)
        if exists:
            now = os.stat(name, dir_fd=directory, follow_symlinks=False)
            if (now.st_dev, now.st_ino, now.st_mtime_ns, now.st_size) != (old_info.st_dev, old_info.st_ino, old_info.st_mtime_ns, old_info.st_size):
                raise Denied('CONTENT_CHANGED')
            os.replace(temp, name, src_dir_fd=directory, dst_dir_fd=directory)
        else:
            os.link(temp, name, src_dir_fd=directory, dst_dir_fd=directory, follow_symlinks=False)
            os.unlink(temp, dir_fd=directory)
        os.fsync(directory)
        return {'operation': 'write', 'success': True, 'path': path, 'bytes_written': len(raw), 'sha256': hashlib.sha256(raw).hexdigest(), 'created': not exists, 'uid': os.geteuid()}
    finally:
        try: os.unlink(temp, dir_fd=directory)
        except FileNotFoundError: pass
        if old is not None: os.close(old)
        os.close(directory)


def stop_process(proc):
    try: os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError: pass
    # The leader can exit before descendants. A successful leader.wait does
    # not prove the group is gone, including TERM-ignoring background children.
    deadline = time.monotonic() + .4
    while time.monotonic() < deadline:
        try: os.killpg(proc.pid, 0)
        except ProcessLookupError: break
        time.sleep(.02)
    try: os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError: pass
    try: proc.wait(timeout=2)
    except subprocess.TimeoutExpired: pass


def execute(p, server, epoch):
    command = p.get('command'); timeout = p.get('timeout_seconds', 60)
    if not isinstance(command, str) or not command.strip() or '\0' in command or len(command) > 12000:
        raise Denied('INVALID_COMMAND')
    if type(timeout) is not int or not 1 <= timeout <= 300: raise Denied('INVALID_TIMEOUT')
    cwd = absolute(p.get('cwd', '/'))
    env = {'PATH': '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', 'HOME': '/root', 'USER': 'root', 'LOGNAME': 'root', 'LANG': 'C.UTF-8', 'SHELL': '/bin/bash'}
    with ACTIVE_LOCK:
        if HALT.is_set() or epoch < server.exec_epoch: raise Denied('ADMIN_REQUEST_CANCELLED')
        server.exec_epoch = epoch
        proc = subprocess.Popen(['/bin/bash', '-s'], cwd=cwd, stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, start_new_session=True)
        ACTIVE.add(proc); ACTIVE_EPOCHS[proc] = epoch
    output = bytearray(); truncated = False; timed_out = False; cancelled = False
    start = time.monotonic(); selector = selectors.DefaultSelector()
    selector.register(proc.stdout, selectors.EVENT_READ, 'output')
    selector.register(proc.stdin, selectors.EVENT_WRITE, 'script')
    os.set_blocking(proc.stdout.fileno(), False); os.set_blocking(proc.stdin.fileno(), False)
    script = command.encode() + b'\n'; script_offset = 0
    try:
        while selector.get_map():
            with ACTIVE_LOCK: explicitly_cancelled = proc in CANCELLED
            if explicitly_cancelled:
                cancelled = True; stop_process(proc); break
            if HALT.is_set():
                cancelled = True; stop_process(proc); break
            if time.monotonic() - start > timeout:
                timed_out = True; stop_process(proc); break
            for key, _ in selector.select(.1):
                if key.data == 'script':
                    try: script_offset += os.write(key.fd, script[script_offset:script_offset + 4096])
                    except BrokenPipeError: script_offset = len(script)
                    if script_offset >= len(script):
                        selector.unregister(key.fd); proc.stdin.close()
                    continue
                chunk = os.read(key.fd, 65536)
                if not chunk: selector.unregister(key.fd); continue
                remaining = MAX_OUTPUT - len(output)
                output.extend(chunk[:max(0, remaining)])
                truncated |= len(chunk) > remaining
        remaining = max(.1, timeout - (time.monotonic() - start))
        try: proc.wait(timeout=remaining)
        except subprocess.TimeoutExpired: timed_out = True; stop_process(proc)
    finally:
        selector.close(); proc.stdout.close(); proc.stdin.close()
        with ACTIVE_LOCK:
            cancelled |= proc in CANCELLED
            ACTIVE.discard(proc); ACTIVE_EPOCHS.pop(proc, None); CANCELLED.discard(proc)
        stop_process(proc)
    return {'operation': 'exec', 'success': proc.returncode == 0 and not timed_out and not cancelled,
            'exit_code': proc.returncode, 'output': output.decode('utf-8', errors='replace'),
            'truncated': truncated, 'timed_out': timed_out, 'cancelled': cancelled, 'duration_seconds': round(time.monotonic() - start, 3), 'uid': os.geteuid()}


def operation(op, p, server, epoch):
    if op == 'exec': return execute(p, server, epoch)
    if op == 'write':
        with ACTIVE_LOCK:
            if HALT.is_set() or epoch < server.exec_epoch: raise Denied('ADMIN_REQUEST_CANCELLED')
            server.exec_epoch = epoch
            return write_file(p)
    path = absolute(p.get('path'))
    if op == 'list':
        limit = p.get('limit', 100)
        if type(limit) is not int or not 1 <= limit <= 200: raise Denied('INVALID_LIMIT')
        rows = []
        with os.scandir(path) as listing:
            for entry in listing:
                if len(rows) >= limit: return {'operation': 'list', 'success': True, 'path': path, 'entries': rows, 'truncated': True, 'uid': os.geteuid()}
                info = entry.stat(follow_symlinks=False)
                rows.append({'name': entry.name, 'type': 'symlink' if stat.S_ISLNK(info.st_mode) else 'directory' if stat.S_ISDIR(info.st_mode) else 'file' if stat.S_ISREG(info.st_mode) else 'special', 'size': info.st_size})
        return {'operation': 'list', 'success': True, 'path': path, 'entries': rows, 'truncated': False, 'uid': os.geteuid()}
    if op == 'read':
        offset, maximum = p.get('offset', 0), p.get('max_bytes', 16384)
        if type(offset) is not int or not 0 <= offset <= 1024**4 or type(maximum) is not int or not 1 <= maximum <= MAX_OUTPUT: raise Denied('INVALID_RANGE')
        directory, name = parent_fd(path)
        try: fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        finally: os.close(directory)
        try:
            digest = file_hash(fd); info = os.fstat(fd); os.lseek(fd, offset, os.SEEK_SET)
            raw = os.read(fd, maximum + 1)
        finally: os.close(fd)
        try: content = raw[:maximum].decode('utf-8')
        except UnicodeDecodeError: content = raw[:maximum].decode('utf-8', errors='replace')
        return {'operation': 'read', 'success': True, 'path': path, 'text': content, 'offset': offset, 'bytes_read': min(len(raw), maximum),
                'size': info.st_size, 'truncated': len(raw) > maximum, 'sha256': digest,
                'sha256_scope': 'whole_file' if digest else 'unavailable_size_limit', 'uid': os.geteuid()}
    raise Denied('UNKNOWN_OPERATION')


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        uid = pid = None
        try:
            pid, uid, _ = struct.unpack('3i', self.request.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize('3i')))
            if pid != self.server.core_pid or uid != self.server.core_uid or identity(pid) != (uid, self.server.core_start): raise Denied('CORE_IDENTITY_REQUIRED')
            self.request.settimeout(5)
            raw = self.rfile.readline(MAX_WIRE + 1)
            if not raw.endswith(b'\n') or len(raw) > MAX_WIRE: raise Denied('REQUEST_LIMIT')
            body = json.loads(raw)
            if not isinstance(body, dict) or set(body) != {'op', 'params', 'epoch', 'session_id'} or not isinstance(body['params'], dict): raise Denied('INVALID_REQUEST')
            op = body['op']
            epoch = body['epoch']
            if op != 'status':
                if body['session_id'] != self.server.session_id: raise Denied('ADMIN_SESSION_CHANGED')
                if type(epoch) is not int or epoch < 0: raise Denied('INVALID_ADMIN_EPOCH')
            if op == 'status':
                with ACTIVE_LOCK: running = len(ACTIVE)
                data = {'active': True, 'uid': os.geteuid(), 'pid': os.getpid(), 'core_pid': self.server.core_pid,
                        'running_count': running, 'session_id': self.server.session_id, 'epoch': self.server.exec_epoch}
            elif op == 'cancel':
                with ACTIVE_LOCK:
                    self.server.exec_epoch = max(epoch, self.server.exec_epoch)
                    children = [p for p in ACTIVE if ACTIVE_EPOCHS[p] < epoch]
                    CANCELLED.update(children)
                for child in children: stop_process(child)
                data = {'cancelled_count': len(children), 'active': True}
            elif op == 'stop':
                HALT.set(); data = {'active': False, 'stopped': True}
            else:
                with ACTIVE_LOCK:
                    if HALT.is_set(): raise Denied('ADMIN_SESSION_CLOSING')
                    if epoch < self.server.exec_epoch: raise Denied('ADMIN_REQUEST_CANCELLED')
                    self.server.exec_epoch = epoch
                data = operation(op, body['params'], self.server, epoch)
            result = {'ok': True, 'data': data, 'error_code': None}
        except Denied as error: result = {'ok': False, 'data': None, 'error_code': str(error)}
        except (OSError, ValueError, TypeError, KeyError): result = {'ok': False, 'data': None, 'error_code': 'ADMIN_OPERATION_FAILED'}
        except Exception: result = {'ok': False, 'data': None, 'error_code': 'ADMIN_INTERNAL_ERROR'}
        try: self.wfile.write(json.dumps(result, ensure_ascii=False).encode() + b'\n')
        except (OSError, ValueError): pass


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    block_on_close = False
    def handle_error(self, request, client_address): pass  # never log command/file/exception bodies


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--uid', type=int, required=True); parser.add_argument('--core-pid', type=int, required=True)
    parser.add_argument('--core-start', required=True); parser.add_argument('--no-stdin-lease', action='store_true')
    parser.add_argument('--detach', action='store_true', help='Explicit terminal bootstrap only, after sudo authentication')
    args = parser.parse_args()
    if os.geteuid() != 0 or args.uid <= 0 or args.core_pid <= 1 or identity(args.core_pid) != (args.uid, args.core_start): return 2
    if args.detach:
        if not args.no_stdin_lease: return 2
        if os.fork(): return 0
        os.setsid()
    if not args.no_stdin_lease:
        # A cancelled or closed Core startup cannot activate after a late auth.
        if not select.select([0], [], [], 110)[0]: return 2
        lease = os.read(0, 4096)
        if lease != b'ASTRA_ADMIN_SESSION\n': return 2
        if select.select([0], [], [], 0)[0] and not os.read(0, 1): return 2
    os.umask(0o077)
    top = Path('/run/astra-companion-admin'); parent = top / str(args.uid)
    for directory in (top, parent):
        directory.mkdir(exist_ok=True, mode=0o711)
        info = directory.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022: return 2
        directory.chmod(0o711)
    path = parent / f'core-{args.core_pid}-{args.core_start}.sock'
    # Never unlink an existing live or unexpected socket.
    if path.exists() or path.is_symlink(): return 2
    server = Server(str(path), Handler); server.core_pid = args.core_pid; server.core_uid = args.uid; server.core_start = args.core_start
    server.session_id = uuid.uuid4().hex; server.exec_epoch = 0
    os.chown(path, args.uid, -1); path.chmod(0o600)
    signal.signal(signal.SIGTERM, lambda *_: HALT.set()); signal.signal(signal.SIGINT, lambda *_: HALT.set())
    server.timeout = .2
    try:
        while not HALT.is_set() and identity(args.core_pid) == (args.uid, args.core_start):
            if not args.no_stdin_lease and select.select([0], [], [], 0)[0] and not os.read(0, 1): break
            server.handle_request()
    finally:
        HALT.set()
        with ACTIVE_LOCK: children = list(ACTIVE)
        for child in children: stop_process(child)
        server.server_close()
        try: path.unlink()
        except FileNotFoundError: pass
    return 0


if __name__ == '__main__': raise SystemExit(main())
