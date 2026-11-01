"""Only known presentation examples and snapshot model view are compacted."""
import asyncio
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

BASE=Path(__file__).resolve().parents[1];sys.path[:0]=[str(BASE),str(BASE/'upstream/Open-LLM-VTuber')]
from mt1_runtime import generation_profile
from src.open_llm_vtuber.ac1_generation import GenerationTurn,turn_scope
from src.open_llm_vtuber.ac1_presentation_prompt import expression_prompt
from src.open_llm_vtuber.ac1_snapshot_projection import snapshot_projection
from src.open_llm_vtuber.mcpp.tool_executor import ToolExecutor
from src.open_llm_vtuber.mcpp.types import ToolCallObject
from src.open_llm_vtuber.service_context import ServiceContext

SOURCE=(BASE/'upstream/Open-LLM-VTuber/prompts/utils/live2d_expression_prompt.txt').read_text()
SAMPLE={'ok':True,'error_code':None,'request_id':'fixture-core-receipt','data':{
 'cpu':{'percent':5.4,'sample_interval_seconds':.1,'sample_duration_seconds':.105,'logical':24},
 'memory':{'percent':56.4,'available':6938001408,'total':15919267840},
 'gpu':{'exit_code':0,'output':'NVIDIA fixture, 595.99.02, 8151, 6500, 1, 52\n','truncated':False,'timed_out':False},
 'disk':{'free':1234},'processes':[{'name':'fixture-process','pid':1}]}}

class MT1Projection(unittest.TestCase):
    def test_only_checksum_known_presentation_is_shortened_mapping_and_syntax_preserved(self):
        mapping='[joy], [neutral], [sadness],'
        short=expression_prompt(SOURCE,mapping,True)
        for label in ('[joy]','[neutral]','[sadness]'):self.assertIn(label,short)
        self.assertIn('方括号',short);self.assertLess(len(short),len(SOURCE))
        self.assertEqual(expression_prompt(SOURCE,mapping,False),SOURCE.replace('[<insert_emomap_keys>]',mapping))
        custom=SOURCE+'\nCustom user safety and personality instruction.'
        self.assertEqual(expression_prompt(custom,mapping,True),custom.replace('[<insert_emomap_keys>]',mapping))
    def test_persona_and_other_security_prompt_remain_exact(self):
        ctx=SimpleNamespace(system_config=SimpleNamespace(tool_prompts={'live2d_expression_prompt':'known','security_prompt':'security'}),live2d_model=SimpleNamespace(emo_str='[joy], [neutral],'))
        persona='ORIGINAL_PERSONA_PERMISSION_RULES'
        def load(name):return SOURCE if name=='known' else 'EXACT_OTHER_SECURITY_RULE'
        with patch('src.open_llm_vtuber.service_context.prompt_loader.load_util',side_effect=load),patch('src.open_llm_vtuber.ac1_generation.feature_status',return_value={'enabled':True}):
            actual=asyncio.run(ServiceContext.construct_system_prompt(ctx,persona))
        self.assertEqual(actual,persona+expression_prompt(SOURCE,ctx.live2d_model.emo_str,True)+'EXACT_OTHER_SECURITY_RULE')
    def test_projection_retains_receipt_facts_and_declares_omissions(self):
        projected=json.loads(snapshot_projection(json.dumps(SAMPLE)))
        self.assertIs(projected['ok'],True);self.assertIsNone(projected['error_code']);self.assertEqual(projected['request_id'],SAMPLE['request_id'])
        self.assertIn('processes',projected['omitted_fields']);self.assertIn('UI',projected['projection'])
        self.assertEqual(projected['data']['cpu_pct'],5.4);self.assertEqual(projected['data']['sample_s'],.105)
        self.assertEqual(projected['data']['memory']['available_B'],6938001408)
        self.assertEqual(projected['data']['gpu']['total_MiB'],8151);self.assertEqual(projected['data']['gpu']['used_MiB'],6500);self.assertEqual(projected['data']['gpu']['utilization_pct'],1)
    def test_error_or_unknown_shape_never_becomes_success(self):
        for value in ({'ok':False,'error_code':'DENIED'}, {'ok':True,'error_code':'DENIED'}, {'ok':True,'data':{}}):
            text=json.dumps(value);self.assertEqual(snapshot_projection(text),text)
        text=json.dumps(SAMPLE);self.assertEqual(snapshot_projection(text,is_error=True),text)
    def test_full_core_result_stays_in_ui_only_model_result_is_projected_and_pair_id_unchanged(self):
        async def verify():
            text=json.dumps(SAMPLE)
            client=SimpleNamespace(call_tool=AsyncMock(return_value={'content_items':[{'type':'text','text':text}]}))
            manager=SimpleNamespace(get_tool=lambda _:SimpleNamespace(related_server='astra-safe-tools'))
            executor=ToolExecutor(client,manager);executor.set_turn_policy(['system_snapshot'],{})
            call=ToolCallObject.from_dict({'id':'fixture-call','index':0,'type':'function','function':{'name':'system_snapshot','arguments':'{}'}})
            profile=generation_profile('deep',BASE);turn=GenerationTurn('fixture-request','fixture-session','deep',profile,3)
            with turn_scope(turn):updates=[x async for x in executor.execute_tools([call],caller_mode='OpenAI')]
            ui=next(x for x in updates if x.get('status')=='completed');self.assertEqual(ui['content'],text)
            result=updates[-1]['results'][0];self.assertEqual(result['tool_call_id'],'fixture-call')
            self.assertEqual(json.loads(result['content'])['request_id'],SAMPLE['request_id']);self.assertNotIn('fixture-process',result['content'])
        asyncio.run(verify())

if __name__=='__main__':unittest.main(verbosity=2)
