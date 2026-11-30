"""Trusted mode configuration boundaries, no network/model calls."""
import copy
import json
from pathlib import Path
import sys

import pytest

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import mt1_runtime as mt1

def save(root,value):
    path=root/'config/mt1.json';path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(value));path.chmod(0o600)
    return path

def test_starting_modes_share_one_total_budget():
    cfg=mt1.validate_mt1(mt1.defaults())
    for profile in cfg['modes'].values():
        assert profile['input_tokens']+profile['num_predict']+profile['reserve_tokens']==65536
    assert cfg['modes']['normal']['num_predict']==8192
    assert cfg['modes']['deep']['num_predict']==16384
    assert cfg['modes']['summary']['memory_tokens']==0
    assert cfg['max_rounds']==30

def test_flags_are_independent_and_revision_bound(tmp_path):
    cfg=mt1.defaults();save(tmp_path,cfg);old=mt1.load_mt1(tmp_path)['profile_revision']
    cfg['memory_enabled']=False;save(tmp_path,cfg)
    assert mt1.generation_profile('deep',tmp_path)['think'] is True
    assert mt1.generation_profile('deep',tmp_path)['memory_tokens']==0
    with pytest.raises(ValueError,match='MT1_MEMORY_DISABLED'):mt1.generation_profile('summary',tmp_path)
    assert mt1.load_mt1(tmp_path)['profile_revision']!=old
    cfg=mt1.defaults();cfg['thinking_enabled']=False;save(tmp_path,cfg)
    assert mt1.generation_profile('normal',tmp_path)['memory_tokens']==512
    assert mt1.generation_profile('summary',tmp_path)['think'] is False
    with pytest.raises(ValueError,match='MT1_THINKING_DISABLED'):mt1.generation_profile('deep',tmp_path)

def test_disabled_all_returns_only_ordinary_no_memory(tmp_path):
    cfg=mt1.defaults();cfg['enabled']=False;save(tmp_path,cfg)
    profile=mt1.generation_profile('normal',tmp_path)
    assert profile['think'] is False and profile['memory_tokens']==0
    assert profile['num_ctx']==65536 and profile['num_predict']==8192
    for mode in ('deep','summary'):
        with pytest.raises(ValueError):mt1.generation_profile(mode,tmp_path)

@pytest.mark.parametrize('change',[{'schema_version':True},{'enabled':'true'},{'max_rounds':31},{'max_rounds':0},{'url':'https://bad.invalid'},{'profile_revision':'forged'}])
def test_config_rejects_unknown_fields_and_coercion(change):
    with pytest.raises(ValueError):mt1.validate_mt1(mt1.defaults()|change)

@pytest.mark.parametrize('mode,key,value',[('normal','think',True),('deep','num_predict',768),('deep','num_ctx',16384),('summary','memory_tokens',256),('deep','deadline_seconds',1801),('normal','num_predict',True)])
def test_request_cannot_turn_into_arbitrary_profile(mode,key,value):
    cfg=mt1.defaults();cfg['modes'][mode][key]=value
    with pytest.raises(ValueError):mt1.validate_mt1(cfg)

def test_64k_profiles_are_bounded_and_exact(tmp_path):
    cfg=mt1.defaults();cfg['modes']['deep']=copy.deepcopy(mt1.QUALIFIED_DEEP)
    save(tmp_path,cfg)
    assert mt1.generation_profile('deep',tmp_path)['num_ctx']==65536
    assert mt1.generation_profile('normal',tmp_path)['num_ctx']==65536
    assert mt1.generation_profile('deep',tmp_path)['max_rounds']==30
    assert mt1.generation_profile('summary',tmp_path)['max_rounds']==1

def test_owner_file_and_no_symlink_boundary(tmp_path):
    path=save(tmp_path,mt1.defaults());path.chmod(0o666)
    with pytest.raises(ValueError):mt1.load_mt1(tmp_path)
    other=tmp_path/'original';path.rename(other);other.chmod(0o600);path.symlink_to(other)
    with pytest.raises(OSError):mt1.load_mt1(tmp_path)

def test_mode_not_options(tmp_path):
    save(tmp_path,mt1.defaults())
    for mode in ('Deep',{'mode':'deep','num_ctx':32768},None):
        with pytest.raises(ValueError,match='MT1_INVALID_MODE'):mt1.generation_profile(mode,tmp_path)
