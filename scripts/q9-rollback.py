#!/usr/bin/env python3
"""Incremental Q9→G12 model recovery. No source, database or voice restoration."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parent.parent
GEMMA = 'gemma4:12b-it-qat'
QWEN = 'qwen3.5:9b-q4_K_M'
PROFILE = 'config/local-model.json'
LOCK = 'docs/model-lock.json'
CONF = 'upstream/Open-LLM-VTuber/conf.yaml'
MAX_METADATA = 1024 * 1024

YAML_CODEC = r'''
import copy,hashlib,io,json,sys
from ruamel.yaml import YAML
yaml=YAML(typ='rt');yaml.preserve_quotes=True
request=json.load(sys.stdin)
current=yaml.load(request['current']);baseline=yaml.load(request['baseline'])
base=('character_config','agent_config')
paths=[base+('agent_settings','basic_memory_agent','llm_provider')]
paths += [base+('llm_configs','ollama_llm',key) for key in ('base_url','model','temperature','keep_alive','unload_at_exit')]
def lookup(document,path):
    node=document
    for key in path:
        if not isinstance(node,dict) or key not in node:return {'present':False}
        node=node[key]
    return {'present':True,'value':node}
def projection(document):return {'.'.join(path):lookup(document,path) for path in paths}
def digest(value):return hashlib.sha256(json.dumps(value,sort_keys=True,ensure_ascii=False,separators=(',',':'),default=str).encode()).hexdigest()
def untouched(document):
    result=copy.deepcopy(document)
    for path in paths:
        node=result
        for key in path[:-1]:
            if not isinstance(node,dict) or key not in node:break
            node=node[key]
        else:
            if isinstance(node,dict):node.pop(path[-1],None)
    return digest(result)
merged=copy.deepcopy(current)
for path in paths:
    old=lookup(baseline,path);node=merged
    for key in path[:-1]:
        if not isinstance(node,dict) or key not in node:raise ValueError('CONFIG_STRUCTURE_CHANGED')
        node=node[key]
    if old['present']:node[path[-1]]=copy.deepcopy(old['value'])
    else:node.pop(path[-1],None)
buffer=io.StringIO();yaml.dump(merged,buffer)
merged_text=request['current'] if digest(projection(current))==digest(projection(baseline)) else buffer.getvalue()
roundtrip=yaml.load(merged_text)
before,after=untouched(current),untouched(roundtrip)
if before!=after:raise ValueError('UNRELATED_CONFIG_CHANGED')
print(json.dumps({'current_owned':projection(current),'baseline_owned':projection(baseline),
    'current_owned_sha256':digest(projection(current)),
    'baseline_owned_sha256':digest(projection(baseline)),
    'untouched_sha256':before,'merged_untouched_sha256':after,
    'merged_owned_sha256':digest(projection(roundtrip)),'merged_text':merged_text},ensure_ascii=False))
'''


class RecoveryError(Exception): pass


def digest(data): return hashlib.sha256(data).hexdigest()


def open_regular(path):
    path = Path(path)
    if not path.is_absolute() or '..' in path.parts: raise RecoveryError('UNSAFE_PATH')
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        for part in path.parts[1:-1]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
            os.close(fd); fd = child
        child = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=fd)
        info = os.fstat(child)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
            os.close(child); raise RecoveryError('UNSAFE_FILE')
        return child
    finally: os.close(fd)


def read_small(path):
    with os.fdopen(open_regular(path), 'rb') as stream:
        if os.fstat(stream.fileno()).st_size > MAX_METADATA: raise RecoveryError('METADATA_TOO_LARGE')
        value = stream.read(MAX_METADATA + 1)
    if len(value) > MAX_METADATA: raise RecoveryError('METADATA_TOO_LARGE')
    return value


def file_digest(path):
    value = hashlib.sha256()
    with os.fdopen(open_regular(path), 'rb') as stream:
        for chunk in iter(lambda: stream.read(65536), b''): value.update(chunk)
    return value.hexdigest()


def atomic_write(path, value, mode):
    path = Path(path)
    temp = path.with_name(path.name + '.' + uuid.uuid4().hex + '.restore')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(value); stream.flush(); os.fsync(stream.fileno())
        temp.chmod(mode); temp.replace(path)
    finally: temp.unlink(missing_ok=True)


class YamlCodec:
    def __init__(self, root=ROOT, python=None):
        self.python = Path(python) if python else Path(root) / 'upstream/Open-LLM-VTuber/.venv/bin/python'
    def merge(self, current, baseline):
        result = subprocess.run([str(self.python), '-c', YAML_CODEC],
            input=json.dumps({'current': current.decode(), 'baseline': baseline.decode()}).encode(),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10, check=False)
        if result.returncode or len(result.stdout) > 3 * MAX_METADATA: raise RecoveryError('YAML_CODEC_FAILED')
        return json.loads(result.stdout)


def model_pair(profile_raw, lock_raw, *, baseline=False):
    profile, lock = json.loads(profile_raw), json.loads(lock_raw)
    if (profile.get('model') not in ((GEMMA,) if baseline else (QWEN, GEMMA))
            or not re.fullmatch(r'[0-9a-f]{64}', profile.get('digest') or '')
            or lock.get('model') != profile['model'] or lock.get('digest') != profile['digest']):
        raise RecoveryError('MODEL_LOCK_MISMATCH')
    if (profile.get('base_url') != 'http://127.0.0.1:11434/v1'
            or profile.get('chat_url') != 'http://127.0.0.1:11434/api/chat'
            or profile.get('no_cloud') is not True or profile.get('think') is not False
            or profile.get('num_ctx') != 4096 or profile.get('max_loaded_models') != 1
            or profile.get('num_parallel') != 1):
        raise RecoveryError('LOCAL_SINGLE_MODEL_BOUNDARY_REQUIRED')
    return profile, lock


def checked_conf_projection(value, expected_model):
    owned = value
    prefix = 'character_config.agent_config.'
    for key, expected in [('agent_settings.basic_memory_agent.llm_provider', 'ollama_llm'),
                          ('llm_configs.ollama_llm.base_url', 'http://127.0.0.1:11434/v1'),
                          ('llm_configs.ollama_llm.model', expected_model)]:
        field = owned.get(prefix + key, {})
        if field.get('present') is not True or field.get('value') != expected:
            raise RecoveryError('CONF_MODEL_FIELDS_MISMATCH')


def build_manifest(root=ROOT, codec=None):
    root, codec = Path(root).resolve(), codec or YamlCodec(root)
    cp = root / '.runtime/q9/checkpoint'
    saved_raw = read_small(cp / 'checkpoint.json'); saved = json.loads(saved_raw)
    baseline = {path: read_small(cp / 'files' / path) for path in (PROFILE, LOCK, CONF)}
    current = {path: read_small(root / path) for path in (PROFILE, LOCK, CONF)}
    old, _ = model_pair(baseline[PROFILE], baseline[LOCK], baseline=True)
    selected, _ = model_pair(current[PROFILE], current[LOCK])
    if selected['model'] != QWEN: raise RecoveryError('CANDIDATE_PROFILE_NOT_ACTIVE_FOR_SEAL')
    merged = codec.merge(current[CONF], baseline[CONF])
    checked_conf_projection(merged['current_owned'], selected['model'])
    checked_conf_projection(merged['baseline_owned'], GEMMA)
    runtime = saved['runtime_binary']
    expected_runtime = saved['runtime_binary_sha256']
    if file_digest(runtime) != expected_runtime: raise RecoveryError('RUNTIME_CHANGED_NEEDS_SEPARATE_REVIEW')
    return {'version': 1, 'checkpoint_sha256': digest(saved_raw), 'handoff_complete': True,
        'baseline': {'model': GEMMA, 'digest': old['digest'], 'technical_acceptance': 'G12_G3_FAILED_NOT_RETESTED'},
        'candidate': {'model': QWEN, 'digest': selected['digest']},
        'snapshots': {path: digest(data) for path, data in baseline.items()},
        'expected_current': {PROFILE: digest(current[PROFILE]), LOCK: digest(current[LOCK]),
                             'conf_ollama_fields_sha256': merged['current_owned_sha256']},
        'runtime': {'changed': False, 'binary': runtime, 'sha256': expected_runtime},
        'scope': 'model config/lock and six Ollama/provider scalar fields only; no source/database/voice restore'}


def build_plan(root=ROOT, manifest_path=None, codec=None):
    root, codec = Path(root).resolve(), codec or YamlCodec(root)
    cp = root / '.runtime/q9/checkpoint'
    manifest_path = Path(manifest_path) if manifest_path else cp / 'rollback-manifest.json'
    if not manifest_path.is_file(): raise RecoveryError('OWNED_Q9_MANIFEST_PENDING')
    manifest = json.loads(read_small(manifest_path))
    actual = build_manifest(root, codec)
    if (manifest.get('version') != 1 or manifest.get('handoff_complete') is not True
            or manifest.get('checkpoint_sha256') != actual['checkpoint_sha256']
            or manifest.get('baseline') != actual['baseline'] or manifest.get('snapshots') != actual['snapshots']
            or manifest.get('candidate') != actual['candidate']
            or manifest.get('runtime') != actual['runtime']):
        raise RecoveryError('CHECKPOINT_OR_RUNTIME_BINDING_CHANGED')
    if manifest.get('expected_current') != actual['expected_current']:
        raise RecoveryError('CURRENT_MODEL_FIELDS_CHANGED_PRESERVE')
    merged = codec.merge(read_small(root / CONF), read_small(cp / 'files' / CONF))
    return {'mode': 'incremental_dry_run', 'ready': True, 'baseline': actual['baseline'],
        'manifest_path': str(manifest_path), 'checkpoint_sha256': actual['checkpoint_sha256'],
        'source_action': 'preserve all G12/Q9 engineering; never git restore/reset/clean or G12 full rollback',
        'database_action': 'untouched', 'voice_and_authorization_action': 'untouched',
        'actions': [{'path': PROFILE, 'action': 'restore_exact_G12_model_profile'},
                    {'path': LOCK, 'action': 'restore_exact_G12_model_lock'},
                    {'path': CONF, 'action': 'merge_only_six_Ollama_provider_fields'}],
        'current_full_hashes': {path: digest(read_small(root / path)) for path in (PROFILE, LOCK, CONF)},
        'conf_unrelated_sha256': merged['untouched_sha256'],
        'conf_merged_owned_sha256': merged['merged_owned_sha256']}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs): return None


class SystemIO:
    def listener_present(self, service):
        try:
            with socket.create_connection(('127.0.0.1', {'ollama': 11434, 'backend': 12393}[service]), timeout=.3): return True
        except OSError: return False
    def command(self, argv, timeout=180):
        return subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              timeout=timeout, check=False)
    def api(self, service, path, payload=None, token=None):
        port = {'ollama': 11434, 'backend': 12393}[service]
        headers = {'Content-Type': 'application/json'}
        if token: headers['Authorization'] = 'Bearer ' + token
        request = urllib.request.Request(f'http://127.0.0.1:{port}' + path,
            data=json.dumps(payload).encode() if payload is not None else None, headers=headers)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        with opener.open(request, timeout=30) as response: return json.loads(response.read(2 * MAX_METADATA))


def run(io, root, *args):
    result = io.command([sys.executable, str(root / 'scripts/ac1.py'), *args], timeout=300 if args == ('start',) else 30)
    if result.returncode: raise RecoveryError('OWNED_LAUNCHER_FAILED:' + args[0])
    if args == ('status',): return json.loads(result.stdout)


def backend_token():
    path = Path(os.environ.get('XDG_RUNTIME_DIR', f'/run/user/{os.getuid()}')) / 'astra-companion/backend.token'
    if path.stat().st_mode & 0o077: raise RecoveryError('UNSAFE_BACKEND_TOKEN')
    value = read_small(path).decode().strip()
    if not re.fullmatch(r'[A-Za-z0-9_-]{24,256}', value): raise RecoveryError('INVALID_BACKEND_TOKEN')
    return value


def offline_gemma_available(name, expected):
    data = Path(os.environ.get('XDG_DATA_HOME', str(Path.home() / '.local/share'))) / 'astra-companion/ollama'
    model, tag = name.split(':', 1)
    for layout in ('manifests-v2/ollama.com/library', 'manifests/registry.ollama.ai/library'):
        path = data / layout / model / tag
        try:
            try: raw = read_small(path)
            except OSError:
                # Do not follow the v2 tag link. Its only accepted meaning is
                # the exact content-addressed manifest for the locked digest.
                target = os.readlink(path)
                blob = data / 'blobs' / ('sha256-' + expected)
                if not layout.startswith('manifests-v2/') or target != os.path.relpath(blob, path.parent): continue
                raw = read_small(blob)
            if digest(raw) != expected: continue
            obj = json.loads(raw); descriptors = [obj['config'], *obj['layers']]
            if obj.get('schemaVersion') != 2 or not obj['layers']: continue
            for descriptor in descriptors:
                size, blob_hash = descriptor['size'], descriptor['digest']
                if type(size) is not int or size < 0 or not re.fullmatch(r'sha256:[0-9a-f]{64}', blob_hash):
                    raise RecoveryError('INVALID_STORED_BLOB')
                with os.fdopen(open_regular(data / 'blobs' / blob_hash.replace(':', '-')), 'rb') as stream:
                    if os.fstat(stream.fileno()).st_size != size: raise RecoveryError('INCOMPLETE_STORED_BLOB')
            return True
        except (OSError, ValueError, TypeError, KeyError, RecoveryError): continue
    return False


def apply_recovery(root=ROOT, manifest_path=None, codec=None, io=None, token_reader=backend_token):
    root, codec, io = Path(root).resolve(), codec or YamlCodec(root), io or SystemIO()
    plan = build_plan(root, manifest_path, codec)
    baseline = plan['baseline']; state = run(io, root, 'status')
    for service in ('desktop', 'backend', 'ollama'):
        item = state.get(service, {})
        present = item.get('ready') or (service in ('backend', 'ollama') and not item.get('owned_process') and io.listener_present(service))
        if present and not item.get('owned_process'):
            raise RecoveryError('EXTERNAL_SERVICE_PRESERVED:' + service)
    if state.get('ollama', {}).get('ready'):
        tags = io.api('ollama', '/api/tags').get('models', [])
        if not any(item.get('name') == GEMMA and item.get('digest') == baseline['digest'] for item in tags):
            raise RecoveryError('LOCKED_GEMMA_UNAVAILABLE')
        residents = io.api('ollama', '/api/ps').get('models', [])
        if any(item.get('name') not in (QWEN, GEMMA) for item in residents):
            raise RecoveryError('UNRELATED_RESIDENT_MODEL_PRESERVED')
    else:
        residents = []
        if not offline_gemma_available(GEMMA, baseline['digest']): raise RecoveryError('OFFLINE_GEMMA_UNVERIFIED')
    plan = build_plan(root, manifest_path, codec)  # Last global check before the first stop.
    steps = []
    for service in ('desktop', 'backend'):
        if state.get(service, {}).get('owned_process'):
            run(io, root, 'stop', service); steps.append('stopped_owned_' + service)
    if state.get('ollama', {}).get('owned_process'):
        if not run(io, root, 'status').get('ollama', {}).get('owned_process'):
            raise RecoveryError('OLLAMA_OWNERSHIP_CHANGED')
        if any(item.get('name') == QWEN for item in residents):
            io.api('ollama', '/api/chat', {'model': QWEN, 'messages': [], 'stream': False, 'keep_alive': 0})
            steps.append('unloaded_owned_qwen_without_generation')
        run(io, root, 'stop', 'ollama'); steps.append('stopped_owned_ollama_to_restore_profile_environment')
    # Core remains running: no database, scheduler, grant or voice setting write.
    cp = root / '.runtime/q9/checkpoint'
    saved = root / '.runtime/q9/recovery-saved' / uuid.uuid4().hex
    saved.mkdir(parents=True, mode=0o700)
    before = {path: read_small(root / path) for path in (PROFILE, LOCK, CONF)}
    if any(digest(before[path]) != plan['current_full_hashes'][path] for path in before):
        raise RecoveryError('CONFIG_CHANGED_AFTER_STOP_PRESERVED')
    merged = codec.merge(before[CONF], read_small(cp / 'files' / CONF))
    if merged['untouched_sha256'] != plan['conf_unrelated_sha256'] or merged['untouched_sha256'] != merged['merged_untouched_sha256']:
        raise RecoveryError('UNRELATED_CONF_CHANGE_BLOCKED')
    after = {PROFILE: read_small(cp / 'files' / PROFILE), LOCK: read_small(cp / 'files' / LOCK),
             CONF: merged['merged_text'].encode()}
    model_pair(after[PROFILE], after[LOCK], baseline=True)
    for path, raw in before.items():
        snapshot = saved / path; snapshot.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        snapshot.write_bytes(raw); snapshot.chmod(0o600)
    for path, raw in after.items():
        target = root / path
        if digest(read_small(target)) != digest(before[path]): raise RecoveryError('CONFIG_CHANGED_DURING_RESTORE')
        atomic_write(target, raw, stat.S_IMODE(target.stat().st_mode))
    verified = codec.merge(read_small(root / CONF), read_small(cp / 'files' / CONF))
    if (verified['current_owned_sha256'] != verified['baseline_owned_sha256']
            or verified['untouched_sha256'] != plan['conf_unrelated_sha256']):
        raise RecoveryError('RESTORED_CONF_VERIFICATION_FAILED')
    steps.append('restored_only_G12_profile_lock_and_Ollama_fields')
    run(io, root, 'start'); steps.append('started_existing_engineering_with_Gemma_default')
    final = run(io, root, 'status')
    if not all(final.get(service, {}).get('ready') for service in ('desktop', 'backend', 'core', 'ollama')):
        raise RecoveryError('G12_MODEL_RECOVERY_NOT_READY')
    if not all(final.get(service, {}).get('owned_process') for service in ('desktop', 'backend', 'ollama')):
        raise RecoveryError('G12_MODEL_RECOVERY_NOT_OWNED')
    tags = io.api('ollama', '/api/tags').get('models', [])
    if not any(item.get('name') == GEMMA and item.get('digest') == baseline['digest'] for item in tags):
        raise RecoveryError('RESTORED_GEMMA_LOCK_MISMATCH')
    residents = io.api('ollama', '/api/ps').get('models', [])
    if any(item.get('name') != GEMMA or item.get('digest') != baseline['digest'] for item in residents):
        raise RecoveryError('RESTORED_RESIDENCY_NOT_GEMMA_OR_EMPTY')
    backend = io.api('backend', '/ac1/status', token=token_reader())
    if backend.get('model') != GEMMA or backend.get('cloud_enabled') is not False:
        raise RecoveryError('RESTORED_BACKEND_IDENTITY_MISMATCH')
    return {'ok': True, 'mode': 'Q9_incremental_recovery_to_G12', 'model': GEMMA,
        'digest': baseline['digest'], 'technical_acceptance': 'G12_G3_FAILED_NOT_RETESTED',
        'steps': steps, 'saved_Q9_config': str(saved), 'database_action': 'untouched',
        'source_action': 'all engineering preserved', 'voice_action': 'unchanged',
        'note': 'Gemma previous configuration restored; its prior Java/Go technical failures remain, and Q9 is not declared successful.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--prepare-manifest', action='store_true')
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--manifest', type=Path)
    parser.add_argument('--output', type=Path, help='Create new JSON evidence; never overwrite an existing file')
    args = parser.parse_args()
    if sum((args.prepare_manifest, args.dry_run, args.apply)) > 1: parser.error('Choose one mode')
    if args.output and (args.output.exists() or args.output.is_symlink()): parser.error('Output already exists')
    try:
        result = build_manifest() if args.prepare_manifest else apply_recovery(manifest_path=args.manifest) if args.apply else build_plan(manifest_path=args.manifest)
    except (RecoveryError, OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as exc:
        result = {'ok': False, 'error_code': str(exc) if isinstance(exc, RecoveryError) else type(exc).__name__,
                  'database_action': 'untouched', 'source_action': 'no source rollback',
                  'technical_acceptance': 'G12_G3_FAILED_NOT_RETESTED'}
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open('x', encoding='utf-8') as stream: json.dump(result, stream, ensure_ascii=False, indent=2); stream.write('\n')
        args.output.chmod(0o600)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result.get('ok') or result.get('ready') or args.prepare_manifest and result.get('version') == 1 else 2


if __name__ == '__main__': raise SystemExit(main())
