"""Small trusted AC1 local model configuration; no model selection UI or loading."""
from __future__ import annotations
import json
import os
from pathlib import Path
import re
import stat
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent
TARGET = 'qwen3.5:9b-q4_K_M'
PREVIOUS = 'gemma4:12b-it-qat'
FALLBACK = 'astra-qwen3:4b'
API = 'http://127.0.0.1:11434'
FIELDS = {'schema_version','model','display_name','digest','source','base_url','chat_url',
          'num_ctx','num_predict','num_predict_chat','num_predict_work','temperature',
          'top_k','top_p','keep_alive','think','flash_attention','kv_cache_type',
          'max_loaded_models','num_parallel','no_cloud','rollback'}
OPTIONAL_FIELDS = {'min_p','presence_penalty','repeat_penalty'}

def validate_runtime(data):
    if not isinstance(data,dict) or not FIELDS.issubset(data) or set(data)-FIELDS-OPTIONAL_FIELDS:
        raise ValueError('MODEL_CONFIG_SCHEMA')
    cfg=dict(data)
    if cfg['schema_version']!=1 or isinstance(cfg['schema_version'],bool): raise ValueError('MODEL_CONFIG_VERSION')
    if cfg['model'] not in (TARGET,PREVIOUS,FALLBACK): raise ValueError('MODEL_NOT_ALLOWED')
    if cfg['base_url']!=API+'/v1' or cfg['chat_url']!=API+'/api/chat': raise ValueError('LOCAL_ENDPOINT_REQUIRED')
    expected_source='https://ollama.com/library/'+(cfg['model'] if cfg['model'] in (TARGET,PREVIOUS) else 'qwen3:4b-instruct-2507-q4_K_M')
    if cfg['source']!=expected_source: raise ValueError('MODEL_SOURCE_REQUIRED')
    if not isinstance(cfg['display_name'],str) or not 1<=len(cfg['display_name'])<=80: raise ValueError('MODEL_DISPLAY_NAME')
    if cfg['digest'] is not None and (not isinstance(cfg['digest'],str) or not re.fullmatch('[0-9a-f]{64}',cfg['digest'])):
        raise ValueError('MODEL_DIGEST_REQUIRED')
    bounds={'num_ctx':(4096,65536),'num_predict':(128,16384),'num_predict_chat':(128,16384),
            'num_predict_work':(384,16384),'top_k':(1,128),'keep_alive':(0,1800),
            'max_loaded_models':(1,1),'num_parallel':(1,1)}
    for key,(low,high) in bounds.items():
        value=cfg[key]
        if type(value) is not int or not low<=value<=high: raise ValueError('MODEL_PARAMETER_'+key.upper())
    for key,low,high in [('temperature',0,2),('top_p',0.01,1)]:
        if type(cfg[key]) not in (int,float) or not low<=cfg[key]<=high: raise ValueError('MODEL_PARAMETER_'+key.upper())
    if cfg['model']==TARGET and not OPTIONAL_FIELDS.issubset(cfg): raise ValueError('Q9_SAMPLING_REQUIRED')
    for key,low,high in [('min_p',0,1),('presence_penalty',0,2),('repeat_penalty',0,2)]:
        if key in cfg and (type(cfg[key]) not in (int,float) or not low<=cfg[key]<=high):
            raise ValueError('MODEL_PARAMETER_'+key.upper())
    if cfg['think'] is not False or cfg['no_cloud'] is not True: raise ValueError('LOCAL_NONTHINKING_REQUIRED')
    if cfg['flash_attention'] not in ('1','0','auto') or cfg['kv_cache_type'] not in ('q8_0','f16'):
        raise ValueError('MODEL_CACHE_SETTING')
    rollback=cfg['rollback']
    if (not isinstance(rollback,dict) or set(rollback)!={'model','digest','checkpoint'}
        or not isinstance(rollback['digest'],str)
        or not re.fullmatch('[0-9a-f]{64}',rollback['digest'])
        or (rollback['model'],rollback['checkpoint']) not in (
            (FALLBACK,'.runtime/g12/checkpoint'),(PREVIOUS,'.runtime/q9/checkpoint'))
        or (cfg['model']==TARGET and rollback['model']!=PREVIOUS)):
        raise ValueError('MODEL_ROLLBACK_CONFIG')
    return cfg

def load_runtime(root: Path|None=None):
    root=Path(root) if root is not None else ROOT
    path=root/'config/local-model.json'
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o022 or info.st_size>16384:
            raise ValueError('MODEL_CONFIG_PERMISSIONS')
        raw=os.read(fd,16385)
        if len(raw)>16384: raise ValueError('MODEL_CONFIG_SIZE')
        return validate_runtime(json.loads(raw))
    finally:os.close(fd)

def api_request(path,body=None,timeout=15):
    if path not in ('/api/tags','/api/show','/api/version','/api/ps'):
        raise ValueError('READ_ONLY_MODEL_DIAGNOSTIC')
    req=urllib.request.Request(API+path,data=json.dumps(body).encode() if body is not None else None,
                               headers={'Content-Type':'application/json'})
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req,timeout=timeout) as response:
        raw=response.read(2*1024*1024+1)
        if len(raw)>2*1024*1024: raise ValueError('MODEL_METADATA_TOO_LARGE')
        return json.loads(raw)

def verify_identity(cfg):
    cfg=validate_runtime(cfg)
    base={'ok':False,'error_code':None,'model':cfg['model'],'digest':cfg['digest']}
    if cfg['digest'] is None:return base|{'error_code':'MODEL_NOT_PREPARED'}
    try:
        tags=api_request('/api/tags')
        selected=next((m for m in tags.get('models',[]) if m.get('name')==cfg['model']),None)
        if selected is None:return base|{'error_code':'MODEL_NOT_INSTALLED'}
        if selected.get('digest')!=cfg['digest']:return base|{'error_code':'MODEL_DIGEST_MISMATCH','actual_digest':selected.get('digest')}
        show=api_request('/api/show',{'model':cfg['model']})
        capabilities=show.get('capabilities',[])
        if not {'completion','tools'}.issubset(capabilities):return base|{'error_code':'MODEL_TOOL_CAPABILITY_REQUIRED'}
        expected_quant={TARGET:'Q4_K_M',PREVIOUS:'Q4_0'}.get(cfg['model'])
        if expected_quant and show.get('details',{}).get('quantization_level')!=expected_quant:
            return base|{'error_code':'MODEL_QUANTIZATION_MISMATCH'}
        thinking=show.get('thinking')
        if cfg['model']==TARGET and (not isinstance(thinking,dict) or False not in thinking.get('values',[])):
            return base|{'error_code':'MODEL_THINK_CONTROL_REQUIRED'}
        return base|{'ok':True,'runner_version':api_request('/api/version').get('version'),
                     'details':show.get('details',{}),'capabilities':capabilities,'thinking':show.get('thinking')}
    except (OSError,ValueError,urllib.error.URLError,KeyError,TypeError):
        return base|{'error_code':'MODEL_DIAGNOSTIC_UNAVAILABLE'}

def require_identity(cfg):
    result=verify_identity(cfg)
    if not result['ok']:raise ValueError(result['error_code'])
    return result

def running_models():
    try:return api_request('/api/ps',timeout=3).get('models',[])
    except (OSError,ValueError,urllib.error.URLError):return []
