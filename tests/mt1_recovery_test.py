"""Feature-only recovery: no DB/source/model rollback, no unrelated processes."""
import copy
import importlib.util
import json
from pathlib import Path
import sys

import pytest

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import mt1_runtime

spec=importlib.util.spec_from_file_location('mt1_feature_cli',ROOT/'scripts/mt1-features.py')
features=importlib.util.module_from_spec(spec);spec.loader.exec_module(features)

@pytest.fixture
def installation(tmp_path):
    (tmp_path/'config').mkdir()
    profile=ROOT/'tests/fixtures/q9/g12-local-model.json'
    (tmp_path/'config/local-model.json').write_bytes(profile.read_bytes());(tmp_path/'config/local-model.json').chmod(0o600)
    (tmp_path/'config/mt1.json').write_text(json.dumps(mt1_runtime.defaults()));(tmp_path/'config/mt1.json').chmod(0o600)
    (tmp_path/'user.sqlite3').write_bytes(b'SYNTHETIC_CURRENT_DATA_WITH_DELETED_MEMORY_TOMBSTONE')
    (tmp_path/'source.py').write_text('CURRENT_COMPATIBLE_CODE')
    return tmp_path

class FakeIO:
    def __init__(self,root):
        self.root=root;self.commands=[];self.current={k:{'ready':True,'owned_process':True} for k in features.NAMES};self.external=set()
    def status(self):return copy.deepcopy(self.current)
    def external_listener(self,name):return name in self.external
    def verify_model(self,cfg):assert cfg['model']==features.MODEL
    def command(self,action,name):
        self.commands.append((action,name))
        if action=='stop':self.current[name]={'ready':False,'owned_process':False}
        else:
            # Starting services can read the valid disabled config but never any
            # synthetic DB/source backup. The fake models real launcher ownership.
            mt1_runtime.load_mt1(self.root)
            self.current[name]={'ready':True,'owned_process':True}

def test_dry_run_is_reversible_without_mutation(installation):
    path=installation/'config/mt1.json';before=path.read_bytes()
    result=features.plan(installation)
    assert result['ready'] and not any(result['after_flags'].values())
    assert path.read_bytes()==before
    assert not (installation/'.runtime').exists()

def test_apply_disables_only_features_preserves_db_model_source(installation):
    keep={p:p.read_bytes() for p in (installation/'config/local-model.json',installation/'user.sqlite3',installation/'source.py')}
    io=FakeIO(installation);result=features.apply(installation,io=io)
    assert result['ok'] and result['mode']=='applied'
    assert io.commands==[('stop',k) for k in reversed(features.NAMES)]+[('start',k) for k in features.NAMES]
    assert all(p.read_bytes()==raw for p,raw in keep.items())
    cfg=mt1_runtime.load_mt1(installation)
    assert cfg['enabled'] is False and cfg['memory_enabled'] is False and cfg['thinking_enabled'] is False
    assert Path(result['saved_previous_feature_config']).is_file()

@pytest.mark.parametrize('feature,kept', [('memory','thinking_enabled'),('thinking','memory_enabled')])
def test_independent_feature_close(installation,feature,kept):
    io=FakeIO(installation);features.apply(installation,feature=feature,io=io)
    cfg=mt1_runtime.load_mt1(installation)
    assert cfg[feature+'_enabled'] is False and cfg[kept] is True

def test_enable_memory_feature_does_not_edit_user_db(installation):
    io=FakeIO(installation);features.apply(installation,io=io);before=(installation/'user.sqlite3').read_bytes()
    features.apply(installation,'enable','memory',io=io)
    cfg=mt1_runtime.load_mt1(installation)
    assert cfg['enabled'] and cfg['memory_enabled'] and not cfg['thinking_enabled']
    assert (installation/'user.sqlite3').read_bytes()==before

def test_external_even_unhealthy_listener_refused_before_stop(installation):
    io=FakeIO(installation);io.current['backend']={'ready':False,'owned_process':False};io.external={'backend'}
    before=(installation/'config/mt1.json').read_bytes()
    with pytest.raises(features.FeatureError,match='EXTERNAL_SERVICE_PRESERVED'):features.apply(installation,io=io)
    assert not io.commands and (installation/'config/mt1.json').read_bytes()==before

@pytest.mark.parametrize('broken',[b'{broken-json',None])
def test_explicit_disable_all_repairs_only_flags(installation,broken):
    path=installation/'config/mt1.json'
    if broken is None:path.unlink()
    else:path.write_bytes(broken)
    before=(installation/'user.sqlite3').read_bytes()
    result=features.apply(installation,io=FakeIO(installation))
    assert result['repair_invalid_feature_config'] and not mt1_runtime.load_mt1(installation)['enabled']
    assert (installation/'user.sqlite3').read_bytes()==before

def test_corrupt_config_cannot_be_enabled(installation):
    (installation/'config/mt1.json').write_text('not json')
    with pytest.raises(features.FeatureError):features.plan(installation,'enable','all')

def test_feature_symlink_refused(installation):
    path=installation/'config/mt1.json';target=installation/'outside';path.rename(target);path.symlink_to(target)
    with pytest.raises(OSError):features.plan(installation)
