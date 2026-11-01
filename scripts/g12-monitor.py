#!/usr/bin/env python3
"""Bounded, read-only resource sampling. Alerts request a supervisor stop; never kill."""
from __future__ import annotations

import argparse
from collections import deque
import csv
from datetime import datetime, timezone
import io
import json
import os
from pathlib import Path
import re
import subprocess
import time
import urllib.request

MIB = 1024 * 1024
MIN_AVAILABLE = 512 * MIB
LOW_MEMORY_SECONDS = 10.0


def fields(path):
    result = {}
    for line in Path(path).read_text().splitlines():
        parts = line.replace(':', ' ').split()
        if len(parts) >= 2:
            try: result[parts[0]] = int(parts[1])
            except ValueError: pass
    return result


def process_info(pid):
    try:
        text = Path(f'/proc/{pid}/stat').read_text()
        name = text[text.index('(') + 1:text.rindex(')')]
        parts = text.rsplit(')', 1)[1].split()
        if parts[0] in ('Z', 'X'): return None
        ticks = os.sysconf('SC_CLK_TCK')
        uptime = float(Path('/proc/uptime').read_text().split()[0])
        return {'pid': pid, 'name': re.sub(r'[\x00-\x1f\x7f]', '', name)[:80],
                'state': parts[0], 'start_ticks': parts[19],
                'elapsed_seconds': round(max(0, uptime - int(parts[19]) / ticks), 2),
                'cpu_seconds': (int(parts[11]) + int(parts[12])) / ticks,
                'rss_bytes': int(parts[21]) * os.sysconf('SC_PAGE_SIZE')}
    except (OSError, ValueError, IndexError): return None


def gpu_info():
    if not Path('/usr/bin/nvidia-smi').exists(): return {'available': False, 'error_code': 'NOT_PRESENT', 'devices': []}
    try:
        result = subprocess.run(['/usr/bin/nvidia-smi',
            '--query-gpu=index,name,memory.total,memory.used,memory.free,utilization.gpu,temperature.gpu',
            '--format=csv,noheader,nounits'], stdin=subprocess.DEVNULL, capture_output=True,
            text=True, timeout=1.5, check=False, env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'})
        if result.returncode or len(result.stdout) > 4096:
            return {'available': False, 'error_code': 'QUERY_FAILED', 'devices': []}
        devices = []
        for row in csv.reader(io.StringIO(result.stdout)):
            if len(row) != 7: continue
            devices.append({'index': int(row[0]), 'name': row[1].strip(),
                'total_mib': float(row[2]), 'used_mib': float(row[3]), 'free_mib': float(row[4]),
                'utilization_percent': float(row[5]), 'temperature_c': float(row[6])})
        return {'available': bool(devices), 'scope': 'whole_device_including_desktop', 'devices': devices}
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return {'available': False, 'error_code': 'QUERY_FAILED', 'devices': []}


def ollama_residency():
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open('http://127.0.0.1:11434/api/ps', timeout=1.5) as response:
            data = json.loads(response.read(65536))
        return {'available': True, 'models': [{key: item.get(key) for key in
            ('name', 'digest', 'size', 'size_vram', 'context_length', 'expires_at')}
            for item in data.get('models', [])[:4]]}
    except (OSError, ValueError): return {'available': False, 'error_code': 'API_UNAVAILABLE', 'models': []}


class Collector:
    def __init__(self, watched=None, include_ollama=False):
        self.watched = watched or {}
        self.include_ollama = include_ollama
        self.identities = {name: process_info(pid) for name, pid in self.watched.items()}
        self.previous = None

    def sample(self):
        at = time.monotonic()
        memory = fields('/proc/meminfo')
        vm = fields('/proc/vmstat')
        cpu = [int(x) for x in Path('/proc/stat').read_text().splitlines()[0].split()[1:9]]
        total, idle = sum(cpu), cpu[3] + cpu[4]
        sample = {'type': 'sample', 'at': datetime.now(timezone.utc).isoformat(), 'monotonic': at,
            'mem_total_bytes': memory.get('MemTotal', 0) * 1024,
            'mem_available_bytes': memory.get('MemAvailable', 0) * 1024,
            'swap_total_bytes': memory.get('SwapTotal', 0) * 1024,
            'swap_free_bytes': memory.get('SwapFree', 0) * 1024,
            'pswpin_pages_total': vm.get('pswpin', 0), 'pswpout_pages_total': vm.get('pswpout', 0),
            'oom_kill_total': vm.get('oom_kill'), 'pswpin_pages_delta': 0, 'pswpout_pages_delta': 0,
            'oom_kill_delta': 0, 'cpu_percent': None, 'load_average': list(os.getloadavg()),
            'watched_processes': {}, 'gpu': gpu_info()}
        if self.previous:
            previous, prev_cpu = self.previous
            for kind in ('pswpin', 'pswpout'):
                sample[kind + '_pages_delta'] = max(0, sample[kind + '_pages_total'] - previous[kind + '_pages_total'])
            if sample['oom_kill_total'] is not None and previous['oom_kill_total'] is not None:
                sample['oom_kill_delta'] = max(0, sample['oom_kill_total'] - previous['oom_kill_total'])
            delta = total - prev_cpu[0]
            if delta > 0: sample['cpu_percent'] = round(100 * (1 - (idle - prev_cpu[1]) / delta), 2)
        for name, pid in self.watched.items():
            current = process_info(pid)
            expected = self.identities[name]
            alive = bool(current and expected and current['start_ticks'] == expected['start_ticks'])
            entry = {'alive': alive, 'pid': pid}
            if alive:
                entry.update(current)
                previous_process = self.previous[0]['watched_processes'].get(name) if self.previous else None
                elapsed = at - self.previous[0]['monotonic'] if self.previous else 0
                if previous_process and previous_process.get('alive') and elapsed > 0:
                    entry['cpu_percent_one_core_100'] = round(max(0, 100 * (current['cpu_seconds'] - previous_process['cpu_seconds']) / elapsed), 2)
            sample['watched_processes'][name] = entry
        if self.include_ollama: sample['ollama'] = ollama_residency()
        self.previous = (sample, (total, idle))
        return sample


class Guard:
    def __init__(self):
        self.low_since = None
        self.swap_window = deque()

    def update(self, sample, *, interaction_lag=False):
        at = sample['monotonic']
        alerts = []
        if sample.get('oom_kill_delta', 0) > 0:
            alerts.append({'code': 'OOM_EVENT', 'message': 'System-wide oom_kill counter increased; victim is not inferred.'})
        if len(sample.get('ollama', {}).get('models', [])) > 1:
            alerts.append({'code': 'MULTIPLE_RESIDENT_MODELS', 'message': 'More than one main Ollama model is resident; the selected deployment requires one.'})
        if sample['mem_available_bytes'] < MIN_AVAILABLE:
            if self.low_since is None: self.low_since = at
            if at - self.low_since >= LOW_MEMORY_SECONDS:
                alerts.append({'code': 'LOW_MEMORY_SUSTAINED', 'seconds': round(at - self.low_since, 2),
                               'message': 'MemAvailable below 512MiB continuously for at least 10 seconds.'})
        else: self.low_since = None
        for name, process in sample.get('watched_processes', {}).items():
            if not process.get('alive'):
                alerts.append({'code': 'WATCHED_PROCESS_EXITED', 'label': name,
                               'message': 'Watched PID disappeared or its start identity changed.'})
        swapping = sample.get('pswpin_pages_delta', 0) + sample.get('pswpout_pages_delta', 0)
        self.swap_window.append((at, swapping))
        while self.swap_window and at - self.swap_window[0][0] > 12: self.swap_window.popleft()
        sustained = (len(self.swap_window) >= 3 and at - self.swap_window[0][0] >= 8
                     and sum(pages > 0 for _, pages in self.swap_window) >= len(self.swap_window) / 2)
        if interaction_lag and sustained:
            alerts.append({'code': 'SWAPPING_WITH_OBSERVED_INTERACTION_LAG',
                           'message': 'Sustained swap activity plus an explicit fresh supervisor/user lag flag.'})
        return alerts


def summary(samples, alerts, cancelled=False):
    if not samples:
        return {'type': 'summary', 'sample_count': 0, 'stop_requested': True, 'alerts': alerts,
                'sampling_cancelled': cancelled, 'scope_note': 'No usable baseline; resource acceptance is not verified.'}
    first, last = samples[0], samples[-1]
    peaks = {}
    for sample in samples:
        for device in sample['gpu'].get('devices', []):
            key = str(device['index'])
            peaks[key] = max(peaks.get(key, 0), device['used_mib'])
    return {'type': 'summary', 'sample_count': len(samples),
        'elapsed_seconds': round(last['monotonic'] - first['monotonic'], 2),
        'min_mem_available_mib': round(min(s['mem_available_bytes'] for s in samples) / MIB, 2),
        'initial_swap_used_mib': round((first['swap_total_bytes'] - first['swap_free_bytes']) / MIB, 2),
        'pswpin_pages_delta': max(0, last['pswpin_pages_total'] - first['pswpin_pages_total']),
        'pswpout_pages_delta': max(0, last['pswpout_pages_total'] - first['pswpout_pages_total']),
        'swap_counter_page_bytes': os.sysconf('SC_PAGE_SIZE'),
        'peak_device_vram_used_mib': peaks, 'peak_system_cpu_percent': max((s['cpu_percent'] or 0 for s in samples), default=0),
        'stop_requested': bool(alerts), 'alerts': alerts, 'sampling_cancelled': cancelled,
        'scope_note': 'Read-only observation during authorized checks, not a stress test or model comparison; exit 0 is not model-quality acceptance.'}


def watched_arg(value):
    try:
        name, raw_pid = value.split(':', 1); pid = int(raw_pid)
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,32}', name) or pid <= 1: raise ValueError
        return name, pid
    except ValueError: raise argparse.ArgumentTypeError('Use LABEL:PID with a short label and PID > 1') from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--duration', type=int, default=60, help='Observation seconds, 1..600; generates no model requests')
    parser.add_argument('--interval', type=int, choices=(1, 2), default=1)
    parser.add_argument('--watch-pid', type=watched_arg, action='append', default=[], metavar='LABEL:PID')
    parser.add_argument('--ollama-ps', action='store_true', help='Read only loopback /api/ps; never generate/load/unload')
    parser.add_argument('--interaction-lag-file', type=Path, help='Optional supervisor-created fresh flag documenting observed UI lag')
    parser.add_argument('--output', type=Path, help='Create JSONL file; refuse to overwrite an existing report')
    parser.add_argument('--summary', type=Path, help='Create summary JSON file; refuse to overwrite an existing report')
    args = parser.parse_args()
    if not 1 <= args.duration <= 600: parser.error('--duration must be 1..600 seconds')
    if len(args.watch_pid) > 8 or len(dict(args.watch_pid)) != len(args.watch_pid): parser.error('At most 8 unique process labels')
    for path in (args.output, args.summary):
        if path and (path.exists() or path.is_symlink()): parser.error('Report destination already exists')
    writer = None
    try:
        if args.output:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            writer = args.output.open('x', encoding='utf-8')
            args.output.chmod(0o600)
        def emit(value):
            encoded = json.dumps(value, ensure_ascii=False)
            print(encoded, flush=True)
            if writer: writer.write(encoded + '\n'); writer.flush()
        collector, guard = Collector(dict(args.watch_pid), args.ollama_ps), Guard()
        samples, alerts, cancelled = [], [], False
        started, started_wall = time.monotonic(), time.time()
        deadline = started + args.duration
        try:
            while True:
                try:
                    sample = collector.sample()
                except (OSError, ValueError, IndexError):
                    alerts = [{'code': 'MONITOR_UNAVAILABLE', 'message': 'Required proc resource counters could not be sampled.'}]
                    emit({'type': 'alert', 'stop_requested': True, 'alerts': alerts})
                    break
                samples.append(sample); emit(sample)
                lag = False
                if args.interaction_lag_file:
                    try: lag = args.interaction_lag_file.is_file() and args.interaction_lag_file.stat().st_mtime >= started_wall
                    except OSError: pass
                alerts = guard.update(sample, interaction_lag=lag)
                if alerts:
                    emit({'type': 'alert', 'stop_requested': True, 'alerts': alerts,
                          'action': 'Supervisor must stop only the owned new model and apply the reviewed rollback. Monitor has stopped no process.'})
                    break
                if time.monotonic() >= deadline: break
                time.sleep(min(args.interval, max(0, deadline - time.monotonic())))
        except KeyboardInterrupt: cancelled = True
        result = summary(samples, alerts, cancelled)
        emit(result)
        if args.summary:
            args.summary.parent.mkdir(parents=True, exist_ok=True)
            with args.summary.open('x', encoding='utf-8') as stream: json.dump(result, stream, ensure_ascii=False, indent=2); stream.write('\n')
            args.summary.chmod(0o600)
        return 2 if alerts else 130 if cancelled else 0
    finally:
        if writer: writer.close()


if __name__ == '__main__': raise SystemExit(main())
