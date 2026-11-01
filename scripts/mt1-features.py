#!/usr/bin/env python3
"""Disable/re-enable MT1 flags only. Never restore a database, source or model."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys
import uuid

ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT))
from mt1_runtime import defaults,validate_mt1,load_mt1
from model_runtime import load_runtime,require_identity

MODEL='gemma4:12b-it-qat'
DIGEST='38044be4f923e5a55264ed7df4eaac2676651a905f735197c504045140c02bd3'
NAMES=('ollama','core','backend','desktop')

class FeatureError(Exception):pass

def digest(raw):return hashlib.sha256(raw).hexdigest()

def current_hash(path):
    try:return digest(private_read(path))
    except FileNotFoundError:return None

def private_read(path):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_size>32768:
            raise FeatureError('UNSAFE_FEATURE_FILE')
        raw=os.read(fd,32769)
        if len(raw)>32768:raise FeatureError('FEATURE_FILE_TOO_LARGE')
        return raw
    finally:os.close(fd)

def plan(root=ROOT,operation='disable',feature='all'):
    root=Path(root);path=root/'config/mt1.json'
    if operation not in ('disable','enable') or feature not in ('all','memory','thinking'):
        raise FeatureError('INVALID_FEATURE_OPERATION')
    model=load_runtime(root)
    if model['model']!=MODEL or model['digest']!=DIGEST:raise FeatureError('LOCKED_GEMMA_REQUIRED')
    try:raw=private_read(path)
    except FileNotFoundError:
        if operation!='disable' or feature!='all':raise FeatureError('MISSING_CONFIG_REQUIRES_DISABLE_ALL') from None
        raw=None
    repair=False
    try:
        if raw is None:raise ValueError('missing')
        cfg=validate_mt1(json.loads(raw))
    except (ValueError,TypeError):
        if operation!='disable' or feature!='all':raise FeatureError('INVALID_CONFIG_REQUIRES_DISABLE_ALL') from None
        cfg=defaults();repair=True
    after=json.loads(json.dumps(cfg))
    enabled=operation=='enable'
    if feature=='all':after.update(enabled=enabled,memory_enabled=enabled,thinking_enabled=enabled)
    else:
        after[feature+'_enabled']=enabled
        if enabled:after['enabled']=True
    validate_mt1(after)
    return {'ready':True,'mode':'dry-run','operation':operation,'feature':feature,
        'root':str(root.resolve()),'path':'config/mt1.json','before_sha256':digest(raw) if raw is not None else None,
        'before_flags':None if repair else {k:cfg[k] for k in ('enabled','memory_enabled','thinking_enabled')},
        'after_flags':{k:after[k] for k in ('enabled','memory_enabled','thinking_enabled')},
        'repair_invalid_feature_config':repair,'after_config':after,
        'model':MODEL,'digest':DIGEST,'normal_context':4096,
        'database_action':'untouched; user enable_memory and accepted records are preserved',
        'source_action':'no rollback; compatible MT1 code stays installed',
        'scope':'Only MT1 feature flags; enabling memory feature never enables the user memory setting'}

class LiveIO:
    def __init__(self,root):self.root=Path(root)
    def status(self):
        result=subprocess.run([sys.executable,str(self.root/'scripts/ac1.py'),'status'],capture_output=True,text=True,timeout=30)
        if result.returncode:raise FeatureError('LAUNCHER_STATUS_FAILED')
        return json.loads(result.stdout)
    def external_listener(self,name):
        if name in ('ollama','backend'):
            try:
                with socket.create_connection(('127.0.0.1',11434 if name=='ollama' else 12393),timeout=.3):return True
            except OSError:return False
        if name=='core':
            location=Path(os.environ.get('XDG_RUNTIME_DIR',f'/run/user/{os.getuid()}'))/'astra-companion/core.sock'
            try:
                with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as sock:sock.settimeout(.3);sock.connect(str(location));return True
            except OSError:return False
        return False
    def verify_model(self,cfg):require_identity(cfg)
    def command(self,action,name):
        result=subprocess.run([sys.executable,str(self.root/'scripts/ac1.py'),action,name],capture_output=True,timeout=150)
        if result.returncode:raise FeatureError('OWNED_LIFECYCLE_FAILED:'+action+':'+name)

def apply(root=ROOT,operation='disable',feature='all',*,io=None):
    root=Path(root);io=io or LiveIO(root);prepared=plan(root,operation,feature)
    status=io.status();owned=[]
    for name in NAMES:
        row=status.get(name,{})
        if row.get('owned_process'):owned.append(name)
        elif row.get('ready') or io.external_listener(name):raise FeatureError('EXTERNAL_SERVICE_PRESERVED:'+name)
    if status.get('ollama',{}).get('ready'):io.verify_model(load_runtime(root))
    if current_hash(root/'config/mt1.json')!=prepared['before_sha256']:
        raise FeatureError('FEATURE_FILE_CHANGED_BEFORE_STOP')
    for name in reversed(NAMES):
        if name in owned:io.command('stop',name)
    path=root/'config/mt1.json'
    if current_hash(path)!=prepared['before_sha256']:raise FeatureError('FEATURE_FILE_CHANGED_AFTER_STOP')
    before=private_read(path) if path.exists() else b'{"previous_feature_file_absent":true}\n'
    saved=root/'.runtime/mt1/feature-history';saved.mkdir(parents=True,exist_ok=True,mode=0o700);saved.chmod(0o700)
    backup=saved/(uuid.uuid4().hex+'.json');backup.write_bytes(before);backup.chmod(0o600)
    temporary=path.with_name('mt1.'+uuid.uuid4().hex+'.tmp')
    with temporary.open('x') as stream:
        os.chmod(temporary,0o600);stream.write(json.dumps(prepared['after_config'],ensure_ascii=False,indent=2)+'\n')
    temporary.replace(path)
    for name in NAMES:
        if name in owned:io.command('start',name)
    final=io.status()
    if any(not final.get(name,{}).get('owned_process') or not final.get(name,{}).get('ready') for name in owned):
        raise FeatureError('FEATURE_CHANGE_NOT_READY')
    current=load_runtime(root)
    if current['model']!=MODEL or current['digest']!=DIGEST:raise FeatureError('MODEL_CHANGED_DURING_FEATURE_OPERATION')
    return {k:v for k,v in prepared.items() if k!='after_config'}|{
        'mode':'applied','ok':True,'saved_previous_feature_config':str(backup),
        'restarted_owned_services':owned,'after_profile_revision':load_mt1(root)['profile_revision'],
        'note':'No database backup, model profile, source or permissions were restored. MT1 feature flags are separate from the user memory switch.'}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    group=parser.add_mutually_exclusive_group()
    group.add_argument('--disable',choices=('all','memory','thinking'))
    group.add_argument('--enable',choices=('all','memory','thinking'))
    parser.add_argument('--apply',action='store_true',help='Default is read-only dry-run')
    parser.add_argument('--dry-run',action='store_true')
    args=parser.parse_args()
    if args.apply and args.dry_run:parser.error('Choose --apply or --dry-run')
    operation='enable' if args.enable else 'disable';feature=args.enable or args.disable or 'all'
    try:
        result=apply(operation=operation,feature=feature) if args.apply else plan(operation=operation,feature=feature)
    except (FeatureError,OSError,ValueError,KeyError,TypeError,subprocess.TimeoutExpired) as error:
        result={'ok':False,'error_code':str(error) if isinstance(error,FeatureError) else type(error).__name__,
            'database_action':'untouched','source_action':'no historical rollback'}
    print(json.dumps(result,ensure_ascii=False,indent=2))
    return 0 if result.get('ok') or result.get('ready') else 2

if __name__=='__main__':raise SystemExit(main())
