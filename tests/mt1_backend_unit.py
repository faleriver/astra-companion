"""MT1 deterministic protocol/limits/privacy tests. No real inference or user DB."""
import asyncio
from datetime import datetime
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

BASE = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(BASE), str(BASE/'upstream/Open-LLM-VTuber')]
import httpx
from model_runtime import load_runtime
from mt1_runtime import generation_profile
from src.open_llm_vtuber.ac1_generation import GenerationTurn, GenerationError, request_identity, turn_scope
from src.open_llm_vtuber.ac1_budget import fit_messages, estimate_tokens, BudgetError
from src.open_llm_vtuber.agent.stateless_llm import ollama_llm as native
from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
from src.open_llm_vtuber.ac1_transcript import selection

CFG = load_runtime(BASE)
SENTINEL = 'SYNTHETIC_THINKING_SENTINEL_DO_NOT_EXPORT'
TOOLS = [{'type':'function','function':{'name':'system_snapshot','parameters':{'type':'object','properties':{}}}}]

def turn(mode='normal'):
    p = generation_profile(mode, BASE)
    return GenerationTurn('fixture_request_'+mode, 'fixture-session', mode, p, p['max_rounds'])

class Wire(httpx.AsyncByteStream):
    def __init__(self, rows, *, split=False, gate=None, delay=0):
        raw = b'\n'+b''.join(json.dumps(x,ensure_ascii=False).encode()+b'\n' for x in rows)
        self.parts = [raw[i:i+7] for i in range(0,len(raw),7)] if split else [raw]
        self.closed=False;self.gate=gate;self.started=asyncio.Event();self.delay=delay
    async def __aiter__(self):
        if self.delay:await asyncio.sleep(self.delay)
        for chunk in self.parts:yield chunk
        if self.gate is not None:
            self.started.set();await self.gate.wait()
    async def aclose(self):self.closed=True

async def run(rows, mode='normal', *, instance=None, tools=None, messages=None, source=None):
    instance=instance or turn(mode);wire=source or Wire(rows,split=True)
    original=httpx.AsyncClient;captured=[];events=[]
    async def handler(request):
        captured.append(json.loads(request.content));return httpx.Response(200,stream=wire)
    def factory(**kw):
        assert kw['trust_env'] is False
        return original(transport=httpx.MockTransport(handler),**kw)
    async def send(payload):events.append(json.loads(payload))
    instance.sender=send
    with patch.object(native,'load_runtime',return_value=CFG),patch.object(native.httpx,'AsyncClient',side_effect=factory),turn_scope(instance):
        llm=native.OllamaLLM(CFG['model'],CFG['base_url'])
        output=[x async for x in llm.chat_completion(messages or [{'role':'user','content':'这台电脑忙不忙？'}],system='fixture',tools=tools)]
    return output,captured,events,wire,instance


class MT1Backend(unittest.TestCase):
    def test_native_context_rejection_is_explicit_budget_error_without_body(self):
        async def verify():
            original=httpx.AsyncClient
            async def handler(request):return httpx.Response(400,json={'error':SENTINEL+' input length exceeds maximum context length 4096'})
            def factory(**kw):return original(transport=httpx.MockTransport(handler),**kw)
            with patch.object(native,'load_runtime',return_value=CFG),patch.object(native.httpx,'AsyncClient',side_effect=factory),turn_scope(turn('deep')):
                llm=native.OllamaLLM(CFG['model'],CFG['base_url'])
                with self.assertRaisesRegex(GenerationError,'NATIVE_CONTEXT_BUDGET_REJECTED') as caught:
                    _=[x async for x in llm.chat_completion([{'role':'user','content':'fixture'}],system='fixture')]
                self.assertNotIn(SENTINEL,str(caught.exception))
        asyncio.run(verify())
    def test_normal_deep_summary_payloads_are_trusted_and_thinking_is_top_level(self):
        for mode,thinking,predict in [('normal',False,768),('deep',True,2048),('summary',False,512)]:
            with self.subTest(mode=mode):
                out,req,_,_,_=asyncio.run(run([{'message':{'content':'final'}},{'done':True,'done_reason':'stop','eval_count':2}],mode,tools=TOOLS))
                self.assertIs(req[0]['think'],thinking);self.assertEqual(req[0]['options']['num_predict'],predict)
                self.assertEqual(req[0]['options']['num_ctx'],4096);self.assertNotIn('think',req[0]['options'])
                self.assertEqual(req[0]['keep_alive'],300)
                self.assertIs(req[0]['truncate'],False);self.assertIs(req[0]['shift'],False)
                if mode=='summary':self.assertNotIn('tools',req[0])
    def test_multi_field_fragmented_ndjson_keeps_content_and_call_not_thought(self):
        rows=[{'message':{'thinking':SENTINEL,'content':'visible','tool_calls':[{'function':{'name':'system_snapshot','arguments':{}}}]},'done':True,'done_reason':'stop','eval_count':4}]
        output,_,events,wire,t=asyncio.run(run(rows,'deep',tools=TOOLS))
        self.assertIn('visible',output);self.assertTrue(any(isinstance(x,list) for x in output))
        self.assertNotIn(SENTINEL,json.dumps(output,default=str));self.assertNotIn(SENTINEL,json.dumps(events))
        self.assertEqual(t.round_thinking,SENTINEL);self.assertEqual([e['state'] for e in events],['thinking','answering','waiting_tool']);self.assertTrue(wire.closed)
        t.close();self.assertEqual(t.round_thinking,'')
    def test_normal_unexpected_thought_channel_fails_without_emitting_body(self):
        with self.assertRaisesRegex(GenerationError,'UNEXPECTED_THINKING_CHANNEL'):
            asyncio.run(run([{'message':{'thinking':SENTINEL,'content':'not released'},'done':True}]))
    def test_thinking_only_length_is_explicit_no_answer_and_no_tool_execution(self):
        out,_,_,_,t=asyncio.run(run([{'message':{'thinking':SENTINEL,'tool_calls':[{'function':{'name':'system_snapshot','arguments':{}}}]},'done':True,'done_reason':'length','eval_count':2048}],'deep',tools=TOOLS))
        self.assertIn('本次思考达到预算，尚未形成最终答案。',out)
        self.assertFalse(any(isinstance(x,list) for x in out));self.assertEqual(t.completion_state,'budget_exceeded');self.assertEqual(t.round_thinking,'')
        self.assertFalse(t.final_content_seen)
    def test_length_with_content_is_explicitly_incomplete(self):
        out,_,_,_,_=asyncio.run(run([{'message':{'content':'partial'},'done':True,'done_reason':'length','eval_count':768}]))
        self.assertTrue(any(isinstance(x,str) and '尚未完整' in x for x in out))
    def test_stop_without_content_or_call_is_failure(self):
        with self.assertRaisesRegex(GenerationError,'LOCAL_EMPTY_FINAL'):
            asyncio.run(run([{'done':True,'done_reason':'stop','eval_count':1}]))
    def test_raw_malformed_response_never_enters_exception(self):
        wire=Wire([]);wire.parts=[(SENTINEL+'{bad-json\n').encode()]
        with self.assertRaisesRegex(GenerationError,'LOCAL_PROTOCOL_OR_TRANSPORT_ERROR') as caught:
            asyncio.run(run([],'deep',source=wire))
        self.assertNotIn(SENTINEL,str(caught.exception));self.assertTrue(wire.closed)
    def test_actual_input_count_checks_estimator_limit(self):
        with self.assertRaisesRegex(GenerationError,'ACTUAL_INPUT_BUDGET_EXCEEDED'):
            asyncio.run(run([{'message':{'content':'visible'},'done':True,'done_reason':'stop','prompt_eval_count':4000,'eval_count':2}]))
    def test_current_question_is_never_silently_sliced(self):
        with self.assertRaises(BudgetError):fit_messages([{'role':'user','content':'汉'*6000}],'rules',[],generation_profile('deep',BASE))
    def test_estimation_labels_and_complete_old_turn_trimming(self):
        profile=generation_profile('normal',BASE)
        old='旧'*2500
        messages=[{'role':'user','content':old},{'role':'assistant','content':'old-final'},{'role':'user','content':'current'}]
        fitted,allocation=fit_messages(messages,'rules',[],profile)
        self.assertEqual(allocation['method'],'estimated-conservative-calibrated-v2');self.assertEqual(allocation['removed_old_turns'],1)
        self.assertEqual(allocation['input_tokens_estimated'],__import__('math').ceil(allocation['breakdown']['v1_total']*.6))
        self.assertEqual(fitted[-1]['content'],'current');self.assertNotIn(old,json.dumps(fitted))
        self.assertGreaterEqual(estimate_tokens('中文短词Go'),5)
    def test_same_turn_tool_thought_and_result_cannot_be_trimmed(self):
        messages=[{'role':'user','content':'current'},{'role':'assistant','thinking':SENTINEL,'tool_calls':[{'id':'c','function':{'name':'system_snapshot','arguments':'{}'}}]},
                  {'role':'tool','tool_call_id':'c','content':'资料'*3000}]
        with self.assertRaises(BudgetError):fit_messages(messages,'rules',TOOLS,generation_profile('deep',BASE))
    def test_round_and_total_output_bounds(self):
        async def verify():
            t=turn('normal')
            for _ in range(3):self.assertEqual(await t.next_call(),768);t.output_used+=768
            with self.assertRaisesRegex(GenerationError,'MODEL_ROUND_LIMIT'):await t.next_call()
            d=turn('deep');await d.next_call();d.output_used=4096
            with self.assertRaisesRegex(GenerationError,'GENERATION_BUDGET_EXCEEDED'):await d.next_call()
        asyncio.run(verify())
    def test_request_mode_and_arbitrary_options_rejected_and_identity_bound(self):
        for data in ({'type':'text-input','mode':'think'},{'type':'text-input','options':{}},{'type':'text-input','num_ctx':8192},{'type':'text-input','base_url':'http://example.invalid'}):
            with self.assertRaises(GenerationError):request_identity(data,'session')
        t=request_identity({'type':'text-input','mode':'deep','request_id':'fixture_123'},'bound-session')
        self.assertEqual(t.session_id,'bound-session');self.assertEqual(t.mode,'deep');self.assertEqual(len(t.identity()['profile_revision']),64)
    def test_cross_session_or_forged_summary_selection_rejected(self):
        context=SimpleNamespace(_ac1_transcript=[{'message_id':'own','role':'assistant','content':'unverified'}])
        with self.assertRaisesRegex(GenerationError,'TRANSCRIPT_SELECTION_EXPIRED'):selection(context,['other-session'])
        with self.assertRaisesRegex(GenerationError,'USER_MESSAGE_REQUIRED'):selection(context,['own'],user_only=True)
    def test_revision_change_stops_before_next_model_call(self):
        async def verify():
            t=turn();t.memory_revision=3
            async def revision():return 4
            t.revision_checker=revision
            with self.assertRaisesRegex(GenerationError,'MEMORY_REVISION_CHANGED'):await t.next_call()
            self.assertEqual(t.rounds,0)
        asyncio.run(verify())
    def test_continuous_thought_cannot_extend_total_deadline(self):
        async def verify():
            t=turn('deep');t.profile={**t.profile,'deadline_seconds':0.03}
            gate=asyncio.Event();wire=Wire([{'message':{'thinking':SENTINEL}}],gate=gate)
            with self.assertRaisesRegex(GenerationError,'GENERATION_TIMEOUT'):await run([],'deep',instance=t,source=wire)
            self.assertEqual(t.round_thinking,'');self.assertTrue(wire.closed)
        asyncio.run(verify())
    def test_interactive_chat_stream_survives_the_old_deadline_and_remains_cancellable(self):
        async def verify(mode):
            active = request_identity({'type': 'text-input', 'mode': mode}, 'fixture-session')
            active.started -= 3600
            wire = Wire([{'message': {'content': 'answer'}, 'done': True, 'done_reason': 'stop'}])
            original = httpx.AsyncClient

            async def handler(request):
                return httpx.Response(200, stream=wire)

            def factory(**options):
                self.assertIsNone(options['timeout'].read)
                self.assertEqual(options['timeout'].connect, 5)
                return original(transport=httpx.MockTransport(handler), **options)

            with patch.object(native, 'load_runtime', return_value=CFG), patch.object(native.httpx, 'AsyncClient', side_effect=factory), turn_scope(active):
                llm = native.OllamaLLM(CFG['model'], CFG['base_url'])
                messages = [{'role': 'user', 'content': 'fixture'}]
                self.assertIn('answer', [part async for part in llm.chat_completion(messages)])
            active.close()
            with self.assertRaisesRegex(GenerationError, 'REQUEST_CANCELLED'):
                await active.ensure_current()

        for mode in ('normal', 'deep'):
            with self.subTest(mode=mode):
                asyncio.run(verify(mode))
    def test_cancel_during_thought_closes_upstream_and_erases_temporary_buffer(self):
        async def verify():
            t=turn('deep');wire=Wire([{'message':{'thinking':SENTINEL}}],gate=asyncio.Event())
            task=asyncio.create_task(run([],'deep',instance=t,source=wire));await wire.started.wait();task.cancel()
            with self.assertRaises(asyncio.CancelledError):await task
            self.assertTrue(wire.closed);self.assertEqual(t.round_thinking,'')
        asyncio.run(verify())
    def test_cold_delay_before_first_chunk_is_allowed(self):
        wire=Wire([{'message':{'content':'answer'},'done':True,'done_reason':'stop','eval_count':1}],delay=.04)
        output,_,_,_,_=asyncio.run(run([],source=wire));self.assertIn('answer',output)
    def test_same_user_tool_round_resends_native_thought_but_history_and_next_turn_do_not(self):
        async def verify():
            captured=[];original=httpx.AsyncClient;counter=0
            async def handler(request):
                nonlocal counter
                captured.append(json.loads(request.content));counter+=1
                rows=[{'message':{'thinking':SENTINEL,'content':'untrusted preamble','tool_calls':[{'function':{'name':'system_snapshot','arguments':{}}}]},'done':True,'done_reason':'stop','eval_count':4}] if counter==1 else [{'message':{'content':'final'},'done':True,'done_reason':'stop','eval_count':2}]
                return httpx.Response(200,stream=Wire(rows))
            def factory(**kw):return original(transport=httpx.MockTransport(handler),**kw)
            async def execute(*args,**kwargs):yield {'type':'final_tool_results','results':[{'role':'tool','tool_call_id':args[0][0].id,'content':'verified fixture'}]}
            agent=object.__new__(BasicMemoryAgent);agent._memory=[];agent._system='fixture';agent._tool_executor=SimpleNamespace(execute_tools=execute)
            t=turn('deep')
            with patch.object(native,'load_runtime',return_value=CFG),patch.object(native.httpx,'AsyncClient',side_effect=factory),turn_scope(t):
                agent._llm=native.OllamaLLM(CFG['model'],CFG['base_url'])
                out=[x async for x in agent._openai_tool_interaction_loop([{'role':'user','content':'电脑忙不忙'}],TOOLS)]
            self.assertEqual(next(x for x in captured[1]['messages'] if x.get('thinking'))['thinking'],SENTINEL)
            self.assertNotIn(SENTINEL,json.dumps(out));self.assertNotIn(SENTINEL,json.dumps(agent._memory));self.assertEqual(t.round_thinking,'')
            next_turn=turn('deep')
            with patch.object(native,'load_runtime',return_value=CFG),patch.object(native.httpx,'AsyncClient',side_effect=factory),turn_scope(next_turn):
                _=[x async for x in agent._openai_tool_interaction_loop([*agent._memory,{'role':'user','content':'next'}],[])]
            self.assertNotIn(SENTINEL,json.dumps(captured[2]['messages']))
        asyncio.run(verify())

if __name__=='__main__':unittest.main(verbosity=2)
