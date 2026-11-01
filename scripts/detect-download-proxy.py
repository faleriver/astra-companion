#!/usr/bin/env python3
"""Use an existing loopback proxy for Ollama only; never alters the user's proxy."""
from pathlib import Path
import json
import socket
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / '.runtime/download-proxy.json'
sys.path.insert(0, str(ROOT))
from model_runtime import load_runtime
if __name__ == '__main__':
    if TARGET.exists():
        print('Retaining the existing AC1 process-only download proxy setting')
    else:
        try:
            with socket.create_connection(('127.0.0.1', 7897), timeout=1): pass
        except OSError:
            print('No existing local download proxy detected; direct networking retained')
        else:
            # The schema fixes this source to one approved official library tag.
            library_id = load_runtime(ROOT)['source'].removeprefix('https://ollama.com/library/')
            family, tag = library_id.split(':', 1)
            probe = f'https://registry.ollama.ai/v2/library/{family}/manifests/{tag}'
            result = subprocess.run(['curl', '--proxy', 'http://127.0.0.1:7897', '--fail',
                                     '--silent', '--show-error', '--connect-timeout', '10',
                                     '--max-time', '20', '--output', '/dev/null',
                                     probe])
            if result.returncode:
                raise SystemExit('Existing local proxy did not pass HTTPS download check')
            TARGET.parent.mkdir(parents=True, exist_ok=True)
            TARGET.write_text(json.dumps({'https_proxy': 'http://127.0.0.1:7897'}) + '\n')
            TARGET.chmod(0o600)
            print('Configured existing local proxy for the Ollama process only; no Clash/DNS/system changes')
