"""Single trusted config and launch-boundary regressions, without inference."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import sys

import pytest

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import model_runtime as runtime

@pytest.fixture
def config():
    return runtime.load_runtime(ROOT)

@pytest.mark.parametrize('changes',[
    {'model':'unknown:latest'}, {'base_url':'https://cloud.invalid/v1'},
    {'chat_url':'http://127.0.0.1:1234/api/chat'}, {'digest':'short'},
    {'num_ctx':131072}, {'num_ctx':2048}, {'num_parallel':2}, {'max_loaded_models':2},
    {'think':True}, {'no_cloud':False}, {'num_predict':True}])
def test_reject_invalid_config(config,changes):
    with pytest.raises(ValueError):runtime.validate_runtime(config|changes)

def test_unprepared_and_mismatch_fail_without_loading(config,monkeypatch):
    monkeypatch.setattr(runtime,'api_request',lambda *args,**kw:pytest.fail('unprepared must be offline'))
    assert runtime.verify_identity(config|{'digest':None})['error_code']=='MODEL_NOT_PREPARED'
    calls=[]
    def fake(path,*args,**kw):
        calls.append(path);return {'models':[{'name':config['model'],'digest':'b'*64}]}
    monkeypatch.setattr(runtime,'api_request',fake)
    assert runtime.verify_identity(config|{'digest':'a'*64})['error_code']=='MODEL_DIGEST_MISMATCH'
    assert calls==['/api/tags']

def test_config_symlink_and_writable_file_denied(config,tmp_path):
    (tmp_path/'config').mkdir();file=tmp_path/'config/local-model.json'
    file.write_text(json.dumps(config));file.chmod(0o666)
    with pytest.raises(ValueError):runtime.load_runtime(tmp_path)
    file.unlink();file.symlink_to(ROOT/'config/local-model.json')
    with pytest.raises(OSError):runtime.load_runtime(tmp_path)

def test_llm_environment_not_limited_by_cpu_speech(config,monkeypatch):
    spec=importlib.util.spec_from_file_location('g12_launcher',ROOT/'scripts/ac1.py')
    launcher=importlib.util.module_from_spec(spec);spec.loader.exec_module(launcher)
    monkeypatch.setenv('OMP_NUM_THREADS','2');monkeypatch.setenv('MKL_NUM_THREADS','2')
    env=launcher.environment('ollama')
    assert 'OMP_NUM_THREADS' not in env and 'MKL_NUM_THREADS' not in env
    assert env['OLLAMA_NUM_PARALLEL']=='1' and env['OLLAMA_MAX_LOADED_MODELS']=='1'
    assert env['OLLAMA_KEEP_ALIVE']==str(config['keep_alive'])+'s'
    assert launcher.environment('backend')['OMP_NUM_THREADS']=='2'
