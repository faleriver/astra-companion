#!/usr/bin/env python3
"""Install an exact official Ollama release in ~/.local/opt; never touches drivers."""
from pathlib import Path
import hashlib
import json
import subprocess

ROOT = Path(__file__).resolve().parent.parent
VERSION = 'v0.40.13'
SHA256 = 'c9490e0f520be21271d969e6703f012268b1d39f8b70dd58854e5bfef7a75bb6'
URL = f'https://github.com/ollama/ollama/releases/download/{VERSION}/ollama-linux-amd64.tar.zst'
DEST = Path.home() / '.local/opt/ollama-ac1'
ARCHIVE = ROOT / '.runtime/downloads' / f'ollama-linux-amd64-{VERSION}.tar.zst'

if __name__ == '__main__':
    stamp = DEST / 'ac1-release.json'
    if stamp.exists() and json.loads(stamp.read_text()).get('sha256') == SHA256 and (DEST / 'bin/ollama').exists():
        print(f'Ollama {VERSION} already installed at {DEST}')
    else:
        subprocess.run(['python3', str(ROOT / 'scripts/download-file.py'), URL,
                        str(ARCHIVE), '--sha256', SHA256], check=True)
        names = subprocess.check_output(['tar', '--zstd', '-tf', str(ARCHIVE)], text=True).splitlines()
        for name in names:
            p = Path(name)
            if p.is_absolute() or '..' in p.parts or p.parts[0] not in ('bin', 'lib', '.'):
                raise SystemExit('Unexpected archive path')
        DEST.mkdir(parents=True, exist_ok=True)
        subprocess.run(['tar', '--zstd', '--extract', '--file', str(ARCHIVE),
                        '--no-same-owner', '--directory', str(DEST)], check=True)
        stamp.write_text(json.dumps({'version': VERSION, 'url': URL, 'sha256': SHA256}, indent=2) + '\n')
        print(f'Installed Ollama {VERSION} at {DEST}; system drivers unchanged')
