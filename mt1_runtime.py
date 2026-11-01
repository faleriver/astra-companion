"""Trusted MT1 feature/mode settings, independent of the single locked model."""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import stat

ROOT = Path(__file__).resolve().parent
FLAGS = {'enabled','memory_enabled','thinking_enabled','deep_8k_qualified'}
FIELDS = {'schema_version','max_rounds','modes'} | FLAGS
MODE_FIELDS = {'think','num_ctx','num_predict','input_tokens','reserve_tokens',
               'memory_tokens','total_output_tokens','deadline_seconds'}
BASE = {
    'normal': {'think':False,'num_ctx':4096,'num_predict':768,'input_tokens':3072,
        'reserve_tokens':256,'memory_tokens':384,'total_output_tokens':2304,'deadline_seconds':600},
    'deep': {'think':True,'num_ctx':4096,'num_predict':2048,'input_tokens':1792,
        'reserve_tokens':256,'memory_tokens':256,'total_output_tokens':4096,'deadline_seconds':180},
    'summary': {'think':False,'num_ctx':4096,'num_predict':512,'input_tokens':3328,
        'reserve_tokens':256,'memory_tokens':0,'total_output_tokens':512,'deadline_seconds':180},
}
QUALIFIED_DEEP = {'think':True,'num_ctx':8192,'num_predict':4096,'input_tokens':3840,
    'reserve_tokens':256,'memory_tokens':512,'total_output_tokens':4096,'deadline_seconds':300}

def defaults():
    return {'schema_version':1,'enabled':True,'memory_enabled':True,'thinking_enabled':True,
            'deep_8k_qualified':False,'max_rounds':3,'modes':deepcopy(BASE)}

def validate_mt1(value):
    if not isinstance(value,dict) or set(value)!=FIELDS: raise ValueError('MT1_CONFIG_SCHEMA')
    if type(value['schema_version']) is not int or value['schema_version']!=1: raise ValueError('MT1_CONFIG_VERSION')
    if any(type(value[key]) is not bool for key in FLAGS): raise ValueError('MT1_FEATURE_FLAG')
    if type(value['max_rounds']) is not int or value['max_rounds']!=3: raise ValueError('MT1_ROUND_BOUND')
    if not isinstance(value['modes'],dict) or set(value['modes'])!=set(BASE): raise ValueError('MT1_MODE_SCHEMA')
    for name,profile in value['modes'].items():
        if not isinstance(profile,dict) or set(profile)!=MODE_FIELDS: raise ValueError('MT1_PROFILE_SCHEMA')
        if type(profile['think']) is not bool or any(type(profile[key]) is not int for key in MODE_FIELDS-{'think'}):
            raise ValueError('MT1_PROFILE_TYPE')
        expected = QUALIFIED_DEEP if name=='deep' and value['deep_8k_qualified'] else BASE[name]
        # Only a trusted, recorded deadline adjustment is variable; request data
        # never supplies these fields. 8K qualification stays capped at 300s.
        if any(profile[key]!=expected[key] for key in MODE_FIELDS-{'deadline_seconds'}):
            raise ValueError('MT1_PROFILE_BOUND')
        max_deadline=300 if name=='deep' else 600 if name=='normal' else 180
        if not 30<=profile['deadline_seconds']<=max_deadline: raise ValueError('MT1_DEADLINE_BOUND')
        if profile['input_tokens']+profile['num_predict']+profile['reserve_tokens']!=profile['num_ctx']:
            raise ValueError('MT1_TOTAL_BUDGET')
    return deepcopy(value)

def load_mt1(root:Path|None=None):
    path=(Path(root) if root is not None else ROOT)/'config/mt1.json'
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode&0o022 or info.st_size>32768:
            raise ValueError('MT1_CONFIG_PERMISSIONS')
        raw=os.read(fd,32769)
        if len(raw)>32768: raise ValueError('MT1_CONFIG_SIZE')
        value=validate_mt1(json.loads(raw))
    finally:os.close(fd)
    revision=hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    return value|{'profile_revision':revision}

def generation_profile(mode='normal',root:Path|None=None):
    if not isinstance(mode,str) or mode not in BASE: raise ValueError('MT1_INVALID_MODE')
    settings=load_mt1(root)
    if mode=='deep' and not (settings['enabled'] and settings['thinking_enabled']):
        raise ValueError('MT1_THINKING_DISABLED')
    if mode=='summary' and not (settings['enabled'] and settings['memory_enabled']):
        raise ValueError('MT1_MEMORY_DISABLED')
    result=deepcopy(settings['modes'][mode])
    if not (settings['enabled'] and settings['memory_enabled']):result['memory_tokens']=0
    return result|{'mode':mode,'profile_revision':settings['profile_revision'],'max_rounds':1 if mode=='summary' else settings['max_rounds']}
