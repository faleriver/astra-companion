#!/usr/bin/env python3
"""Export reproducible upstream deltas without bundling third-party model assets."""
from pathlib import Path
import hashlib
import json
import subprocess

ROOT = Path(__file__).resolve().parent.parent
SOURCES = [('backend','upstream/Open-LLM-VTuber'), ('desktop','apps/desktop')]

if __name__ == '__main__':
    dest = ROOT / 'patches'; dest.mkdir(exist_ok=True)
    manifest = []
    for name, relative in SOURCES:
        path = ROOT / relative
        status = subprocess.check_output(['git','-C',str(path),'status','--porcelain'], text=True)
        if status.strip(): raise SystemExit(f'{name} has uncommitted changes; commit owned source first')
        delta = subprocess.check_output(['git','-C',str(path),'diff','--binary','v1.2.1','HEAD'])
        (dest / f'{name}.patch').write_bytes(delta)
        entry={'name':name,'path':relative,'upstream_tag':'v1.2.1',
               'base_commit':subprocess.check_output(['git','-C',str(path),'rev-parse','v1.2.1^{commit}'],text=True).strip(),
               'local_commit':subprocess.check_output(['git','-C',str(path),'rev-parse','HEAD'],text=True).strip(),
               'patch_sha256':hashlib.sha256(delta).hexdigest()}
        if name=='backend':
            entry['submodules']=subprocess.check_output(['git','-C',str(path),'submodule','status','--recursive'],text=True).strip()
            entry['mcp_seed_sha256']=hashlib.sha256((path/'mcp_servers.json').read_bytes()).hexdigest()
        manifest.append(entry)
    (ROOT/'docs/upstream-lock.json').write_text(json.dumps(manifest,indent=2)+'\n')
    print('Exported reviewed backend/desktop source patches and exact version manifest')
