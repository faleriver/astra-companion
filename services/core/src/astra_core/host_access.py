"""Explicit full-host tools; OS privilege stays in a separate optional broker.

The module never grants itself privileges. Mutating calls are routed by Core's
durable approval state machine; the public methods here perform bounded I/O.
"""
from __future__ import annotations

import hashlib
import importlib
import importlib.util
import os
from pathlib import Path
import re
import secrets
import selectors
import signal
import stat
import subprocess
import sys
import threading
import time
import json
from .security import CoreError

MAX_OUTPUT = 32768

# A user-privilege supervisor owns the command's process group and watches the
# exact Core lifetime. Unlike a thread in Core, it survives an abrupt Core kill
# long enough to reap ordinary background children. No command is put in argv.
_SUPERVISOR = r'''
import ctypes,json,os,signal,subprocess,sys,threading,time
def identity(pid):
    try:
        with open('/proc/%s/stat'%pid) as stream:parts=stream.read().rsplit(')',1)[1].split()
        return parts[19] if parts[0] not in ('Z','X') else None
    except (OSError,ValueError,IndexError):return None
def others():
    group=os.getpgrp()
    for name in os.listdir('/proc'):
        if not name.isdigit() or int(name)==os.getpid():continue
        try:
            with open('/proc/'+name+'/stat') as stream:parts=stream.read().rsplit(')',1)[1].split()
            if parts[0] not in ('Z','X') and int(parts[2])==group:return True
        except (OSError,ValueError,IndexError):pass
    return False
try:
    data=json.load(sys.stdin)
    parent,start=int(sys.argv[1]),sys.argv[2]
    if identity(parent)!=start:os._exit(125)
    # Privilege acquisition belongs to the separate root channel. This also
    # keeps ordinary command groups killable by their current-user owner.
    if ctypes.CDLL(None).prctl(38,1,0,0,0)!=0:os._exit(125)
    def watch():
        while True:
            if identity(parent)!=start:os.killpg(os.getpgrp(),signal.SIGKILL)
            time.sleep(.05)
    threading.Thread(target=watch,daemon=True).start()
    child=subprocess.Popen(['/bin/bash','-s'],stdin=subprocess.PIPE)
    try:child.stdin.write(data['command'].encode()+b'\n');child.stdin.close()
    except BrokenPipeError:pass
    while True:
        if identity(parent)!=start:os.killpg(os.getpgrp(),signal.SIGKILL)
        code=child.poll()
        if code is not None and not others():os._exit(code if code>=0 else 128-code)
        time.sleep(.05)
except BaseException:os._exit(125)
'''


def load_config():
    try:
        path = Path(__file__).resolve().parents[4] / 'host_runtime.py'
        spec = importlib.util.spec_from_file_location('astra_host_runtime', path)
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        return module.load_host_access()
    except Exception:
        return {'enabled': False, 'approval_mode': 'per_action'}


def absolute(value):
    if not isinstance(value, str) or not value.startswith('/') or '\x00' in value or len(value) > 4096:
        raise CoreError('INVALID_PATH')
    return value


def no_controls(value):
    # Preserve file/command semantics; remove terminal escape/control sequences
    # from exec display only, never log the original response or parameters.
    return re.sub(r'[\x00-\x08\x0b-\x1f\x7f]', '', re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]', '', value))


class HostAccess:
    def __init__(self, *, config_loader=None, admin=None):
        self.config_loader = config_loader or load_config
        self.admin = admin
        self._processes = {}
        self._process_lock = threading.Lock()
        self._exec_slot = threading.BoundedSemaphore(1)
        self._epoch = 0
        self._admin_blocked = False

    def lease(self):
        with self._process_lock: return self._epoch

    def broker(self):
        if self.admin is None:
            self.admin = importlib.import_module('astra_core.admin_client')
        return self.admin

    def status(self):
        try:
            cfg = self.config_loader()
            enabled = cfg.get('enabled') is True
            configured = cfg.get('approval_mode', 'per_action')
            if configured not in ('per_action', 'session_auto'): raise ValueError
        except Exception:
            enabled, configured = False, 'per_action'
        try: broker = self.broker().status()
        except Exception: broker = {'active': False, 'installed': False}
        with self._process_lock:
            jobs = len(self._processes)
            active = enabled and broker.get('active') is True and not self._admin_blocked
        root_jobs = broker.get('running_count', 0 if not active else None)
        installed = broker.get('installed', broker.get('root_helper_installed', broker.get('broker_installed', False))) is True
        return {'enabled': enabled, 'admin_active': active,
            'admin_session_id': broker.get('session_id') if active else None,
            'approval_mode': configured if active else 'per_action',
            'configured_approval_mode': configured,
            'broker_installed': installed, 'root_helper_installed': installed,
            'running_user_commands': jobs, 'scope': 'all_absolute_local_paths',
            'root_running_count': root_jobs,
            'running_count': jobs + root_jobs if isinstance(root_jobs, int) else None,
            'user_uid': os.getuid(), 'root_uid': 0}

    def require(self, params=None):
        status = self.status()
        if not status['enabled']: raise CoreError('HOST_ACCESS_DISABLED')
        if params and params.get('as_root') and not status['admin_active']:
            raise CoreError('ADMIN_SESSION_REQUIRED')
        return status

    def start(self):
        self.require()
        with self._process_lock:
            self._epoch += 1
            self._admin_blocked = True
        try: self.broker().start()
        except CoreError: raise
        except Exception: raise CoreError('ADMIN_START_FAILED') from None
        with self._process_lock: self._admin_blocked = False
        return self.status()

    @staticmethod
    def _kill(proc):
        # Even if the leader exited, children holding its output pipe must stop.
        try:
            current = Path(f'/proc/{proc.pid}/stat').read_text().rsplit(')',1)[1].split()[19]
            if current != getattr(proc, '_astra_start_ticks', current): return
        except (FileNotFoundError, ProcessLookupError): pass
        try: os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError: pass

    def cancel(self):
        with self._process_lock:
            self._epoch += 1
            epoch = self._epoch
            processes = list(self._processes.values())
        for proc in processes: self._kill(proc)
        try:
            broker = self.broker()
            broker_status = broker.status()
            if broker_status.get('active'):
                broker.call('cancel', {}, expected_epoch=epoch, expected_session_id=broker_status.get('session_id'))
        except Exception: raise CoreError('HOST_CANCEL_FAILED') from None
        return {'cancel_requested': True, **self.status()}

    def stop(self):
        with self._process_lock: self._admin_blocked = True
        cancel_error = None
        try: self.cancel()
        except CoreError as error: cancel_error = error
        try: self.broker().stop()
        except Exception: raise CoreError('ADMIN_STOP_FAILED') from None
        if cancel_error: raise cancel_error
        return self.status()

    def close(self):
        with self._process_lock:
            self._epoch += 1
            self._admin_blocked = True
            processes = list(self._processes.values())
        for proc in processes: self._kill(proc)
        try: self.broker().stop()
        except Exception: pass

    def call(self, op, params, *, expected_epoch=None, require_admin=False):
        epoch = self.lease()
        status = self.require(params)
        if (expected_epoch is not None and epoch != expected_epoch) or (require_admin and not status['admin_active']):
            raise CoreError('ADMIN_SESSION_CHANGED')
        values = dict(params); as_root = values.pop('as_root', False)
        if as_root:
            try: result = self.broker().call(op, values, expected_epoch=epoch, expected_session_id=status.get('admin_session_id'))
            except CoreError: raise
            except Exception: raise CoreError('ADMIN_OPERATION_FAILED') from None
            result = self._root_result(op, values, result)
        else:
            try:
                if op == 'exec':
                    result = self._exec(**values, _epoch=epoch)
                elif op == 'write':
                    with self._process_lock:
                        if epoch != self._epoch: raise CoreError('HOST_REQUEST_CANCELLED')
                        result = self._write(**values)
                else: result = getattr(self, '_' + op)(**values)
            except CoreError: raise
            except PermissionError: raise CoreError('OS_PERMISSION_DENIED') from None
            except FileExistsError: raise CoreError('FILE_EXISTS') from None
            except FileNotFoundError: raise CoreError('NOT_FOUND') from None
            except (OSError, ValueError, UnicodeError): raise CoreError('HOST_IO_FAILED') from None
        return {**result, 'as_root': as_root, 'authority': 'root_broker' if as_root else 'current_user'}

    @staticmethod
    def _root_result(op, params, value):
        """Normalize the independently versioned root protocol, fail closed."""
        if not isinstance(value, dict) or type(value.get('uid')) is not int or value['uid'] != 0:
            raise CoreError('ADMIN_PROTOCOL_ERROR')
        result = {**value, 'operation': op}
        if op == 'exec':
            if type(value.get('exit_code')) is not int or not isinstance(value.get('output'), str):
                raise CoreError('ADMIN_PROTOCOL_ERROR')
            result['success'] = (value['exit_code'] == 0 and value.get('timed_out') is False
                and value.get('cancelled') is False and value.get('success', True) is not False)
            result['output'] = no_controls(value['output'])
            result.setdefault('output_bytes', len(result['output'].encode()))
        elif op == 'read':
            content = value.get('text', value.get('content'))
            if not isinstance(content, str) or '\0' in content: raise CoreError('ADMIN_PROTOCOL_ERROR')
            if value.get('success') is False: raise CoreError('ADMIN_OPERATION_FAILED')
            result.pop('content', None); result['text'] = content; result['success'] = value.get('success', True) is True
            if value.get('sha256') is None: result.pop('sha256', None)
        elif op == 'list':
            if not isinstance(value.get('entries'), list): raise CoreError('ADMIN_PROTOCOL_ERROR')
            if value.get('success') is False: raise CoreError('ADMIN_OPERATION_FAILED')
            result['success'] = value.get('success', True) is True
        elif op == 'write':
            data = params['content'].encode()
            result['success'] = (type(value.get('bytes_written')) is int and value['bytes_written'] == len(data)
                and value.get('sha256') == hashlib.sha256(data).hexdigest() and value.get('success', True) is not False)
        else: raise CoreError('ADMIN_PROTOCOL_ERROR')
        return result

    def _list(self, path, limit=100):
        absolute(path)
        entries = []
        with os.scandir(path) as iterator:
            for entry in iterator:
                if len(entries) >= limit: return {'operation': 'list', 'path': path, 'entries': entries, 'truncated': True}
                kind = 'symlink' if entry.is_symlink() else 'directory' if entry.is_dir(follow_symlinks=False) else 'file' if entry.is_file(follow_symlinks=False) else 'special'
                entries.append({'name': entry.name, 'type': kind})
        return {'operation': 'list', 'path': path, 'entries': entries, 'truncated': False}

    def _read(self, path, offset=0, max_bytes=16384):
        absolute(path)
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode): raise CoreError('SPECIAL_FILE_DENIED')
            if offset: os.lseek(fd, offset, os.SEEK_SET)
            data = os.read(fd, max_bytes + 1)
            truncated = len(data) > max_bytes; data = data[:max_bytes]
            if b'\0' in data: raise CoreError('BINARY_FILE')
            try: text = data.decode('utf-8')
            except UnicodeDecodeError:
                # A byte boundary may bisect the last UTF8 glyph. Preserve the
                # exact byte offset; callers can retry the same range larger.
                text = data.decode('utf-8', 'replace')
            result = {'operation': 'read', 'path': path, 'offset': offset, 'bytes_read': len(data),
                'text': text, 'truncated': truncated, 'size': info.st_size,
                'range_sha256': hashlib.sha256(data).hexdigest()}
            if offset == 0 and not truncated: result['sha256'] = result['range_sha256']
            return result
        finally: os.close(fd)

    def _write(self, path, content, create=False, expected_sha256=None):
        absolute(path); data = content.encode('utf-8')
        if len(data) > MAX_OUTPUT: raise CoreError('LIMIT_EXCEEDED')
        if create and expected_sha256 is not None: raise CoreError('INVALID_PARAMS')
        if not create and not expected_sha256: raise CoreError('EXPECTED_HASH_REQUIRED')
        target = Path(path); parent = os.open(target.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
        existing, temporary, output = None, None, None
        previous = None if create else expected_sha256
        try:
            if not create:
                existing = os.open(target.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent)
                info = os.fstat(existing)
                if not stat.S_ISREG(info.st_mode): raise CoreError('SPECIAL_FILE_DENIED')
                digest = hashlib.sha256()
                if info.st_size > 1024 * 1024: raise CoreError('LIMIT_EXCEEDED')
                while chunk := os.read(existing, 65536): digest.update(chunk)
                if digest.hexdigest() != expected_sha256: raise CoreError('FILE_CHANGED')
            temporary = '.astra-host-' + secrets.token_hex(16)
            output = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=parent)
            if not create:
                current = os.fstat(output)
                if (current.st_uid, current.st_gid) != (info.st_uid, info.st_gid):
                    os.fchown(output, info.st_uid, info.st_gid)
                os.fchmod(output, stat.S_IMODE(info.st_mode))
            at = 0
            while at < len(data): at += os.write(output, data[at:])
            os.fsync(output); os.close(output); output = None
            if create:
                # Publish without replacing any target created concurrently.
                os.link(temporary, target.name, src_dir_fd=parent, dst_dir_fd=parent, follow_symlinks=False)
                os.unlink(temporary, dir_fd=parent); temporary = None
            else:
                current = os.stat(target.name, dir_fd=parent, follow_symlinks=False)
                if (current.st_dev, current.st_ino, current.st_size, current.st_mtime_ns) != (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns):
                    raise CoreError('FILE_CHANGED')
                os.replace(temporary, target.name, src_dir_fd=parent, dst_dir_fd=parent); temporary = None
            try: os.fsync(parent)
            except OSError: pass  # Publication happened; do not report it as unexecuted.
        finally:
            if output is not None: os.close(output)
            if temporary is not None:
                try: os.unlink(temporary, dir_fd=parent)
                except FileNotFoundError: pass
            if existing is not None: os.close(existing)
            os.close(parent)
        return {'operation': 'write', 'path': path, 'bytes_written': len(data), 'created': create,
            'previous_sha256': previous, 'sha256': hashlib.sha256(data).hexdigest(), 'success': True}

    def _exec(self, command, cwd=None, timeout_seconds=60, _epoch=None):
        if not self._exec_slot.acquire(blocking=False): raise CoreError('HOST_EXEC_BUSY')
        proc = None
        try:
            return self._exec_owned(command, cwd, timeout_seconds, _epoch)
        finally:
            self._exec_slot.release()

    def _exec_owned(self, command, cwd, timeout_seconds, epoch):
        cwd = absolute(cwd or str(Path.home()))
        env = {key: os.environ[key] for key in ('HOME','USER','LOGNAME','LANG','DISPLAY','WAYLAND_DISPLAY','DBUS_SESSION_BUS_ADDRESS','XDG_RUNTIME_DIR','XDG_DATA_DIRS') if key in os.environ}
        env.update(PATH='/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:' + str(Path.home() / '.local/bin'), LC_ALL='C.UTF-8', PAGER='cat', SYSTEMD_PAGER='cat')
        started = time.monotonic(); output = bytearray(); timed_out = False; truncated = False
        with open('/proc/self/stat') as source: start_ticks = source.read().rsplit(')', 1)[1].split()[19]
        with self._process_lock:
            if epoch != self._epoch: raise CoreError('HOST_REQUEST_CANCELLED')
            proc = subprocess.Popen([sys.executable, '-c', _SUPERVISOR, str(os.getpid()), start_ticks], cwd=cwd, env=env,
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
            try: proc._astra_start_ticks = Path(f'/proc/{proc.pid}/stat').read_text().rsplit(')',1)[1].split()[19]
            except FileNotFoundError: proc._astra_start_ticks = None
            self._processes[proc.pid] = proc
        payload = json.dumps({'command': command}, ensure_ascii=False).encode(); sent = 0
        os.set_blocking(proc.stdin.fileno(), False)
        selector = selectors.DefaultSelector()
        selector.register(proc.stdout, selectors.EVENT_READ, 'output')
        selector.register(proc.stdin, selectors.EVENT_WRITE, 'input')
        try:
            while selector.get_map():
                remaining = started + timeout_seconds - time.monotonic()
                if remaining <= 0: timed_out = True; self._kill(proc); break
                for key, _ in selector.select(min(.1, remaining)):
                    if key.data == 'input':
                        try: sent += os.write(key.fd, payload[sent:sent + 8192])
                        except BlockingIOError: continue
                        except BrokenPipeError: sent = len(payload)
                        if sent == len(payload):
                            selector.unregister(key.fileobj); proc.stdin.close()
                        continue
                    chunk = os.read(key.fd, 8192)
                    if not chunk: selector.unregister(key.fileobj); continue
                    capacity = MAX_OUTPUT - len(output)
                    output.extend(chunk[:capacity])
                    truncated |= len(chunk) > capacity
            if proc.poll() is None:
                try: proc.wait(timeout=max(.01, started + timeout_seconds - time.monotonic()))
                except subprocess.TimeoutExpired: timed_out = True; self._kill(proc)
            proc.wait(timeout=3)
        finally:
            selector.close(); self._kill(proc)
            if not proc.stdin.closed: proc.stdin.close()
            proc.wait(timeout=3); proc.stdout.close()
            with self._process_lock: self._processes.pop(proc.pid, None)
        return {'operation': 'exec', 'cwd': cwd, 'exit_code': proc.returncode,
            'output': no_controls(output.decode('utf-8', 'replace')),
            'output_bytes': len(output), 'truncated': truncated, 'timed_out': timed_out,
            'cancelled': proc.returncode < 0 and not timed_out,
            'success': proc.returncode == 0 and not timed_out,
            'duration_seconds': round(time.monotonic() - started, 3)}
