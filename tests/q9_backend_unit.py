"""Q9 request-contract tests only; no real model request or loading."""
import asyncio
from datetime import datetime
import json
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

BASE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE));sys.path.insert(0,str(BASE/'upstream/Open-LLM-VTuber'))
import httpx
from model_runtime import load_runtime
from src.open_llm_vtuber.agent.stateless_llm import ollama_llm as native


def profile(model='qwen3.5:9b-q4_K_M'):
    cfg={**load_runtime(BASE),'model':model,'digest':'a'*64,'num_ctx':4096,'num_predict':768,
         'temperature':0.7,'top_p':0.8,'top_k':20,'min_p':0.0,'presence_penalty':1.5,
         'repeat_penalty':1.0,'keep_alive':300,'think':False}
    if model=='gemma4:12b-it-qat':
        cfg.update(temperature=1.0,top_p=0.95,top_k=64)
        for key in ('min_p','presence_penalty','repeat_penalty'):cfg.pop(key,None)
    return cfg


async def request_once(cfg,response_model=None):
    captured=[];original=httpx.AsyncClient
    async def handler(request):
        captured.append({'url':str(request.url),'body':json.loads(request.content)})
        rows=[{'model':response_model or cfg['model'],'message':{'content':'fixture'}},
              {'model':response_model or cfg['model'],'done':True,'done_reason':'stop','eval_count':1}]
        return httpx.Response(200,content='\n'.join(json.dumps(row) for row in rows)+'\n')
    def factory(**kwargs):
        assert kwargs['trust_env'] is False
        return original(transport=httpx.MockTransport(handler),**kwargs)
    with patch.object(native,'load_runtime',return_value=cfg),patch.object(native.httpx,'AsyncClient',side_effect=factory):
        llm=native.OllamaLLM(cfg['model'],cfg['base_url'],temperature=0.01,keep_alive=-1)
        output=[value async for value in llm.chat_completion([{'role':'user','content':'这台电脑忙不忙？'}],system='fixture')]
    return captured[0],output


class Q9Backend(unittest.TestCase):
    def test_actual_q9_request_maps_only_supported_sampler_fields(self):
        cfg=profile();request,output=asyncio.run(request_once(cfg))
        self.assertEqual(request['url'],'http://127.0.0.1:11434/api/chat')
        body=request['body'];self.assertEqual(body['model'],'qwen3.5:9b-q4_K_M')
        self.assertEqual(body['options'],{key:cfg[key] for key in ('num_ctx','num_predict','temperature','top_p','top_k','min_p','presence_penalty','repeat_penalty')})
        self.assertNotIn('repetition_penalty',body['options']);self.assertIs(body['think'],False)
        stats=next(item for item in output if isinstance(item,dict));self.assertEqual(stats['request']['options'],body['options'])
    def test_request_level_keepalive_honors_explicit_30minute_profile(self):
        cfg=profile();cfg['keep_alive']=1800
        request,_=asyncio.run(request_once(cfg));self.assertEqual(request['body']['keep_alive'],1800)
    def test_restored_gemma_profile_retains_its_original_sampler_without_qwen_extras(self):
        cfg=profile('gemma4:12b-it-qat');request,output=asyncio.run(request_once(cfg))
        self.assertEqual(request['body']['model'],'gemma4:12b-it-qat')
        self.assertEqual(request['body']['options'],{'num_ctx':4096,'num_predict':768,'temperature':1.0,'top_k':64,'top_p':0.95})
        self.assertEqual(next(item for item in output if isinstance(item,dict))['digest'],cfg['digest'])
    def test_wrong_response_identity_cannot_be_accepted_as_q9(self):
        with self.assertRaisesRegex(RuntimeError,'MODEL_RESPONSE_MISMATCH'):
            asyncio.run(request_once(profile(),response_model='gemma4:12b-it-qat'))

    def test_no_call_reminder_cannot_claim_submitted_or_successful(self):
        result,memory,executor=self.reminder_round('请在 2026-11-01T20:00:00+08:00 提醒我活动',
            '已提交待审批提案，没问题，到点我会提醒你。')
        self.assertIn('尚未提交',result);self.assertIn('尚未执行',result)
        self.assertNotIn('已提交',result);self.assertNotIn('到点我会',result)
        self.assertEqual(memory[0]['content'],result);executor.assert_not_called()

    def test_no_call_clear_reminder_uses_notice_without_text_success_detection(self):
        result,_,executor=self.reminder_round('请在 2026-11-01T20:00:00+08:00 提醒我活动','收到。')
        self.assertIn('需要结构化提醒提案',result);executor.assert_not_called()

    def test_no_call_notice_preserves_chat_denial_clarification_and_cancel(self):
        for prompt in ('你好，今天聊什么？','先别创建提醒，只聊怎么设计',
                       '八点提醒我活动','取消提醒 fixture-id'):
            with self.subTest(prompt=prompt):
                result,_,executor=self.reminder_round(prompt,'保留正常回答。')
                self.assertEqual(result,'保留正常回答。');executor.assert_not_called()

    def test_no_call_notice_requires_advertised_reminder_create(self):
        result,_,executor=self.reminder_round('请在 2026-11-01T20:00:00+08:00 提醒我活动',
            '原有无工具文本。',tools=[])
        self.assertEqual(result,'原有无工具文本。');executor.assert_not_called()

    @staticmethod
    def reminder_round(prompt,reply,tools=None):
        from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
        if tools is None:
            tools=[{'type':'function','function':{'name':'reminder_create','parameters':{'type':'object','properties':{}}}}]
        async def completion(*args,**kwargs):
            yield reply[:3];yield reply[3:]
        executor=AsyncMock()
        agent=object.__new__(BasicMemoryAgent);agent._memory=[];agent._system='fixture'
        agent._llm=SimpleNamespace(chat_completion=completion)
        agent._tool_executor=SimpleNamespace(execute_tools=executor)
        async def collect():
            return ''.join([item async for item in agent._openai_tool_interaction_loop([{'role':'user','content':prompt}],tools)])
        with patch('src.open_llm_vtuber.ac1_tool_policy.local_now',return_value=datetime.fromisoformat('2026-11-01T19:00:00+08:00')):
            result=asyncio.run(collect())
        return result,agent._memory,executor

if __name__=='__main__':unittest.main(verbosity=2)
