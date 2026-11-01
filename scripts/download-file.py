#!/usr/bin/env python3
"""Resumable official-asset download with bounded retries and optional SHA256."""
from pathlib import Path
import argparse
import hashlib
import subprocess
import time

def download(url, target, sha256=None):
    target = Path(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and sha256:
        with target.open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() == sha256: return
    for attempt in range(1, 21):
        result = subprocess.run(['curl', '--fail', '--location', '--silent', '--show-error',
                                 '--connect-timeout', '20', '--max-time', '180',
                                 '--continue-at', '-', '--output', str(target), url])
        if result.returncode == 0:
            with target.open('rb') as f: digest = hashlib.file_digest(f, 'sha256').hexdigest()
            if sha256 and digest != sha256: raise RuntimeError('Asset SHA256 mismatch')
            print(f'Download complete: {target.name}; sha256={digest}', flush=True)
            return
        print(f'Download retry {attempt}/20: {target.name}; saved {target.stat().st_size if target.exists() else 0} bytes', flush=True)
        time.sleep(min(attempt, 5))
    raise RuntimeError(f'Download failed after bounded retries: {target.name}')

if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('url'); p.add_argument('target'); p.add_argument('--sha256')
    a=p.parse_args(); download(a.url,a.target,a.sha256)
