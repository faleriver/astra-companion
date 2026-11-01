#!/usr/bin/env python3
"""Enroll the official local model once, then verify its full identity; never import weights."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from model_runtime import TARGET, load_runtime, api_request, require_identity

def atomic_json(path, value):
    temporary = path.with_suffix(path.suffix+'.tmp')
    with temporary.open('x') as stream:
        os.chmod(temporary,0o600)
        stream.write(json.dumps(value,ensure_ascii=False,indent=2)+'\n')
    temporary.replace(path)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--enroll',action='store_true',help='Pin a not-yet-enrolled official model; never overwrite an existing digest')
    args=parser.parse_args()
    cfg=load_runtime(ROOT)
    tags=api_request('/api/tags')['models']
    selected=next((m for m in tags if m.get('name')==cfg['model']),None)
    if selected is None:raise SystemExit('Official tag not installed; pull it with the project Ollama first')
    show=api_request('/api/show',{'model':cfg['model']})
    if cfg['digest'] is None:
        if cfg['model']!=TARGET:raise SystemExit('Only the requested Qwen target may be newly enrolled; rollback identities must already be pinned')
        if not args.enroll:raise SystemExit('Explicit --enroll required for first full-digest pin')
        cfg['digest']=selected['digest']
        require_identity(cfg)
        atomic_json(ROOT/'config/local-model.json',cfg)
    identity=require_identity(cfg)
    lock={
        'model':cfg['model'],'display_name':cfg['display_name'],'digest':cfg['digest'],
        'source':cfg['source'],'runner_version':identity['runner_version'],
        'details':show.get('details'),'capabilities':show.get('capabilities'),
        'thinking':show.get('thinking'),'official_parameters':show.get('parameters'),
        'renderer':show.get('renderer'),'parser':show.get('parser'),
        'package_bytes':selected.get('size'),
        'template_sha256':hashlib.sha256(show.get('template','').encode()).hexdigest(),
        'license_sha256':hashlib.sha256(show.get('license','').encode()).hexdigest(),
        'runtime':{k:cfg[k] for k in ('num_ctx','num_predict','num_predict_chat','num_predict_work','temperature','top_k','top_p','min_p','presence_penalty','repeat_penalty','keep_alive','think','flash_attention','kv_cache_type','max_loaded_models','num_parallel') if k in cfg},
        'rollback':cfg['rollback'],'verified_at':datetime.now(timezone.utc).isoformat(),
        'note':'Official tag and template retained in full; text-only AC1 input; no model alias or component stripping.'}
    atomic_json(ROOT/'docs/model-lock.json',lock)
    evidence=ROOT/'.runtime/q9'
    evidence.mkdir(mode=0o700,parents=True,exist_ok=True)
    atomic_json(evidence/('official-show-'+cfg['model'].replace(':','_')+'.json'),show)
    print(json.dumps(identity,ensure_ascii=False))

if __name__=='__main__':main()
