#!/usr/bin/env python3
"""MT1 read-only sampling, including actual owned Ollama inference workers."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import ac1

spec = importlib.util.spec_from_file_location('mt1_resource_base', ROOT / 'scripts/g12-monitor.py')
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)


class Collector(base.Collector):
    def __init__(self, watched=None):
        super().__init__(watched, include_ollama=True)
        self.workers = {}

    def sample(self):
        value = super().sample()
        found = []
        data = ac1.read_pids().get('ollama')
        if data and ac1.owns_group('ollama', data):
            for member in ac1.group_members(int(data['pid'])):
                pid = member['pid']
                process = base.process_info(pid)
                if not process or process['name'] not in ('llama-server', 'ollama'):
                    continue
                key = (pid, process['start_ticks'])
                old = self.workers.get(key)
                if old:
                    elapsed = value['monotonic'] - old[0]
                    if elapsed > 0:
                        process['cpu_percent_one_core_100'] = round(max(0, 100 * (process['cpu_seconds'] - old[1]) / elapsed), 2)
                self.workers[key] = (value['monotonic'], process['cpu_seconds'])
                found.append(process)
        value['owned_inference_processes'] = found
        return value


class Guard(base.Guard):
    def __init__(self, qualification=False):
        super().__init__()
        self.threshold = (1024 if qualification else 512) * base.MIB

    def update(self, sample, **kwargs):
        # Keep the legacy observer untouched; this instance selects its limit.
        previous = base.MIN_AVAILABLE
        base.MIN_AVAILABLE = self.threshold
        try:
            result = super().update(sample, **kwargs)
            for alert in result:
                if alert['code'] == 'LOW_MEMORY_SUSTAINED':
                    alert['message'] = f'MemAvailable below {self.threshold // base.MIB}MiB continuously for at least 10 seconds.'
            return result
        finally:
            base.MIN_AVAILABLE = previous


def summarize(samples, alerts):
    result = base.summary(samples, alerts)
    workers = [p for s in samples for p in s.get('owned_inference_processes', [])]
    result['inference_worker_observed'] = any(p['name'] == 'llama-server' for p in workers)
    result['peak_owned_worker_rss_mib'] = round(max((p['rss_bytes'] for p in workers), default=0) / base.MIB, 2)
    result['peak_owned_worker_cpu_one_core_100'] = max((p.get('cpu_percent_one_core_100', 0) for p in workers), default=0)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--duration', type=int, default=60)
    parser.add_argument('--qualification', action='store_true')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if not 1 <= args.duration <= 600:
        parser.error('duration must be 1..600')
    samples, alerts = [], []
    collector, guard = Collector(), Guard(args.qualification)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as out:
        end = time.monotonic() + args.duration
        while True:
            value = collector.sample()
            samples.append(value)
            out.write(json.dumps(value) + '\n'); out.flush()
            alerts = guard.update(value)
            if alerts or time.monotonic() >= end:
                break
            time.sleep(min(1, max(0, end - time.monotonic())))
        result = summarize(samples, alerts)
        out.write(json.dumps(result) + '\n')
    print(json.dumps(result))
    return 2 if alerts else 0


if __name__ == '__main__':
    raise SystemExit(main())
