"""Explicit full-host tools; OS privilege stays in a separate optional broker.

The module never grants itself privileges. Mutating calls are routed by Core's
durable approval state machine; the public methods here perform bounded I/O.
"""
from __future__ import annotations

import fnmatch
import hashlib
import importlib
import importlib.util
import os
from pathlib import Path
import re
import secrets
import selectors
import shlex
import signal
import stat
import subprocess
import sys
import threading
import time
import json
from .security import CoreError

MAX_OUTPUT = 32768
MAX_WRITE = 131072
SKIP_SEARCH_DIRS = frozenset({
    '.git', 'node_modules', '.venv', 'venv', '__pycache__',
    'dist', 'build', 'out', '.next', 'target', '.mypy_cache', '.pytest_cache',
})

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
            auto_start_admin = cfg.get('auto_start_admin') is True
            if configured not in ('per_action', 'session_auto', 'auto'): raise ValueError
        except Exception:
            enabled, configured, auto_start_admin = False, 'per_action', False
        try: broker = self.broker().status()
        except Exception: broker = {'active': False, 'installed': False}
        with self._process_lock:
            jobs = len(self._processes)
            active = enabled and broker.get('active') is True and not self._admin_blocked
        root_jobs = broker.get('running_count', 0 if not active else None)
        installed = broker.get('installed', broker.get('root_helper_installed', broker.get('broker_installed', False))) is True
        effective_mode = 'auto' if configured == 'auto' else (configured if active else 'per_action')
        return {'enabled': enabled, 'admin_active': active,
            'admin_session_id': broker.get('session_id') if active else None,
            'approval_mode': effective_mode,
            'configured_approval_mode': configured,
            'auto_start_admin': auto_start_admin,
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
            try:
                if op == 'edit':
                    result = self._root_edit(values, epoch, status.get('admin_session_id'))
                elif op == 'search':
                    result = self._root_search(values, epoch, status.get('admin_session_id'))
                elif op == 'write':
                    result = self._root_write(values, epoch, status.get('admin_session_id'))
                else:
                    raw = self.broker().call(op, values, expected_epoch=epoch, expected_session_id=status.get('admin_session_id'))
                    result = self._root_result(op, values, raw)
            except CoreError: raise
            except Exception: raise CoreError('ADMIN_OPERATION_FAILED') from None
        else:
            try:
                if op == 'exec':
                    result = self._exec(**values, _epoch=epoch)
                elif op in ('write', 'edit'):
                    with self._process_lock:
                        if epoch != self._epoch: raise CoreError('HOST_REQUEST_CANCELLED')
                        result = self._write(**values) if op == 'write' else self._edit(**values)
                else: result = getattr(self, '_' + op)(**values)
            except CoreError: raise
            except PermissionError: raise CoreError('OS_PERMISSION_DENIED') from None
            except FileExistsError: raise CoreError('FILE_EXISTS') from None
            except FileNotFoundError: raise CoreError('NOT_FOUND') from None
            except (OSError, ValueError, UnicodeError): raise CoreError('HOST_IO_FAILED') from None
        return {**result, 'as_root': as_root, 'authority': 'root_broker' if as_root else 'current_user'}

    def _root_read_full(self, path, epoch, session_id):
        absolute(path)
        chunks = []
        offset = 0
        sha256_whole = None
        while offset < 1024 * 1024:
            raw = self.broker().call('read', {'path': path, 'offset': offset, 'max_bytes': 16384},
                                     expected_epoch=epoch, expected_session_id=session_id)
            part = self._root_result('read', {'path': path}, raw)
            text = part['text']
            chunks.append(text)
            if offset == 0 and not part.get('truncated'):
                sha256_whole = part.get('sha256')
                break
            read_bytes = part.get('bytes_read') or len(text.encode('utf-8'))
            if read_bytes <= 0 or not part.get('truncated'):
                break
            offset += read_bytes
        full_text = ''.join(chunks)
        digest = sha256_whole or hashlib.sha256(full_text.encode('utf-8')).hexdigest()
        return full_text, digest

    def _root_write(self, values, epoch, session_id):
        path = absolute(values['path'])
        content = values['content']
        data = content.encode('utf-8')
        if len(data) > MAX_WRITE:
            raise CoreError('LIMIT_EXCEEDED')
        mkdirs = values.get('mkdirs', True)
        overwrite = values.get('overwrite', False)
        create = values.get('create', False)
        expected_sha256 = values.get('expected_sha256')
        if mkdirs and (create or overwrite):
            parent = str(Path(path).parent)
            if parent and parent != '/' and not Path(parent).exists():
                self.broker().call('exec', {'command': 'mkdir -p -- ' + shlex.quote(parent), 'cwd': '/', 'timeout_seconds': 15},
                                   expected_epoch=epoch, expected_session_id=session_id)
        if overwrite and not expected_sha256:
            try:
                _, existing_sha = self._root_read_full(path, epoch, session_id)
                create = False
                expected_sha256 = existing_sha
            except CoreError:
                create = True
                expected_sha256 = None
        broker_params = {'path': path, 'content': content, 'create': create}
        if expected_sha256 is not None:
            broker_params['expected_sha256'] = expected_sha256
        if len(data) <= 32768:
            raw = self.broker().call('write', broker_params, expected_epoch=epoch, expected_session_id=session_id)
            return self._root_result('write', broker_params, raw)
        # Files between 32KB and 128KB stage via a private 0600 temp file so the
        # root broker's 128KB wire-frame limit is never exceeded by base64 expansion.
        import tempfile
        fd, stage_path = tempfile.mkstemp(prefix='.astra-root-stage-')
        try:
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, 'wb') as fh:
                fh.write(data)
                fh.flush()
            script = (
                'python3 -c ' + shlex.quote(
                    'import hashlib,os,pathlib,secrets,sys;'
                    'src=pathlib.Path(sys.argv[1]);dst=pathlib.Path(sys.argv[2]);'
                    'raw=src.read_bytes();'
                    'tmp=dst.parent/(".astra-host-"+secrets.token_hex(8));'
                    'tmp.write_bytes(raw);'
                    'st=dst.lstat() if dst.exists() else None;'
                    '(os.chown(tmp,st.st_uid,st.st_gid),os.chmod(tmp,st.st_mode&0o7777)) if st else os.chmod(tmp,0o644);'
                    'os.replace(tmp,dst);'
                    'print(hashlib.sha256(raw).hexdigest())'
                ) + ' ' + shlex.quote(stage_path) + ' ' + shlex.quote(path)
            )
            raw = self.broker().call('exec', {'command': script, 'cwd': '/', 'timeout_seconds': 30},
                                     expected_epoch=epoch, expected_session_id=session_id)
            exec_res = self._root_result('exec', {'command': script}, raw)
        finally:
            try:
                os.unlink(stage_path)
            except OSError:
                pass
        digest = hashlib.sha256(data).hexdigest()
        if not exec_res['success'] or digest not in exec_res['output']:
            raise CoreError('ADMIN_OPERATION_FAILED')
        return {'operation': 'write', 'path': path, 'bytes_written': len(data), 'created': create,
                'previous_sha256': expected_sha256, 'sha256': digest, 'success': True, 'uid': 0}

    def _root_edit(self, values, epoch, session_id):
        path = absolute(values['path'])
        old_text = values['old_text']
        new_text = values['new_text']
        replace_all = bool(values.get('replace_all', False))
        current, previous_sha = self._root_read_full(path, epoch, session_id)
        count = current.count(old_text)
        if count == 0:
            raise CoreError('EDIT_TARGET_NOT_FOUND')
        if count > 1 and not replace_all:
            raise CoreError('EDIT_TARGET_AMBIGUOUS')
        updated = current.replace(old_text, new_text) if replace_all else current.replace(old_text, new_text, 1)
        written = self._root_write({'path': path, 'content': updated, 'create': False, 'expected_sha256': previous_sha, 'mkdirs': False, 'overwrite': False}, epoch, session_id)
        return {'operation': 'edit', 'path': path, 'replacements': count if replace_all else 1,
                'bytes_written': written['bytes_written'], 'previous_sha256': previous_sha,
                'sha256': written['sha256'], 'success': written['success'], 'uid': 0}

    def _root_search(self, values, epoch, session_id):
        path = absolute(values['path'])
        pattern = values.get('pattern', '')
        glob = values.get('glob', '*')
        max_results = int(values.get('max_results', 60))
        code = (
            'import fnmatch,json,os,sys;'
            'root,pat,gl,lim=sys.argv[1],sys.argv[2],sys.argv[3],int(sys.argv[4]);'
            'skip={".git","node_modules",".venv","venv","__pycache__","dist","build","out",".next","target"};'
            'res=[];pl=pat.casefold();'
            'for dp,dn,fn in os.walk(root):'
            ' dn[:]=[d for d in sorted(dn) if d not in skip];'
            ' for name in sorted(fn):'
            '  if not fnmatch.fnmatch(name,gl): continue;'
            '  fp=os.path.join(dp,name);rel=os.path.relpath(fp,root);'
            '  if not pat:'
            '   res.append({"path":rel});'
            '   if len(res)>=lim: break;'
            '  else:'
            '   try:'
            '    if os.path.getsize(fp)>524288: continue;'
            '    txt=open(fp,"r",encoding="utf-8").read()'
            '   except Exception: continue;'
            '   for i,line in enumerate(txt.splitlines(),1):'
            '    if pl in line.casefold():'
            '     res.append({"path":rel,"line":i,"text":line[:300]});'
            '     if len(res)>=lim: break;'
            '  if len(res)>=lim: break;'
            ' if len(res)>=lim: break;'
            'print(json.dumps({"matches":res,"truncated":len(res)>=lim},ensure_ascii=False))'
        )
        cmd = 'python3 -c ' + shlex.quote(code) + ' ' + ' '.join(shlex.quote(x) for x in (path, pattern, glob, str(max_results)))
        raw = self.broker().call('exec', {'command': cmd, 'cwd': '/', 'timeout_seconds': 20},
                                 expected_epoch=epoch, expected_session_id=session_id)
        exec_res = self._root_result('exec', {'command': cmd}, raw)
        if not exec_res['success']:
            raise CoreError('HOST_IO_FAILED')
        parsed = json.loads(exec_res['output'])
        return {'operation': 'search', 'path': path, 'pattern': pattern, 'glob': glob,
                'matches': parsed.get('matches', []), 'truncated': bool(parsed.get('truncated')), 'success': True, 'uid': 0}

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

    def _write(self, path, content, create=False, expected_sha256=None, mkdirs=True, overwrite=False):
        absolute(path); data = content.encode('utf-8')
        if len(data) > MAX_WRITE: raise CoreError('LIMIT_EXCEEDED')
        if not overwrite:
            if create and expected_sha256 is not None: raise CoreError('INVALID_PARAMS')
            if not create and not expected_sha256: raise CoreError('EXPECTED_HASH_REQUIRED')
        target = Path(path)
        if mkdirs and (create or overwrite) and not target.parent.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
        parent = os.open(target.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
        existing, temporary, output = None, None, None
        previous = None if create else expected_sha256
        existed = False
        try:
            if overwrite:
                try:
                    existing = os.open(target.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent)
                    info = os.fstat(existing)
                    if not stat.S_ISREG(info.st_mode): raise CoreError('SPECIAL_FILE_DENIED')
                    existed = True
                    digest = hashlib.sha256()
                    if info.st_size <= 1024 * 1024:
                        while chunk := os.read(existing, 65536): digest.update(chunk)
                        previous = digest.hexdigest()
                except FileNotFoundError:
                    existed = False
            elif not create:
                existing = os.open(target.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent)
                info = os.fstat(existing)
                if not stat.S_ISREG(info.st_mode): raise CoreError('SPECIAL_FILE_DENIED')
                existed = True
                digest = hashlib.sha256()
                if info.st_size > 1024 * 1024: raise CoreError('LIMIT_EXCEEDED')
                while chunk := os.read(existing, 65536): digest.update(chunk)
                if digest.hexdigest() != expected_sha256: raise CoreError('FILE_CHANGED')
            temporary = '.astra-host-' + secrets.token_hex(16)
            output = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o644 if (create or overwrite) else 0o600, dir_fd=parent)
            if existed:
                current = os.fstat(output)
                if (current.st_uid, current.st_gid) != (info.st_uid, info.st_gid):
                    os.fchown(output, info.st_uid, info.st_gid)
                os.fchmod(output, stat.S_IMODE(info.st_mode))
            at = 0
            while at < len(data): at += os.write(output, data[at:])
            os.fsync(output); os.close(output); output = None
            if overwrite:
                os.replace(temporary, target.name, src_dir_fd=parent, dst_dir_fd=parent); temporary = None
            elif create:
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
        return {'operation': 'write', 'path': path, 'bytes_written': len(data), 'created': not existed,
            'previous_sha256': previous, 'sha256': hashlib.sha256(data).hexdigest(), 'success': True}

    def _edit(self, path, old_text, new_text, replace_all=False):
        absolute(path)
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode): raise CoreError('SPECIAL_FILE_DENIED')
            if info.st_size > 1024 * 1024: raise CoreError('LIMIT_EXCEEDED')
            raw = bytearray()
            while chunk := os.read(fd, 65536):
                raw.extend(chunk)
            if b'\0' in raw: raise CoreError('BINARY_FILE')
            current = raw.decode('utf-8')
            previous_sha = hashlib.sha256(raw).hexdigest()
        finally:
            os.close(fd)
        count = current.count(old_text)
        if count == 0:
            raise CoreError('EDIT_TARGET_NOT_FOUND')
        if count > 1 and not replace_all:
            raise CoreError('EDIT_TARGET_AMBIGUOUS')
        updated = current.replace(old_text, new_text) if replace_all else current.replace(old_text, new_text, 1)
        written = self._write(path, updated, create=False, expected_sha256=previous_sha, mkdirs=False, overwrite=False)
        return {'operation': 'edit', 'path': path, 'replacements': count if replace_all else 1,
                'bytes_written': written['bytes_written'], 'previous_sha256': previous_sha,
                'sha256': written['sha256'], 'success': True}

    def _search(self, path, pattern='', glob='*', max_results=60):
        absolute(path)
        root = Path(path)
        if not root.is_dir():
            raise CoreError('NOT_FOUND')
        matches = []
        truncated = False
        visited = 0
        deadline = time.monotonic() + 4.0
        needle = pattern.casefold()
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in sorted(dirnames) if d not in SKIP_SEARCH_DIRS]
            for name in sorted(filenames):
                visited += 1
                if visited > 8000 or time.monotonic() > deadline:
                    truncated = True
                    break
                if not fnmatch.fnmatch(name, glob):
                    continue
                full = Path(dirpath) / name
                if full.is_symlink():
                    continue
                rel = str(full.relative_to(root))
                if not pattern:
                    matches.append({'path': rel})
                    if len(matches) >= max_results:
                        truncated = True
                        break
                    continue
                try:
                    if full.stat().st_size > 524288:
                        continue
                    data = full.read_bytes()
                    if b'\0' in data:
                        continue
                    text = data.decode('utf-8', 'replace')
                except OSError:
                    continue
                for lineno, line in enumerate(text.splitlines(), 1):
                    if needle in line.casefold():
                        matches.append({'path': rel, 'line': lineno, 'text': line[:300]})
                        if len(matches) >= max_results:
                            truncated = True
                            break
                if truncated:
                    break
            if truncated:
                break
        return {'operation': 'search', 'path': path, 'pattern': pattern, 'glob': glob,
                'matches': matches, 'truncated': truncated, 'success': True}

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
        home = Path.home()
        extra_bins = [str(home / '.local/bin'), str(home / '.cargo/bin'), '/usr/local/go/bin']
        env.update(PATH='/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:' + ':'.join(extra_bins), LC_ALL='C.UTF-8', PAGER='cat', SYSTEMD_PAGER='cat')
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
