#!/usr/bin/env python3
"""Render new-install paths while protecting any existing user configuration."""
from pathlib import Path
import hashlib
import json
import subprocess

ROOT = Path(__file__).resolve().parent.parent

def configure(root=ROOT):
    root=Path(root)
    backend=root/'upstream/Open-LLM-VTuber'
    conf=backend/'conf.yaml'; mcp=backend/'mcp_servers.json'
    command=[str(backend/'.venv/bin/python'),str(backend/'generate_ac1_config.py'),'--root',str(root)]
    # The source patch contains an example MCP launch file. Only a pristine,
    # checksum-identified seed on a first install may be replaced automatically.
    # An existing conf.yaml or edited MCP file always uses the generator's
    # non-overwriting mode, irrespective of general installation permission.
    if not conf.exists() and not conf.is_symlink() and mcp.is_file() and not mcp.is_symlink():
        lock=json.loads((root/'docs/upstream-lock.json').read_text())
        seed=next(row for row in lock if row['name']=='backend').get('mcp_seed_sha256')
        if seed and hashlib.sha256(mcp.read_bytes()).hexdigest()==seed:
            command.append('--force')
    subprocess.run(command,check=True)

if __name__=='__main__':configure()
