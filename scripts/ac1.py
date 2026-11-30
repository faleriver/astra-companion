#!/usr/bin/env python3
"""User-session launcher. Manages only processes started by this checkout."""
from __future__ import annotations
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import selectors
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from model_runtime import load_runtime, verify_identity, running_models
STATE = ROOT / '.runtime'
RUNTIME = Path(os.environ.get('XDG_RUNTIME_DIR', f'/run/user/{os.getuid()}')) / 'astra-companion'
DATA = Path(os.environ.get('XDG_DATA_HOME', str(Path.home() / '.local/share'))) / 'astra-companion'
OLLAMA = Path.home() / '.local/opt/ollama-ac1/bin/ollama'
UV = Path.home() / '.local/bin/uv'
PIDFILE = STATE / 'processes.json'
WORKER_GRACE_SECONDS = 6
STOP_GRACE_SECONDS = 8

def prepare():
    for p in (STATE, STATE / 'logs', RUNTIME, DATA):
        p.mkdir(parents=True, exist_ok=True)
        p.chmod(0o700)

def environment(service=None):
    env = os.environ.copy()
    for key in ('NO_PROXY', 'no_proxy'):
        env[key] = ','.join(filter(None, [env.get(key, ''), 'localhost', '127.0.0.1', '::1']))
    env.update(OLLAMA_HOST='127.0.0.1:11434', OLLAMA_MODELS=str(DATA / 'ollama'),
               AC1_ASR_ENABLED='1', AC1_TTS_ENABLED='1', PYTHONUNBUFFERED='1')
    if service == 'ollama':
        cfg = load_runtime(ROOT)
        env.update(OLLAMA_CONTEXT_LENGTH=str(cfg['num_ctx']),
                   OLLAMA_NUM_PARALLEL=str(cfg['num_parallel']),
                   OLLAMA_MAX_LOADED_MODELS=str(cfg['max_loaded_models']),
                   OLLAMA_KEEP_ALIVE=str(cfg['keep_alive'])+'s',
                   OLLAMA_FLASH_ATTENTION=cfg['flash_attention'],
                   OLLAMA_KV_CACHE_TYPE=cfg['kv_cache_type'], OLLAMA_NO_CLOUD='1')
        env.pop('OMP_NUM_THREADS', None); env.pop('MKL_NUM_THREADS', None)
    elif service == 'backend':
        env.update(OMP_NUM_THREADS='2', MKL_NUM_THREADS='2',
                   AC1_CHAT_HISTORY_PATH=str(DATA / 'chat-history.sqlite3'))
    if service == 'ollama' and (STATE / 'download-proxy.json').exists():
        from urllib.parse import urlparse
        proxy = json.loads((STATE / 'download-proxy.json').read_text())['https_proxy']
        parsed = urlparse(proxy)
        if parsed.scheme != 'http' or parsed.hostname not in ('127.0.0.1', 'localhost', '::1') or parsed.username or parsed.password:
            raise RuntimeError('Download proxy must be an explicit local HTTP proxy')
        env['HTTPS_PROXY'] = proxy
    return env

def commands(name):
    if name == 'ollama': return [str(OLLAMA), 'serve'], ROOT
    if name == 'core':
        return [str(UV), 'run', '--no-sync', '--project', str(ROOT / 'services/core'),
                'python', '-m', 'astra_core.server'], ROOT
    if name == 'backend':
        return [str(UV), 'run', '--no-sync', '--python', '3.12', 'run_server.py'], ROOT / 'upstream/Open-LLM-VTuber'
    if name == 'desktop':
        # Ozone is initialized before main JS on recent Electron builds. Pass
        # the app-only compatibility choice on argv, not only appendSwitch.
        flags = ['--ozone-platform=x11'] if os.environ.get('DISPLAY') else []
        return [str(ROOT / 'apps/desktop/node_modules/.bin/electron'), *flags, '.'], ROOT / 'apps/desktop'
    raise ValueError(name)

def start_ticks(pid):
    try:
        fields = Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()
        return None if fields[0] in ('Z', 'X') else fields[19]
    except (OSError, IndexError): return None

def read_pids():
    try: return json.loads(PIDFILE.read_text())
    except (OSError, ValueError): return {}

def alive(entry):
    return bool(entry and entry.get('start_ticks') is not None and start_ticks(entry['pid']) == entry['start_ticks'])

def group_members(pgid):
    """Inspect only PID identity/group metadata, never command lines or environment."""
    result = []
    for path in Path('/proc').iterdir():
        if not path.name.isdigit(): continue
        try:
            if path.stat().st_uid != os.getuid(): continue
            fields = (path / 'stat').read_text().rsplit(')', 1)[1].split()
            if fields[0] not in ('Z', 'X') and int(fields[2]) == pgid:
                result.append({'pid': int(path.name), 'start_ticks': fields[19]})
        except (OSError, ValueError, IndexError): pass
    return result

def worker_record(name):
    try: return json.loads((STATE / f'{name}.worker.json').read_text())
    except (OSError, ValueError): return {}

def owns_group(name, entry):
    if alive(entry):
        try: return os.getpgid(entry['pid']) == entry['pid']
        except ProcessLookupError: return False
    record = worker_record(name)
    try:
        return bool(entry and record.get('leader') == entry and alive(record.get('child'))
                    and os.getpgid(record['child']['pid']) == entry['pid'])
    except ProcessLookupError: return False

def desktop_state(entry):
    try:
        path = RUNTIME / 'desktop.status.json'
        if path.is_symlink() or path.stat().st_uid != os.getuid(): return {}
        state = json.loads(path.read_text())
        pid = state['pid']
        if not owns_group('desktop', entry) or os.getpgid(pid) != entry['pid'] or start_ticks(pid) is None:
            return {}
        return state
    except (OSError, ValueError, KeyError, TypeError): return {}

def desktop_ready(entry):
    state = desktop_state(entry)
    return bool(state and not state.get('closed') and not state.get('load_failure')
                and all(state.get(k) for k in ('renderer_loaded', 'ready_to_show', 'react_mounted')))

def activate_desktop(entry):
    state = desktop_state(entry)
    if state.get('closed') or state.get('launcher_activation_signal') != 'SIGUSR2':
        return
    try:
        os.kill(state['pid'], signal.SIGUSR2)
    except ProcessLookupError:
        pass

def model_available():
    try:
        return verify_identity(load_runtime(ROOT))['ok']
    except (OSError, ValueError): return False

def save_pids(entries):
    tmp = PIDFILE.with_suffix('.tmp')
    tmp.write_text(json.dumps(entries, indent=2) + '\n')
    tmp.chmod(0o600)
    tmp.replace(PIDFILE)

def http_ok(url, token=None):
    headers = {'Authorization': f'Bearer {token}'} if token else {}
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(urllib.request.Request(url, headers=headers), timeout=2) as r:
            return r.status == 200
    except (OSError, urllib.error.URLError): return False

def ready(name):
    if name == 'ollama': return http_ok('http://127.0.0.1:11434/api/version')
    if name == 'core':
        import socket
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
                s.settimeout(2)
                s.connect(str(RUNTIME / 'core.sock'))
                s.sendall(b'GET /health HTTP/1.0\r\nHost: localhost\r\n\r\n')
                return b' 200 ' in s.recv(4096)
        except OSError: return False
    if name == 'backend':
        token = (RUNTIME / 'backend.token').read_text().strip() if (RUNTIME / 'backend.token').exists() else None
        return http_ok('http://127.0.0.1:12393/health', token) or http_ok('http://127.0.0.1:12393/', token)
    return False

def scrub(line):
    if 'server config' in line and 'env=' in line: return '[startup environment omitted]\n'
    line = re.sub(r'https://[^\s\\"]+\?X-Amz-[^\s\\"]+', '[model CDN signed URL omitted]', line)
    line = re.sub(r'(?i)(Bearer\s+)[A-Za-z0-9._~-]+', r'\1[redacted]', line)
    line = re.sub(r'(?i)((?:api[_-]?key|authorization|password|token)\s*[=:]\s*)[^\s,;]+', r'\1[redacted]', line)
    for key in ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'):
        value = os.environ.get(key)
        if value: line = line.replace(value, '[proxy redacted]')
    return line[:8192]

def worker(name):
    # _worker can also be invoked by systemd or manually. Never share a terminal
    # process group: cleanup must not signal the caller's shell or other jobs.
    if os.getpgrp() != os.getpid(): os.setsid()
    prepare()
    command, cwd = commands(name)
    path = STATE / 'logs' / f'{name}.log'
    if path.exists() and path.stat().st_size > 5_000_000:
        path.replace(path.with_suffix('.previous.log'))
    with path.open('a', encoding='utf-8') as log:
        path.chmod(0o600)
        try:
            child = subprocess.Popen(command, cwd=cwd, env=environment(name),
                                     stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                     text=True, errors='replace', bufsize=1)
        except OSError as e:
            log.write(f'Start failed: {type(e).__name__}: {e}\n')
            return 1
        leader = {'pid': os.getpid(), 'start_ticks': start_ticks(os.getpid())}
        record = {'leader': leader, 'child': {'pid': child.pid, 'start_ticks': start_ticks(child.pid)}}
        record_path = STATE / f'{name}.worker.json'
        record_path.write_text(json.dumps(record)); record_path.chmod(0o600)
        stop_deadline = None
        def terminate(signum, frame):
            nonlocal stop_deadline
            if stop_deadline is None: stop_deadline = time.monotonic() + WORKER_GRACE_SECONDS
            if child.poll() is None:
                try: child.send_signal(signum)
                except ProcessLookupError: pass
        previous = {s: signal.signal(s, terminate) for s in (signal.SIGTERM, signal.SIGINT)}
        selector = selectors.DefaultSelector()
        selector.register(child.stdout, selectors.EVENT_READ)
        buffer = b''
        def append(chunk):
            nonlocal buffer
            buffer += chunk
            while b'\n' in buffer or len(buffer) >= 8192:
                if b'\n' in buffer:
                    line, buffer = buffer.split(b'\n', 1)
                else:
                    line, buffer = buffer[:8192], buffer[8192:]
                if log.tell() > 5_000_000:
                    log.seek(0); log.truncate(); log.write('[log size limit: earlier events discarded]\n')
                log.write(scrub(line.decode('utf-8', 'replace')) + '\n'); log.flush()
        try:
            while True:
                members = [p for p in group_members(os.getpgrp()) if p['pid'] != os.getpid()]
                if child.poll() is not None and not members:
                    while True:
                        remaining = os.read(child.stdout.fileno(), 8192)
                        if not remaining: break
                        append(remaining)
                    break
                if child.poll() is not None and stop_deadline is None:
                    stop_deadline = time.monotonic() + WORKER_GRACE_SECONDS
                    for member in members:
                        if alive(member):
                            try: os.kill(member['pid'], signal.SIGTERM)
                            except ProcessLookupError: pass
                if stop_deadline is not None and time.monotonic() >= stop_deadline:
                    # The supervisor stays alive until the complete owned group exits.
                    # Its own identity still pins the PGID when the final kill happens.
                    os.killpg(os.getpgrp(), signal.SIGKILL)
                for key, _ in selector.select(.1):
                    chunk = os.read(key.fd, 8192)
                    if not chunk:
                        selector.unregister(key.fileobj)
                        continue
                    append(chunk)
            if buffer: log.write(scrub(buffer.decode('utf-8', 'replace')) + '\n')
            return child.wait()
        finally:
            selector.close(); child.stdout.close()
            for signum, handler in previous.items(): signal.signal(signum, handler)
            record_path.unlink(missing_ok=True)

def preserve_legacy_history(operation):
    snapshot = DATA / 'legacy-chat-checkpoint.json'
    if operation == 'restore' and not snapshot.exists():
        return
    result = subprocess.run([
        str(ROOT / 'upstream/Open-LLM-VTuber/.venv/bin/python'),
        str(ROOT / 'scripts/preserve-chat-history.py'), operation, str(snapshot),
        '--token-file', str(RUNTIME / 'backend.token'),
    ], cwd=ROOT, env=environment('backend'), check=False, timeout=30)
    if result.returncode:
        raise SystemExit('Chat history migration failed. The launcher did not proceed with this operation.')


def backend_features():
    try:
        token = (RUNTIME / 'backend.token').read_text().strip()
        request = urllib.request.Request('http://127.0.0.1:12393/ac1/status',
                                        headers={'Authorization': f'Bearer {token}'})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=5) as response:
            value = json.loads(response.read(65537))
        return value if isinstance(value, dict) and value.get('ok') is True else {}
    except (OSError, ValueError):
        return {}


def backend_has_clients():
    try:
        result = subprocess.run(['ss', '-Hnt', 'state', 'established', 'sport = :12393'],
                                capture_output=True, text=True, check=True, timeout=2)
        return bool(result.stdout.strip())
    except (OSError, subprocess.SubprocessError):
        return True  # Keep a running service when client state cannot be checked.


def start(no_gui=False, service=None, activate=False):
    prepare()
    entries = read_pids()
    if (service is None and not no_gui and (DATA / 'legacy-chat-checkpoint.json').is_file()
            and owns_group('backend', entries.get('backend'))
            and not owns_group('desktop', entries.get('desktop'))
            and backend_features().get('chat_persistence') is False
            and not backend_has_clients()):
        print('backend: migrating the previous chat service before reopening Astra')
        stop('backend', require_checkpoint=True)
        entries = read_pids()
    names = [service] if service else ['ollama', 'core', 'backend'] + ([] if no_gui else ['desktop'])
    for name in names:
        if owns_group(name, entries.get(name)):
            message = f'{name}: already running'
            if name == 'desktop': message += '; renderer ready' if desktop_ready(entries[name]) else '; renderer not verified'
            print(message)
            if name == 'desktop' and activate:
                activate_desktop(entries[name])
            continue
        if name != 'desktop' and ready(name):
            print(f'{name}: using existing local service (will not stop it)')
            continue
        command, cwd = commands(name)
        if not Path(command[0]).exists():
            raise SystemExit(f'{name}: missing executable {command[0]}; see README setup')
        if name == 'backend':
            preserve_legacy_history('restore')
        proc = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), '_worker', name],
                                cwd=ROOT, env=environment(name), start_new_session=True,
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL)
        entries[name] = {'pid': proc.pid, 'start_ticks': start_ticks(proc.pid)}
        save_pids(entries)
        if name == 'desktop':
            deadline = time.monotonic() + 45
            while time.monotonic() < deadline:
                if desktop_ready(entries[name]): break
                state = desktop_state(entries[name])
                if state.get('load_failure'):
                    raise SystemExit('Desktop renderer failed; inspect .runtime/logs/desktop.log')
                if not owns_group(name, entries[name]):
                    raise SystemExit('Desktop exited; inspect .runtime/logs/desktop.log')
                time.sleep(.2)
            else: raise SystemExit('Desktop process is running but renderer readiness is unverified')
        else:
            deadline = time.monotonic() + 120
            while time.monotonic() < deadline:
                if ready(name): break
                if not alive(entries[name]):
                    raise SystemExit(f'{name} exited; inspect .runtime/logs/{name}.log')
                time.sleep(.5)
            else: raise SystemExit(f'{name} not ready; inspect .runtime/logs/{name}.log')
        if name == 'ollama':
            print(f"ollama: service ready; {load_runtime(ROOT)['model']} " + ('identity verified' if model_available() else 'not prepared/identity not verified'))
        elif name == 'desktop':
            if activate:
                activate_desktop(entries[name])
            print('desktop: renderer ready (visual desktop validation is separate)')
        else: print(f'{name}: service ready')

def stop(service=None, *, require_checkpoint=False):
    entries = read_pids()
    # Save old RAM-only history before stopping any UI or backend process.
    if (service in (None, 'backend') and owns_group('backend', entries.get('backend'))
            and (require_checkpoint or (RUNTIME / 'backend.token').is_file() and ready('backend'))):
        preserve_legacy_history('checkpoint')
        if require_checkpoint and backend_has_clients():
            raise SystemExit('Another client connected during chat migration. The backend is still running.')
    for name in ([service] if service else ('desktop', 'backend', 'core', 'ollama')):
        entry = entries.get(name)
        if owns_group(name, entry):
            try: os.killpg(entry['pid'], signal.SIGTERM)
            except ProcessLookupError: pass
            deadline = time.monotonic() + STOP_GRACE_SECONDS
            while group_members(entry['pid']) and time.monotonic() < deadline: time.sleep(.1)
            if group_members(entry['pid']):
                try: os.killpg(entry['pid'], signal.SIGKILL)
                except ProcessLookupError: pass
                deadline = time.monotonic() + 2
                while group_members(entry['pid']) and time.monotonic() < deadline: time.sleep(.05)
            if group_members(entry['pid']):
                save_pids(entries)
                raise SystemExit(f'{name}: owned processes did not stop; ownership retained')
            print(f'{name}: stopped')
        entries.pop(name, None)
    save_pids(entries)

def status():
    entries = read_pids()
    result = {name: {'owned_process': owns_group(name, entries.get(name)),
                     'ready': ready(name) if name != 'desktop' else desktop_ready(entries.get(name))}
              for name in ('ollama', 'core', 'backend', 'desktop')}
    result['ollama']['model_available'] = model_available()
    try:
        cfg = load_runtime(ROOT)
        result['ollama'].update(model=cfg['model'], digest=cfg['digest'], identity=verify_identity(cfg), loaded_models=running_models())
    except (OSError, ValueError) as error:
        result['ollama'].update(model=None, identity={'ok':False,'error_code':type(error).__name__})
    result['desktop']['renderer_ready'] = result['desktop']['ready']
    result['desktop']['live2d_first_frame'] = bool(desktop_state(entries.get('desktop')).get('live2d_first_frame'))
    result['desktop']['visual_desktop_verified'] = False
    print(json.dumps(result, indent=2))

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['start', 'stop', 'restart', 'status', '_worker'])
    parser.add_argument('service', nargs='?')
    parser.add_argument('--no-gui', action='store_true')
    parser.add_argument('--activate', action='store_true', help='Open or restore the desktop app from its launcher')
    args = parser.parse_args()
    if args.command == '_worker': sys.exit(worker(args.service))
    if args.service and args.service not in ('ollama', 'core', 'backend', 'desktop'):
        parser.error('Unknown service')
    prepare()
    with (STATE / 'launcher.lock').open('w') as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        if args.command == 'start': start(args.no_gui, args.service, args.activate)
        elif args.command == 'stop': stop(args.service)
        elif args.command == 'restart':
            stop(args.service)
            start(args.no_gui, args.service)
        elif args.command == 'status': status()
