#!/usr/bin/env python3
"""Use an existing loopback proxy for Ollama only; never alters the user's proxy."""
from pathlib import Path
import json
import socket
import subprocess

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / '.runtime/download-proxy.json'
if __name__ == '__main__':
    if TARGET.exists():
        print('Retaining the existing AC1 process-only download proxy setting')
    else:
        try:
            with socket.create_connection(('127.0.0.1', 7897), timeout=1): pass
        except OSError:
            print('No existing local download proxy detected; direct networking retained')
        else:
            result = subprocess.run(['curl', '--proxy', 'http://127.0.0.1:7897', '--fail',
                                     '--silent', '--show-error', '--connect-timeout', '10',
                                     '--max-time', '20', '--output', '/dev/null',
                                     'https://registry.ollama.ai/v2/library/gemma4/manifests/12b-it-qat'])
            if result.returncode:
                raise SystemExit('Existing local proxy did not pass HTTPS download check')
            TARGET.parent.mkdir(parents=True, exist_ok=True)
            TARGET.write_text(json.dumps({'https_proxy': 'http://127.0.0.1:7897'}) + '\n')
            TARGET.chmod(0o600)
            print('Configured existing local proxy for the Ollama process only; no Clash/DNS/system changes')
