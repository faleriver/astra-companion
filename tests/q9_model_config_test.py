"""Q9 identity/parameter contracts, preserving the complete G12 rollback schema."""
import copy
import json
from pathlib import Path
import sys

import pytest

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import model_runtime as runtime

@pytest.fixture
def gemma():
    return json.loads((ROOT/'tests/fixtures/q9/g12-local-model.json').read_text())

@pytest.fixture
def qwen(gemma):
    return gemma|{'model':runtime.TARGET,'display_name':'Qwen 3.5 9B（本地）',
        'source':'https://ollama.com/library/'+runtime.TARGET,'digest':'a'*64,
        'temperature':.7,'top_p':.8,'top_k':20,'min_p':0.,'presence_penalty':1.5,
        'repeat_penalty':1.,'keep_alive':1800,
        'rollback':{'model':runtime.PREVIOUS,'digest':gemma['digest'],'checkpoint':'.runtime/q9/checkpoint'}}

def test_complete_g12_schema_remains_valid_without_rewriting(gemma):
    before=copy.deepcopy(gemma)
    assert runtime.validate_runtime(gemma)==before
    assert not runtime.OPTIONAL_FIELDS.intersection(gemma)

def test_q9_native_options_and_bounded_30m(qwen):
    assert runtime.validate_runtime(qwen)['keep_alive']==1800
    for value in (-1,1801,True,'30m'):
        with pytest.raises(ValueError):runtime.validate_runtime(qwen|{'keep_alive':value})

@pytest.mark.parametrize('key',sorted(runtime.OPTIONAL_FIELDS))
def test_q9_requires_each_supported_sampling_field(qwen,key):
    del qwen[key]
    with pytest.raises(ValueError,match='Q9_SAMPLING_REQUIRED'):runtime.validate_runtime(qwen)

@pytest.mark.parametrize('change',[
    {'min_p':True},{'min_p':-1},{'presence_penalty':3},{'repeat_penalty':'1'},
    {'repetition_penalty':1.0},{'think':True},{'num_ctx':8192},
    {'rollback':{'model':'astra-qwen3:4b','digest':'b'*64,'checkpoint':'.runtime/g12/checkpoint'}}])
def test_q9_rejects_unsupported_or_unsafe_options(qwen,change):
    with pytest.raises(ValueError):runtime.validate_runtime(qwen|change)

@pytest.mark.parametrize('quant,thinking,expected',[
    ('Q4_K_M',{'values':[False,True]},True),
    ('Q4_0',{'values':[False,True]},False),
    ('Q4_K_M',{'values':[True]},False),('Q4_K_M',None,False)])
def test_official_identity_requires_qwen_quant_and_non_thinking_control(qwen,monkeypatch,quant,thinking,expected):
    calls=[]
    def api(path,body=None,**kwargs):
        calls.append(path)
        return {'/api/tags':{'models':[{'name':qwen['model'],'digest':qwen['digest']}]},
            '/api/show':{'details':{'quantization_level':quant},'capabilities':['completion','tools','thinking'],'thinking':thinking},
            '/api/version':{'version':'fixture'}}[path]
    monkeypatch.setattr(runtime,'api_request',api)
    assert runtime.verify_identity(qwen)['ok'] is expected
    assert all(path in ('/api/tags','/api/show','/api/version') for path in calls)
