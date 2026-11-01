#!/usr/bin/env python3
"""Restore pinned upstream source and the reviewed AC1 patches; never overwrite edits."""
from pathlib import Path
import json
import subprocess

ROOT = Path(__file__).resolve().parent.parent
SOURCES = [
    {'name': 'backend', 'url': 'https://github.com/Open-LLM-VTuber/Open-LLM-VTuber.git',
     'path': 'upstream/Open-LLM-VTuber', 'tag': 'v1.2.1',
     'base_commit': '3afa41014b4548a0842e9ee2f576f4b164b48886'},
    {'name': 'desktop', 'url': 'https://github.com/Open-LLM-VTuber/Open-LLM-VTuber-Web.git',
     'path': 'apps/desktop', 'tag': 'v1.2.1',
     'base_commit': '7a2e214c3f266c294541127520dab7fce46787e7'},
]

def git(path, *args, check=True, capture=False):
    return subprocess.run(['git', '-C', str(path), *args], check=check,
                          stdout=subprocess.PIPE if capture else None,
                          stderr=subprocess.PIPE if capture else None, text=True)

if __name__ == '__main__':
    for source in SOURCES:
        path = ROOT / source['path']
        patch = ROOT / 'patches' / f"{source['name']}.patch"
        if not patch.is_file(): raise SystemExit(f'Missing reviewed source patch: {patch}')
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(['git', 'clone', '--recursive', '--branch', source['tag'],
                            source['url'], str(path)], check=True)
        if not (path / '.git').exists(): raise SystemExit(f'Refusing non-repository path: {path}')
        base = git(path, 'rev-parse', source['tag'] + '^{commit}', capture=True).stdout.strip()
        if base != source['base_commit']: raise SystemExit('Upstream tag identity changed; review required')
        if git(path, 'apply', '--reverse', '--check', str(patch), check=False, capture=True).returncode == 0:
            print(f"{source['name']}: AC1 patch already present")
        elif git(path, 'apply', '--check', str(patch), check=False, capture=True).returncode == 0:
            head = git(path, 'rev-parse', 'HEAD', capture=True).stdout.strip()
            changes = git(path, 'status', '--porcelain', capture=True).stdout.strip()
            if head != source['base_commit'] or changes:
                raise SystemExit(f"{source['name']}: refusing to patch a different or edited baseline")
            git(path, 'apply', str(patch))
            print(f"{source['name']}: reviewed patch applied")
        else:
            raise SystemExit(f"{source['name']}: existing changes conflict with AC1 patch; left intact")
