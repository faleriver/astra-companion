#!/usr/bin/env python3
"""Fetch the two explicitly selected offline speech models, without system changes."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import hashlib
import json
import os
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / '.runtime' / 'downloads'
DATA = Path(os.environ.get('XDG_DATA_HOME', str(Path.home() / '.local/share'))) / 'astra-companion' / 'models'
ASSETS = [
    ('asr-models', 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17',
     '7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e'),
    ('tts-models', 'vits-piper-zh_CN-huayan-medium', None),
]

def fetch(asset):
    category, name, expected = asset
    CACHE.mkdir(parents=True, exist_ok=True)
    DATA.mkdir(parents=True, exist_ok=True)
    os.chmod(DATA.parent, 0o700)
    url = f'https://github.com/k2-fsa/sherpa-onnx/releases/download/{category}/{name}.tar.bz2'
    archive = CACHE / f'{name}.tar.bz2'
    if not (DATA / name).is_dir():
        cmd = ['python3', str(ROOT / 'scripts/download-file.py'), url, str(archive)]
        if expected: cmd += ['--sha256', expected]
        subprocess.run(cmd, check=True)
        digest = hashlib.file_digest(archive.open('rb'), 'sha256').hexdigest()
        if expected and digest != expected:
            raise RuntimeError(f'Checksum mismatch for {name}')
        with tarfile.open(archive) as tar:
            for member in tar.getmembers():
                p = Path(member.name)
                if p.is_absolute() or '..' in p.parts or member.issym() or member.islnk():
                    raise RuntimeError('Unsafe model archive')
            tar.extractall(DATA, filter='data')
    else:
        digest = hashlib.file_digest(archive.open('rb'), 'sha256').hexdigest() if archive.exists() else None
    result = {'name': name, 'url': url, 'sha256': digest,
              'upstream_sha256_available': bool(expected), 'path': str(DATA / name)}
    print(json.dumps(result), flush=True)
    return result

if __name__ == '__main__':
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(fetch, ASSETS))
    (ROOT / 'docs' / 'voice-assets.json').write_text(json.dumps(results, indent=2) + '\n')
