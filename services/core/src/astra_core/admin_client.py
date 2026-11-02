"""Unprivileged Core's client for its own short-lived root helper only."""
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import threading
import time

from .security import CoreError

HELPER = Path('/usr/local/libexec/astra-companion-admin')
_lock = threading.RLock()
_generation = 0
_pending = None
_lease_process = None


def _start_ticks():
    return Path('/proc/self/stat').read_text().rsplit(')', 1)[1].split()[19]


def _socket_path():
    return Path('/run/astra-companion-admin') / str(os.getuid()) / f'core-{os.getpid()}-{_start_ticks()}.sock'


def _installed():
    try:
        info = HELPER.lstat()
        return stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022 and bool(info.st_mode & 0o100)
    except OSError:
        return False


def call(op, params, *, expected_epoch=None, expected_session_id=None):
    if op not in ('status', 'stop', 'cancel', 'list', 'read', 'write', 'exec') or not isinstance(params, dict):
        raise CoreError('INVALID_ADMIN_REQUEST')
    if op != 'status' and (expected_session_id is None or expected_epoch is None):
        current = call('status', {})
        if expected_session_id is None: expected_session_id = current['session_id']
        if expected_epoch is None: expected_epoch = current['epoch'] + (1 if op == 'cancel' else 0)
    payload = json.dumps({'op': op, 'params': params, 'epoch': expected_epoch, 'session_id': expected_session_id}, ensure_ascii=False).encode() + b'\n'
    if len(payload) > 131072: raise CoreError('ADMIN_REQUEST_LIMIT')
    timeout = max(5, min(330, params.get('timeout_seconds', 60) + 15)) if op == 'exec' else 10
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
            connection.settimeout(timeout)
            connection.connect(str(_socket_path()))
            connection.sendall(payload)
            chunks = bytearray()
            while not chunks.endswith(b'\n'):
                part = connection.recv(65536)
                if not part: raise CoreError('ADMIN_CONNECTION_CLOSED')
                chunks.extend(part)
                if len(chunks) > 262144: raise CoreError('ADMIN_RESPONSE_LIMIT')
            result = json.loads(chunks)
        if result.get('ok') is not True:
            code = result.get('error_code')
            raise CoreError(code if isinstance(code, str) and code.replace('_', '').isalnum() and code.isupper() else 'ADMIN_OPERATION_FAILED')
        if not isinstance(result.get('data'), dict): raise CoreError('ADMIN_PROTOCOL_ERROR')
        return result['data']
    except CoreError:
        raise
    except (OSError, ValueError, TypeError):
        raise CoreError('ADMIN_UNAVAILABLE') from None


def status():
    base = {'active': False, 'installed': _installed(), 'root_helper_installed': _installed(), 'core_pid': os.getpid(), 'running_count': 0}
    with _lock: base['starting'] = _pending is not None
    try: return {**base, **call('status', {})}
    except CoreError: return base


def start():
    global _generation, _pending, _lease_process
    if not _installed(): raise CoreError('ADMIN_HELPER_NOT_INSTALLED')
    if status()['active']: return status()
    with _lock:
        if _pending is not None: raise CoreError('ADMIN_START_BUSY')
        _generation += 1; generation = _generation
        try:
            process = subprocess.Popen(['/usr/bin/pkexec', str(HELPER), '--uid', str(os.getuid()),
                '--core-pid', str(os.getpid()), '--core-start', _start_ticks()], stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            process.stdin.write(b'ASTRA_ADMIN_SESSION\n'); process.stdin.flush()
        except OSError: raise CoreError('ADMIN_AUTH_UNAVAILABLE') from None
        _pending = process
    deadline = time.monotonic() + 110
    try:
        while time.monotonic() < deadline:
            with _lock:
                if _generation != generation: raise CoreError('ADMIN_START_CANCELLED')
            current = status()
            if current['active']:
                with _lock:
                    if _generation != generation: raise CoreError('ADMIN_START_CANCELLED')
                    _lease_process = process
                return current
            if process.poll() is not None: raise CoreError('ADMIN_AUTH_CANCELLED_OR_FAILED')
            time.sleep(.1)
        raise CoreError('ADMIN_AUTH_TIMEOUT')
    finally:
        with _lock:
            if _pending is process: _pending = None
            keep = _lease_process is process and _generation == generation
        if not keep:
            try: process.stdin.close()
            except (OSError, ValueError): pass
            # A root-owned pkexec cannot be signalled by this UID. Closing its
            # lease pipe makes a late-authenticated helper reject startup.
            try: process.terminate()
            except (OSError, ProcessLookupError): pass


def stop():
    global _generation, _pending, _lease_process
    with _lock:
        _generation += 1
        processes = [p for p in (_pending, _lease_process) if p is not None]
        _pending = _lease_process = None
    try: result = call('stop', {})
    except CoreError: result = {'active': False, 'stopped': True}
    for process in processes:
        try: process.stdin.close()
        except (OSError, ValueError): pass
        try: process.terminate()
        except (OSError, ProcessLookupError): pass
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline and status()['active']: time.sleep(.05)
    if status()['active']: raise CoreError('ADMIN_STOP_PENDING')
    return {**result, **status()}
