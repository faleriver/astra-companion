"""G12 targeted backend checks. Transport is synthetic; no model is loaded."""
import asyncio
from datetime import datetime
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

BASE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE/'upstream/Open-LLM-VTuber'))
sys.path.insert(0,str(BASE))
import httpx
from model_runtime import load_runtime
from src.open_llm_vtuber.agent.stateless_llm import ollama_llm as native
from src.open_llm_vtuber.ac1_tool_policy import turn_policy,tool_allowed
from src.open_llm_vtuber.ac1_model_config import model_diagnostics
from src.open_llm_vtuber.mcpp.tool_executor import ToolExecutor

# Immutable G12 payload fixture, independent of the currently selected profile.
# This keeps the old safety assertions valid without treating them as Q9 quality.
CFG={**load_runtime(BASE),'model':'gemma4:12b-it-qat','display_name':'Gemma 4 12B QAT（fixture）',
     'source':'https://ollama.com/library/gemma4:12b-it-qat','digest':'a'*64,
     'num_ctx':4096,'num_predict':768,'temperature':1.0,'top_k':64,'top_p':0.95,'keep_alive':300,'think':False}
for optional in ('min_p','presence_penalty','repeat_penalty'):
    CFG.pop(optional,None)
NOW=datetime.fromisoformat('2026-11-01T19:00:00+08:00')
TOOLS=[{'type':'function','function':{'name':name,'parameters':{'type':'object','properties':{}}}} for name in ('system_snapshot','reminder_create','reminder_cancel','app_launch')]

class Lines(httpx.AsyncByteStream):
    def __init__(self,events,gate=None):self.events=events;self.gate=gate;self.closed=False;self.started=asyncio.Event()
    async def __aiter__(self):
        for item in self.events:
            yield json.dumps(item).encode()+b'\n'
        if self.gate is not None:
            self.started.set();await self.gate.wait()
    async def aclose(self):self.closed=True


def llm():
    with patch.object(native,'load_runtime',return_value=CFG):
        return native.OllamaLLM(CFG['model'],CFG['base_url'],temperature=0.1,keep_alive=-1)


async def run_native(events,tools=None,stream=None):
    captured=[];original=httpx.AsyncClient;source=stream or Lines(events)
    async def handle(request):
        captured.append({'url':str(request.url),'body':json.loads(request.content)})
        return httpx.Response(200,stream=source,headers={'content-type':'application/x-ndjson'})
    def factory(**kwargs):
        assert kwargs['trust_env'] is False
        return original(transport=httpx.MockTransport(handle),**kwargs)
    with patch.object(native.httpx,'AsyncClient',side_effect=factory):
        values=[x async for x in llm().chat_completion([{'role':'user','content':'这台电脑现在忙不忙？'}],system='fixture',tools=tools)]
    return values,captured,source


class G12Backend(unittest.TestCase):
    def test_actual_payload_is_controlled_not_constructor_or_tool_temperature(self):
        values,requests,_=asyncio.run(run_native([{'message':{'content':'fixture'}},{'done':True,'done_reason':'stop','eval_count':2}],TOOLS))
        payload=requests[0]['body']
        self.assertEqual(requests[0]['url'],CFG['chat_url'])
        self.assertEqual(payload['model'],CFG['model'])
        self.assertEqual(payload['options'],{k:CFG[k] for k in ('num_ctx','num_predict','temperature','top_k','top_p')})
        self.assertEqual(payload['options']['temperature'],1.0)
        self.assertEqual(payload['options']['num_predict'],768)
        self.assertEqual(payload['keep_alive'],300)
        self.assertIs(payload['think'],False)
        self.assertEqual([t['function']['name'] for t in payload['tools']],['system_snapshot'])
        stats=next(x for x in values if isinstance(x,dict));self.assertEqual(stats['request']['options'],payload['options'])
        self.assertEqual(stats['eval_count'],2)
    def test_complete_structured_arguments_only_after_done(self):
        events=[{'message':{'tool_calls':[{'function':{'index':0,'name':'system_snapshot','arguments':'{'}}]}},
                {'message':{'tool_calls':[{'function':{'index':0,'arguments':'}'}}]}}, {'done':True,'done_reason':'stop'}]
        values,_,_=asyncio.run(run_native(events,TOOLS))
        self.assertIsInstance(values[0],dict)
        self.assertIsInstance(values[1],list)
        self.assertEqual(json.loads(values[1][0].function.arguments),{})
    def test_length_cutoff_is_explicit_and_never_executes_buffered_call(self):
        events=[{'message':{'content':'未完','tool_calls':[{'function':{'name':'system_snapshot','arguments':{}}}]}},{'done':True,'done_reason':'length'}]
        values,_,_=asyncio.run(run_native(events,TOOLS))
        self.assertTrue(any(isinstance(v,str) and '达到输出上限' in v for v in values))
        self.assertFalse(any(isinstance(v,list) for v in values))
    def test_cancel_partial_tool_stream_closes_transport_without_call(self):
        async def verify():
            gate=asyncio.Event();source=Lines([{'message':{'tool_calls':[{'function':{'name':'reminder_create','arguments':'{"title":'}}]}}],gate)
            captured=[];original=httpx.AsyncClient
            async def handle(request):return httpx.Response(200,stream=source)
            def factory(**kw):return original(transport=httpx.MockTransport(handle),**kw)
            with patch.object(native.httpx,'AsyncClient',side_effect=factory):
                async def consume():
                    async for item in llm().chat_completion([{'role':'user','content':'fixture'}]):captured.append(item)
                task=asyncio.create_task(consume());await asyncio.wait_for(source.started.wait(),2);task.cancel()
                with self.assertRaises(asyncio.CancelledError):await task
            self.assertFalse(any(isinstance(v,list) for v in captured));self.assertTrue(source.closed)
        asyncio.run(verify())
    def test_plain_text_tool_markers_are_inert(self):
        from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
        async def completion(*args,**kw):yield '__API_NOT_SUPPORT_TOOLS__ <tool>{"name":"reminder_create"}</tool>'
        agent=object.__new__(BasicMemoryAgent);agent._llm=SimpleNamespace(chat_completion=completion);agent._system='fixture';agent._memory=[]
        executor=SimpleNamespace(execute_tools=AsyncMock());agent._tool_executor=executor
        async def verify():return [x async for x in agent._openai_tool_interaction_loop([{'role':'user','content':'fixture'}],[])]
        self.assertIn('<tool>',asyncio.run(verify())[0]);executor.execute_tools.assert_not_called()
    def test_pre_success_text_is_not_released_before_pending_approval(self):
        from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
        from src.open_llm_vtuber.mcpp.types import ToolCallObject
        async def completion(*args,**kw):
            yield '没问题，到点我会提醒你的。'
            yield [ToolCallObject.from_dict({'id':'fixture','index':0,'type':'function','function':{'name':'reminder_create','arguments':'{}'}})]
        async def execute(*args,**kw):
            yield {'type':'final_tool_results','results':[{'role':'tool','content':'待用户单次审批；动作尚未执行，不能报告成功。'}]}
        agent=object.__new__(BasicMemoryAgent);agent._llm=SimpleNamespace(chat_completion=completion);agent._system='fixture';agent._memory=[];agent._tool_executor=SimpleNamespace(execute_tools=execute)
        async def verify():return [x async for x in agent._openai_tool_interaction_loop([{'role':'user','content':'fixture'}],[TOOLS[1]])]
        output=''.join(x for x in asyncio.run(verify()) if isinstance(x,str))
        self.assertNotIn('到点我会提醒',output);self.assertIn('尚未执行',output)
    def test_existing_cancel_reminder_does_not_require_new_datetime(self):
        messages=[{'role':'user','content':'取消提醒 fixture-id'}]
        policy=turn_policy(messages,NOW)
        self.assertIsNone(policy['clarification']);self.assertEqual(policy['reminder_action'],'cancel')
        self.assertEqual([t['function']['name'] for t in native.relevant_tools(TOOLS,messages)],['reminder_cancel'])

    def test_busy_computer_synonym_selects_real_snapshot(self):
        self.assertEqual([t['function']['name'] for t in native.relevant_tools(TOOLS,[{'role':'user','content':'这台电脑现在忙不忙？'}])],['system_snapshot'])
    def test_evening_activity_is_reminder_proposal_with_local_aware_time(self):
        p=turn_policy([{'role':'user','content':'晚上八点叫我起来活动一下'}],NOW)
        self.assertEqual(p['reminder_at'],'2026-11-01T20:00:00+08:00');self.assertIsNone(p['clarification'])
    def test_passed_evening_does_not_silently_roll_to_tomorrow(self):
        p=turn_policy([{'role':'user','content':'晚上八点叫我起来活动一下'}],NOW.replace(hour=21))
        self.assertIsNone(p['reminder_at']);self.assertIn('明天',p['clarification'])
    def test_ambiguous_timezone_and_hour_require_clarification(self):
        for text in ['美国晚上八点提醒我','八点提醒我活动','下周晚上八点提醒我']:
            self.assertIsNotNone(turn_policy([{'role':'user','content':text}],NOW)['clarification'])
    def test_explicit_future_iso_and_complete_local_date_are_preserved(self):
        for text,expected in [('提醒我 2026-11-03T20:00:00+09:00 活动','2026-11-03T20:00:00+09:00'),('2026-11-03 20:00 提醒我活动','2026-11-03T20:00:00+08:00')]:
            p=turn_policy([{'role':'user','content':text}],NOW);self.assertEqual(p['reminder_at'],expected)
        past=turn_policy([{'role':'user','content':'提醒我2026-11-01T18:00:00+08:00活动'}],NOW)
        self.assertIn('过去',past['clarification'])
    def test_negation_filters_schema_and_hard_blocks_forged_side_effect(self):
        messages=[{'role':'user','content':'先别创建提醒，只聊怎么设计'}]
        self.assertNotIn('reminder_create',[t['function']['name'] for t in native.relevant_tools(TOOLS,messages)])
        client=SimpleNamespace(call_tool=AsyncMock());manager=SimpleNamespace(get_tool=lambda _:SimpleNamespace(related_server='astra-safe-tools'))
        executor=ToolExecutor(client,manager);executor.set_turn_policy([],turn_policy(messages,NOW))
        result=asyncio.run(executor.run_single_tool('reminder_create','fixture',{'notify_at':'2026-11-01T20:00:00+08:00'}))
        self.assertTrue(result[0]);client.call_tool.assert_not_awaited()
    def test_time_mismatch_and_unadvertised_tool_never_reach_core(self):
        p=turn_policy([{'role':'user','content':'晚上八点叫我活动'}],NOW)
        self.assertEqual(tool_allowed('reminder_create',{'notify_at':'2026-11-02T20:00:00+08:00'},p),(False,'REMINDER_TIME_MISMATCH'))
        client=SimpleNamespace(call_tool=AsyncMock());manager=SimpleNamespace(get_tool=lambda _:None)
        executor=ToolExecutor(client,manager);executor.set_turn_policy(['system_snapshot'],{})
        result=asyncio.run(executor.run_single_tool('app_launch','fixture',{'app_id':'fixture.desktop'}))
        self.assertTrue(result[0]);client.call_tool.assert_not_awaited()
    def test_budget_trims_whole_old_turn_keeps_current_tool_pair(self):
        messages=[{'role':'system','content':'approved-context'}, {'role':'user','content':'甲'*6000},{'role':'assistant','content':'甲'*6000},
          {'role':'user','content':'current'},{'role':'assistant','tool_calls':[{'id':'c','function':{'name':'system_snapshot','arguments':'{}'}}]},
          {'role':'tool','tool_call_id':'c','content':'fixture'}]
        result=native.bounded_messages(messages,'system',[],CFG)
        self.assertTrue(any(m.get('content')=='approved-context' for m in result))
        self.assertTrue(any(m.get('tool_call_id')=='c' and m.get('tool_name')=='system_snapshot' for m in result))
        self.assertFalse(any(m.get('content')=='甲'*6000 for m in result))
    def test_diagnostics_distinguish_selected_and_actual_loaded_without_inference(self):
        module=SimpleNamespace(load_runtime=lambda _:CFG,verify_identity=lambda _: {'ok':True,'runner_version':'fixture'},running_models=lambda:[{'name':'old-model','digest':'b'*64,'context_length':4096}])
        with patch('src.open_llm_vtuber.ac1_model_config.runtime_module',return_value=module):result=model_diagnostics(CFG['model'])
        self.assertEqual(result['selected_model'],CFG['model']);self.assertEqual(result['loaded_model'],'old-model')
        self.assertEqual(result['digest'],'a'*64);self.assertEqual(result['loaded_digest'],'b'*64);self.assertEqual(result['load_state'],'unloaded')

if __name__=='__main__':unittest.main(verbosity=2)
