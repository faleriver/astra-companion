#!/usr/bin/env python3
"""Manifest-scoped G12 rollback. Dry-run by default; no database restoration."""
from __future__ import annotations

import argparse
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parent.parent
REPOSITORIES = {'root': Path('.'), 'backend': Path('upstream/Open-LLM-VTuber'), 'desktop': Path('apps/desktop')}
DENIED = {'.git', '.runtime', '.venv', 'node_modules', 'out', 'dist'}


def git(repo, *args):
    return subprocess.run(['git', '-C', str(repo), *args], stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, check=False)


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(65536), b''): digest.update(chunk)
    return digest.hexdigest()


def relative_path(value):
    if not isinstance(value, str) or not value or '\x00' in value or '\\' in value:
        raise ValueError('Invalid manifest path')
    path = Path(value)
    if path.is_absolute() or any(p in ('', '.', '..') or p in DENIED for p in path.parts):
        raise ValueError('Unsafe manifest path')
    if any(value.endswith(suffix) for suffix in ('.token', '.sqlite3', '.sqlite3-wal', '.sqlite3-shm', '.db')):
        raise ValueError('User database/credentials are outside source rollback')
    return path


def current_hash(repo, path):
    full = repo / path
    if (any((repo / Path(*path.parts[:i])).is_symlink() for i in range(1, len(path.parts) + 1))
            or not full.resolve().is_relative_to(repo.resolve())):
        raise ValueError('Symlink or escaped manifest path')
    if not full.exists(): return None
    if not full.is_file(): raise ValueError('Manifest target is not a regular file')
    return sha256(full)


def dirty_paths(repo):
    result = git(repo, 'status', '--porcelain=v1', '-z', '--untracked-files=normal')
    if result.returncode: raise ValueError('Cannot inspect repository status')
    paths = []
    chunks = result.stdout.decode('utf-8', 'replace').split('\x00')
    i = 0
    while i < len(chunks):
        row = chunks[i]; i += 1
        if not row: continue
        paths.append(row[3:])
        if 'R' in row[:2] or 'C' in row[:2]:
            if i < len(chunks) and chunks[i]: paths.append(chunks[i])
            i += 1
    return paths


def build_plan(root=ROOT, *, manifest_path=None):
    root = Path(root).resolve()
    checkpoint = root / '.runtime/g12/checkpoint'
    checkpoint_json = checkpoint / 'checkpoint.json'
    plan = {'mode': 'dry-run-only', 'ready': False, 'root': str(root), 'checkpoint': str(checkpoint),
            'database_action': 'untouched; do not restore the checkpoint SQLite backup over live user data',
            'settings_and_grants_action': 'untouched; voice, memory and permissions remain in the existing Core database',
            'repositories': {}, 'file_actions': [], 'preserved_outside_manifest': {}, 'issues': [],
            'required_supervisor_sequence': ['Pause new chats; stop only checkout-owned desktop/backend using the current launcher',
                'Normally unload the selected new model without deleting its weights or touching external services',
                'Revalidate every current file hash, then restore only reviewed owned paths/snapshots',
                'Rebuild old desktop assets if desktop source changed; preserve user data and installed entry ownership',
                'Use retained old runtime if the runtime was upgraded; verify old model lock and normal readiness',
                'Start retained old AC1 and report rollback status honestly; never label it a completed 12B upgrade']}
    if not checkpoint_json.is_file():
        plan['issues'].append({'code': 'CHECKPOINT_MISSING'}); return plan
    try:
        saved = json.loads(checkpoint_json.read_text())
        for name, subpath in REPOSITORIES.items():
            repo = root / subpath
            baseline = saved[name]['head']
            if not re.fullmatch(r'[0-9a-f]{40,64}', baseline): raise ValueError('Invalid baseline commit')
            bundle = checkpoint / f'{name}.bundle'
            available = git(repo, 'cat-file', '-e', baseline + '^{commit}').returncode == 0
            valid_bundle = bundle.is_file() and git(repo, 'bundle', 'verify', str(bundle)).returncode == 0
            plan['repositories'][name] = {'path': str(repo), 'baseline': baseline,
                'baseline_available': available, 'bundle_verified': bool(valid_bundle),
                'bundle_sha256': sha256(bundle) if bundle.is_file() else None}
            if not available: plan['issues'].append({'code': 'BASELINE_COMMIT_UNAVAILABLE', 'repo': name})
            if not valid_bundle: plan['issues'].append({'code': 'BUNDLE_UNVERIFIED', 'repo': name})
            if saved[name].get('status'):
                plan['issues'].append({'code': 'BASELINE_HAD_LOCAL_EDITS_REQUIRES_SNAPSHOTS', 'repo': name})
        manifest_path = Path(manifest_path) if manifest_path else checkpoint / 'rollback-manifest.json'
        if not manifest_path.is_file():
            plan['issues'].append({'code': 'OWNED_CHANGE_MANIFEST_PENDING', 'path': str(manifest_path)})
            return plan
        manifest = json.loads(manifest_path.read_text())
        if manifest.get('version') != 1 or not isinstance(manifest.get('files'), list) or not manifest['files']:
            raise ValueError('Manifest version/files missing')
        if manifest.get('checkpoint_sha256') != sha256(checkpoint_json):
            raise ValueError('Manifest must bind exact checkpoint.json SHA256')
        seen = set()
        for item in manifest['files']:
            name, source = item['repo'], item['source']
            if name not in REPOSITORIES or source not in ('git', 'snapshot', 'absent'):
                raise ValueError('Unknown repository/source')
            path = relative_path(item['path'])
            if name == 'root' and (str(path).startswith('apps/desktop/') or str(path).startswith('upstream/Open-LLM-VTuber/')):
                raise ValueError('Nested repositories need their own ownership entry')
            key = (name, str(path))
            if key in seen: raise ValueError('Duplicate owned path')
            seen.add(key)
            if 'expected_current_sha256' not in item: raise ValueError('Expected current SHA256 must be explicit')
            expected = item['expected_current_sha256']
            if expected is not None and not re.fullmatch(r'[0-9a-f]{64}', expected):
                raise ValueError('Invalid expected current SHA256')
            repo = root / REPOSITORIES[name]
            actual = current_hash(repo, path)
            entry = {'repo': name, 'path': str(path), 'source': source,
                     'expected_current_sha256': expected, 'actual_current_sha256': actual}
            if actual != expected:
                entry['action'] = 'preserve_modified_or_unknown_file'
                plan['issues'].append({'code': 'CURRENT_FILE_CHANGED_PRESERVE', 'repo': name, 'path': str(path)})
            baseline = plan['repositories'][name]['baseline']
            blob = git(repo, 'cat-file', 'blob', f'{baseline}:{path.as_posix()}')
            if source == 'git':
                if blob.returncode: raise ValueError('Git source path is absent from baseline')
                entry.update(action=entry.get('action', 'restore_reviewed_git_path'),
                    baseline_sha256=hashlib.sha256(blob.stdout).hexdigest(),
                    command=['git', '--literal-pathspecs', '-C', str(repo), 'restore', '--source', baseline, '--worktree', '--', str(path)])
            elif source == 'snapshot':
                full_relative = (REPOSITORIES[name] / path).as_posix()
                backup = checkpoint / 'files' / full_relative
                if backup.is_symlink() or not backup.is_file() or not backup.resolve().is_relative_to((checkpoint / 'files').resolve()):
                    raise ValueError('Expected checkpoint snapshot unavailable')
                entry.update(action=entry.get('action', 'restore_reviewed_snapshot'), backup=str(backup), baseline_sha256=sha256(backup))
            else:
                if not blob.returncode: raise ValueError('Absent source conflicts with a tracked baseline file')
                entry.update(action=entry.get('action', 'archive_known_new_file'),
                    destination=str(root / '.runtime/g12/rollback-preserved-new' / name / path))
            plan['file_actions'].append(entry)
        for name, subpath in REPOSITORIES.items():
            owned = {str(path) for repo_name, path in seen if repo_name == name}
            plan['preserved_outside_manifest'][name] = [path for path in dirty_paths(root / subpath) if path not in owned]
        plan['runtime'] = manifest.get('runtime', {})
        runtime = plan['runtime']
        if (runtime.get('changed') is not False or runtime.get('binary') != saved.get('runtime_binary')
                or not re.fullmatch(r'[0-9a-f]{64}', runtime.get('sha256', ''))):
            plan['issues'].append({'code': 'RUNTIME_HASH_HANDOFF_INCOMPLETE'})
        else:
            binary = Path(runtime['binary'])
            if (binary.is_symlink() or not binary.is_file() or binary.stat().st_uid != os.getuid()
                    or sha256(binary) != runtime['sha256']):
                plan['issues'].append({'code': 'RUNTIME_BINARY_CHANGED_PRESERVE'})
        if manifest.get('handoff_complete') is not True:
            plan['issues'].append({'code': 'OWNERSHIP_HANDOFF_INCOMPLETE'})
        plan['ready'] = not plan['issues']
        return plan
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as exc:
        plan['issues'].append({'code': 'INVALID_CHECKPOINT_OR_MANIFEST', 'category': type(exc).__name__})
        return plan


class RollbackError(Exception):
    pass


class SystemIO:
    def command(self, argv, *, cwd=None, timeout=180):
        return subprocess.run(argv, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, timeout=timeout, check=False)

    def api(self, service, path, payload=None, token=None):
        port = {'ollama': 11434, 'backend': 12393}[service]
        headers = {'Content-Type': 'application/json'}
        if token: headers['Authorization'] = 'Bearer ' + token
        request = urllib.request.Request(f'http://127.0.0.1:{port}' + path,
            data=json.dumps(payload).encode() if payload is not None else None, headers=headers)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=30) as response:
            return json.loads(response.read(2 * 1024 * 1024))


def backend_token():
    path = Path(os.environ.get('XDG_RUNTIME_DIR', f'/run/user/{os.getuid()}')) / 'astra-companion/backend.token'
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'r') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > 256:
            raise RollbackError('UNSAFE_BACKEND_CREDENTIAL')
        value = stream.read(257).strip()
    if not re.fullmatch(r'[A-Za-z0-9_-]{24,256}', value): raise RollbackError('INVALID_BACKEND_CREDENTIAL')
    return value


def locked_old_model(checkpoint):
    lock = json.loads((checkpoint / 'files/docs/model-lock.json').read_text())
    name, digest = lock['model'], lock['digest']
    if not re.fullmatch(r'[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+', name) or not re.fullmatch(r'[0-9a-f]{64}', digest):
        raise RollbackError('INVALID_OLD_MODEL_LOCK')
    return name, digest


def offline_old_model_available(name, digest):
    if not re.fullmatch(r'[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+', name) or not re.fullmatch(r'[0-9a-f]{64}', digest):
        return False
    model, tag = name.split(':', 1)
    data = Path(os.environ.get('XDG_DATA_HOME', str(Path.home() / '.local/share'))) / 'astra-companion/ollama'
    def open_parent(path):
        # Check/open every component through a pinned dirfd; neither manifests
        # nor blobs (nor their parent directories) may redirect via a symlink.
        if not path.is_absolute() or '..' in path.parts: raise ValueError('Invalid model store path')
        fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
        try:
            for part in path.parts[1:-1]:
                child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
                os.close(fd); fd = child
            return fd
        except Exception:
            os.close(fd); raise
    def open_regular(path):
        fd = open_parent(path)
        try:
            child = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=fd)
            if not stat.S_ISREG(os.fstat(child).st_mode):
                os.close(child); raise ValueError('Model store item is not regular')
            return child
        finally: os.close(fd)
    def open_manifest(path, layout):
        try: return open_regular(path)
        except OSError as exc:
            if exc.errno != errno.ELOOP or not layout.startswith('manifests-v2/'):
                raise
        # Ollama v2 tags are pointers to a content-addressed manifest blob.
        # Read the link as metadata, never follow it; accept only the exact
        # relative pointer to this already-locked full digest, then open that
        # fixed blob path independently with O_NOFOLLOW on every component.
        fd = open_parent(path)
        try: target = os.readlink(path.name, dir_fd=fd)
        finally: os.close(fd)
        expected_blob = data / 'blobs' / ('sha256-' + digest)
        if target != os.path.relpath(expected_blob, path.parent):
            raise ValueError('Unrecognized v2 manifest pointer')
        return open_regular(expected_blob)
    for layout in ('manifests-v2/ollama.com/library', 'manifests/registry.ollama.ai/library'):
        try:
            with os.fdopen(open_manifest(data / layout / model / tag, layout), 'rb') as stream:
                if os.fstat(stream.fileno()).st_size > 1024 * 1024: continue
                raw = stream.read(1024 * 1024 + 1)
            if len(raw) > 1024 * 1024 or hashlib.sha256(raw).hexdigest() != digest: continue
            contents = json.loads(raw)
            config, layers = contents.get('config'), contents.get('layers')
            if contents.get('schemaVersion') != 2 or not isinstance(config, dict) or not isinstance(layers, list) or not layers:
                continue
            for descriptor in (config, *layers):
                if not isinstance(descriptor, dict): raise ValueError('Invalid blob descriptor')
                value, size = descriptor.get('digest'), descriptor.get('size')
                if (not isinstance(value, str) or not re.fullmatch(r'sha256:[0-9a-f]{64}', value)
                        or type(size) is not int or not 0 <= size < 2**63):
                    raise ValueError('Invalid blob digest/size')
                with os.fdopen(open_regular(data / 'blobs' / value.replace(':', '-')), 'rb') as blob:
                    if os.fstat(blob.fileno()).st_size != size: raise ValueError('Incomplete blob')
            return True
        except (OSError, ValueError, TypeError, KeyError):
            continue
    return False


def run_checked(io, argv, *, cwd=None, timeout=180):
    result = io.command(argv, cwd=cwd, timeout=timeout)
    if result.returncode: raise RollbackError('COMMAND_FAILED:' + Path(argv[0]).name)
    return result


def launcher_status(io, root):
    result = run_checked(io, [sys.executable, str(root / 'scripts/ac1.py'), 'status'], timeout=30)
    raw = result.stdout.decode() if isinstance(result.stdout, bytes) else result.stdout
    value = json.loads(raw)
    if not isinstance(value, dict): raise RollbackError('INVALID_LAUNCHER_STATUS')
    return value


def apply_rollback(root=ROOT, *, manifest_path=None, io=None, token_reader=backend_token):
    """Actual side effects live here; injectable transport/commands support fixtures."""
    root, io = Path(root).resolve(), io or SystemIO()
    plan = build_plan(root, manifest_path=manifest_path)
    if not plan['ready']: raise RollbackError('PREFLIGHT_REFUSED:' + ','.join(row['code'] for row in plan['issues']))
    checkpoint = Path(plan['checkpoint'])
    old_name, old_digest = locked_old_model(checkpoint)
    status = launcher_status(io, root)
    for name in ('desktop', 'backend', 'core', 'ollama'):
        item = status.get(name, {})
        if item.get('ready') and not item.get('owned_process'):
            raise RollbackError('EXTERNAL_SERVICE_PRESERVED:' + name)
    ollama_owned = bool(status.get('ollama', {}).get('owned_process'))
    ollama_ready = bool(status.get('ollama', {}).get('ready'))
    residents = []
    if ollama_ready:
        tags = io.api('ollama', '/api/tags').get('models', [])
        if not any(item.get('name') == old_name and item.get('digest') == old_digest for item in tags):
            raise RollbackError('OLD_LOCKED_MODEL_UNAVAILABLE')
        residents = io.api('ollama', '/api/ps').get('models', [])
        if any(item.get('name') not in ('gemma4:12b-it-qat', old_name) for item in residents):
            raise RollbackError('UNEXPECTED_RESIDENT_MODEL_PRESERVED')
    elif not offline_old_model_available(old_name, old_digest):
        raise RollbackError('OLD_LOCKED_MODEL_OFFLINE_UNVERIFIED')
    # Network/status preflight may take time: recheck every file, bundle and runner
    # immediately before the first stop. No mutation has happened so far.
    plan = build_plan(root, manifest_path=manifest_path)
    if not plan['ready']: raise RollbackError('PREFLIGHT_CHANGED_BEFORE_STOP')
    launcher = root / 'scripts/ac1.py'
    steps = []
    for name in ('desktop', 'backend', 'core'):
        if status.get(name, {}).get('owned_process'):
            run_checked(io, [sys.executable, str(launcher), 'stop', name], timeout=30)
            steps.append('stopped_owned_' + name)
    if ollama_owned:
        if not launcher_status(io, root).get('ollama', {}).get('owned_process'):
            raise RollbackError('OLLAMA_OWNERSHIP_CHANGED_BEFORE_UNLOAD')
        if any(item.get('name') == 'gemma4:12b-it-qat' for item in residents):
            io.api('ollama', '/api/chat', {'model': 'gemma4:12b-it-qat', 'messages': [], 'stream': False, 'keep_alive': 0})
            steps.append('unloaded_owned_gemma')
        run_checked(io, [sys.executable, str(launcher), 'stop', 'ollama'], timeout=30)
        steps.append('stopped_owned_ollama')
    run_id = uuid.uuid4().hex
    saved_upgrade = root / '.runtime/g12/rollback-saved-upgrade' / run_id
    saved_upgrade.mkdir(parents=True, mode=0o700)
    archived = root / '.runtime/g12/rollback-preserved-new' / run_id
    # Preserve exact owned upgraded files before source restoration. No unknown
    # path, model weight, SQLite file, credential or user preference is copied.
    for item in plan['file_actions']:
        repo = root / REPOSITORIES[item['repo']]
        path = relative_path(item['path'])
        if current_hash(repo, path) != item['expected_current_sha256']:
            raise RollbackError('OWNED_FILE_CHANGED_AFTER_STOP:' + item['repo'] + '/' + str(path))
        source = repo / path
        if source.exists():
            copy = saved_upgrade / item['repo'] / path
            copy.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            shutil.copy2(source, copy)
    for item in plan['file_actions']:
        repo = root / REPOSITORIES[item['repo']]
        path = relative_path(item['path'])
        destination = repo / path
        if current_hash(repo, path) != item['expected_current_sha256']:
            raise RollbackError('OWNED_FILE_CHANGED_DURING_RESTORE:' + item['repo'] + '/' + str(path))
        if item['source'] == 'git':
            run_checked(io, item['command'], timeout=30)
        elif item['source'] == 'snapshot':
            if sha256(Path(item['backup'])) != item['baseline_sha256']:
                raise RollbackError('CHECKPOINT_SNAPSHOT_CHANGED')
            destination.parent.mkdir(parents=True, exist_ok=True)
            temp = destination.with_name(destination.name + '.' + run_id + '.restore')
            if temp.exists() or temp.is_symlink(): raise RollbackError('RESTORE_TEMP_EXISTS')
            shutil.copy2(item['backup'], temp)
            temp.replace(destination)
        elif destination.exists():
            archive = archived / item['repo'] / path
            archive.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            destination.rename(archive)
        steps.append('restored:' + item['repo'] + '/' + str(path))
    # The Python module is already loaded: this keeps working if this script or
    # model_runtime.py was archived as a known newly-created G12 file.
    npm = shutil.which('npm')
    if not npm: raise RollbackError('NPM_UNAVAILABLE_FOR_OLD_ASSET_REBUILD')
    run_checked(io, [npm, 'run', 'build'], cwd=root / REPOSITORIES['desktop'], timeout=300)
    steps.append('rebuilt_old_desktop_assets')
    run_checked(io, [sys.executable, str(launcher), 'start'], timeout=300)
    steps.append('started_restored_old_ac1')
    final = launcher_status(io, root)
    if not all(final.get(name, {}).get('ready') and final.get(name, {}).get('owned_process')
               for name in ('desktop', 'backend', 'core', 'ollama')):
        raise RollbackError('RESTORED_SERVICES_NOT_READY_OR_NOT_OWNED')
    tags = io.api('ollama', '/api/tags').get('models', [])
    if not any(item.get('name') == old_name and item.get('digest') == old_digest for item in tags):
        raise RollbackError('RESTORED_OLD_MODEL_LOCK_MISMATCH')
    final_residents = io.api('ollama', '/api/ps').get('models', [])
    if any(item.get('name') != old_name or item.get('digest') != old_digest for item in final_residents):
        raise RollbackError('RESTORED_RESIDENCY_NOT_OLD_OR_EMPTY')
    backend = io.api('backend', '/ac1/status', token=token_reader())
    if backend.get('model') != old_name or backend.get('cloud_enabled') is not False:
        raise RollbackError('RESTORED_BACKEND_IDENTITY_MISMATCH')
    return {'ok': True, 'mode': 'rollback_applied', 'steps': steps, 'model': old_name,
        'digest': old_digest, 'resident_model_count': len(final_residents), 'saved_upgrade': str(saved_upgrade),
        'archived_known_new': str(archived), 'database_action': 'untouched',
        'unknown_paths_preserved': plan['preserved_outside_manifest'],
        'result_note': 'Old validated AC1 restored; this is not a completed Gemma 12B upgrade.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dry-run', action='store_true', help='Default; no repository or runtime change')
    parser.add_argument('--manifest', type=Path)
    parser.add_argument('--output', type=Path, help='Create a new plan JSON; never overwrite evidence')
    parser.add_argument('--apply', action='store_true', help='Apply only a complete matching ownership manifest; services will restart')
    args = parser.parse_args()
    if args.apply and args.dry_run: parser.error('Choose --dry-run or --apply')
    if args.output and (args.output.exists() or args.output.is_symlink()):
        parser.error('Output evidence already exists; refusing before any action')
    try:
        plan = apply_rollback(manifest_path=args.manifest) if args.apply else build_plan(manifest_path=args.manifest)
    except (RollbackError, OSError, ValueError, subprocess.TimeoutExpired) as exc:
        plan = {'ok': False, 'mode': 'rollback_failed', 'error_code': str(exc) if isinstance(exc, RollbackError) else type(exc).__name__,
                'database_action': 'untouched', 'note': 'Do not claim rollback success; inspect the checkpoint and saved owned files.'}
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open('x', encoding='utf-8') as stream: json.dump(plan, stream, ensure_ascii=False, indent=2); stream.write('\n')
    print(json.dumps(plan, ensure_ascii=False, indent=2))
    return 0 if plan.get('ready') or plan.get('ok') else 2


if __name__ == '__main__': raise SystemExit(main())
