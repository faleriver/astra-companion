"""MT1 authoritative selection and cancellation integration with synthetic I/O."""
import asyncio
import hashlib
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

BASE=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(BASE),str(BASE/'upstream/Open-LLM-VTuber')]
from mt1_runtime import generation_profile
from src.open_llm_vtuber.ac1_generation import GenerationTurn, current_turn, turn_scope
from src.open_llm_vtuber.conversations import single_conversation as single
from src.open_llm_vtuber import ac1_transcript as transcript
from src.open_llm_vtuber.websocket_handler import WebSocketHandler

def make_turn(mode='normal'):
    p=generation_profile(mode,BASE)
    return GenerationTurn('fixture_request_'+mode,'fixture-session',mode,p,p['max_rounds'])

class FakeMemory:
    calls=[];gate=None;started=None
    async def revision(self):return 7
    async def request(self,method,path,payload=None):
        self.calls.append((path,payload))
        if path.endswith('/source'):return {'ticket_id':'fixture-ticket','memory_revision':7}
        if path.endswith('/draft'):
            if self.started:self.started.set()
            if self.gate:await self.gate.wait()
            return {'proposal_id':'fixture-proposal','content':payload['content'],'content_hash':hashlib.sha256(payload['content'].encode()).hexdigest(),'version':1}
        return {}

class MT1State(unittest.TestCase):
    def test_legacy_playback_ack_without_turn_remains_compatible(self):
        from src.open_llm_vtuber.conversations.conversation_utils import finalize_conversation_turn
        from src.open_llm_vtuber.conversations.tts_manager import TTSTaskManager
        from src.open_llm_vtuber.message_handler import message_handler
        async def verify():
            manager=TTSTaskManager();manager.task_list=[asyncio.create_task(asyncio.sleep(0))]
            async def send(serial):
                if json.loads(serial)['type']=='backend-synth-complete':message_handler.handle_message('ack-legacy',{'type':'frontend-playback-complete'})
            await asyncio.wait_for(finalize_conversation_turn(manager,send,'ack-legacy'),.5)
        asyncio.run(verify())
    def test_immediate_playback_ack_is_registered_and_bound_before_complete_notice(self):
        from src.open_llm_vtuber.conversations.conversation_utils import finalize_conversation_turn
        from src.open_llm_vtuber.conversations.tts_manager import TTSTaskManager
        from src.open_llm_vtuber.message_handler import message_handler
        async def verify():
            t=make_turn();manager=TTSTaskManager();manager.task_list=[asyncio.create_task(asyncio.sleep(0))];events=[]
            async def send(serial):
                event=json.loads(serial);events.append(event)
                if event['type']=='backend-synth-complete':message_handler.handle_message('ack-fixture',{'type':'frontend-playback-complete','request_id':t.request_id})
            with turn_scope(t):await asyncio.wait_for(finalize_conversation_turn(manager,send,'ack-fixture'),.5)
            self.assertEqual(sum(x['type']=='backend-synth-complete' for x in events),1)
        asyncio.run(verify())
    def test_old_or_missing_ack_cannot_release_new_turn(self):
        from src.open_llm_vtuber.conversations.conversation_utils import finalize_conversation_turn
        from src.open_llm_vtuber.conversations.tts_manager import TTSTaskManager
        from src.open_llm_vtuber.message_handler import message_handler
        async def verify():
            t=make_turn();manager=TTSTaskManager();manager.task_list=[asyncio.create_task(asyncio.sleep(0))];notified=asyncio.Event()
            async def send(serial):
                if json.loads(serial)['type']=='backend-synth-complete':
                    message_handler.handle_message('ack-new',{'type':'frontend-playback-complete','request_id':'old_request'})
                    message_handler.handle_message('ack-new',{'type':'frontend-playback-complete'})
                    notified.set()
            with turn_scope(t):
                task=asyncio.create_task(finalize_conversation_turn(manager,send,'ack-new'))
                await notified.wait();await asyncio.sleep(.01);self.assertFalse(task.done())
                message_handler.handle_message('ack-new',{'type':'frontend-playback-complete','request_id':t.request_id})
                await asyncio.wait_for(task,.5)
        asyncio.run(verify())
    def test_new_chat_clears_authoritative_ids_and_history(self):
        async def verify():
            handler=object.__new__(WebSocketHandler);handler.current_conversation_tasks={};handler.current_turns={}
            context=SimpleNamespace(_ac1_transcript=[{'message_id':'old-id','role':'user','content':'old','source_kind':'user_statement'}],agent_engine=SimpleNamespace(_memory=[{'role':'user','content':'old'}]))
            handler.client_contexts={'fixture':context};ws=SimpleNamespace(send_json=AsyncMock())
            await handler._reset_current_transcript(ws,'fixture')
            self.assertEqual(context._ac1_transcript,[]);self.assertEqual(context.agent_engine._memory,[])
            with self.assertRaisesRegex(Exception,'TRANSCRIPT_SELECTION_EXPIRED'):transcript.selection(context,['old-id'])
            self.assertEqual(ws.send_json.await_args_list[0].args[0]['type'],'transcript-reset')
            self.assertEqual(ws.send_json.await_args_list[-1].args[0]['type'],'session-memory-settings')
        asyncio.run(verify())
    def test_initial_ws_status_has_trusted_mt1_features(self):
        async def verify():
            handler=object.__new__(WebSocketHandler);handler.send_group_update=AsyncMock();events=[]
            async def send(serial):events.append(json.loads(serial))
            context=SimpleNamespace(live2d_model=SimpleNamespace(model_info={}),character_config=SimpleNamespace(conf_name='fixture',conf_uid='fixture'),asr_engine=None,tts_engine=SimpleNamespace(disabled=True))
            await handler._send_initial_messages(SimpleNamespace(send_text=send),'fixture',context)
            status=next(x for x in events if x['type']=='ac1-status')
            for key in ('enabled','memory_enabled','thinking_enabled'):self.assertIs(type(status['mt1'][key]),bool)
            self.assertEqual(len(status['mt1']['profile_revision']),64)
            self.assertEqual(status,json.loads((BASE/'tests/mt1_backend_reject_envelopes.json').read_text())['initial_status'])
        asyncio.run(verify())
    def test_secret_or_thought_selection_is_rejected_before_source_or_model(self):
        for content in ('password=synthetic123','api_key: synthetic-secret','Cookie: synthetic=value','OTP 123456','<think>synthetic thought</think>'):
            with self.subTest(content=content):
                context=SimpleNamespace(_ac1_transcript=[{'message_id':'x','role':'user','content':content,'source_kind':'user_statement'}])
                with self.assertRaises(Exception):transcript.selection(context,['x'])
    def test_mixed_restricted_scope_summary_is_rejected_without_core_call(self):
        async def verify():
            FakeMemory.calls=[]
            selected=[{'message_id':'a','source_kind':'assistant_final_unverified','dependency_scopes':[{'kind':'project','id':'one'}]},
                      {'message_id':'b','source_kind':'assistant_final_unverified','dependency_scopes':[{'kind':'topic','id':'two'}]}]
            with patch.object(transcript,'MemoryClient',FakeMemory):
                with self.assertRaisesRegex(Exception,'SUMMARY_MIXED_RESTRICTED_SCOPES'):await transcript.source_ticket(make_turn('summary'),selected,'chat_summary')
            self.assertEqual(FakeMemory.calls,[])
        asyncio.run(verify())
    def test_repeated_stop_still_reaps_native_tts_file_before_cancellation_finishes(self):
        from src.open_llm_vtuber.conversations.tts_manager import TTSTaskManager
        async def verify():
            started=asyncio.Event();gate=asyncio.Event();removed=[]
            async def generate(**kw):started.set();await gate.wait();return '/synthetic/private.wav'
            engine=SimpleNamespace(async_generate_audio=generate,remove_file=removed.append)
            manager=TTSTaskManager();task=asyncio.create_task(manager._generate_audio(engine,'synthetic-final-only'))
            await started.wait();task.cancel();await asyncio.sleep(0);task.cancel();await asyncio.sleep(0)
            self.assertFalse(task.done());gate.set()
            with self.assertRaises(asyncio.CancelledError):await task
            self.assertEqual(removed,['/synthetic/private.wav'])
        asyncio.run(verify())
    def test_completed_only_after_native_body_cleanup_and_reservation_release(self):
        async def verify():
            t=make_turn();closed=False;observed=[]
            async def body(*a,**kw):
                nonlocal closed
                try:return 'final'
                finally:await asyncio.sleep(.01);closed=True
            async def send(data):
                event=json.loads(data)
                if event.get('state')=='completed':observed.append((closed,t.active))
            context=SimpleNamespace(agent_engine=SimpleNamespace(_memory=[]))
            with patch.object(single,'_process_single_conversation',side_effect=body):
                await single.process_single_conversation(context,send,'fixture','input',metadata={'_mt1_turn':t})
            self.assertEqual(observed,[(True,False)])
        asyncio.run(verify())
    def test_revision_change_cancels_body_clears_history_then_allows_normal_request(self):
        async def verify():
            t=make_turn('deep');t.memory_revision=6;closed=False;events=[]
            async def revision():return 7
            t.revision_checker=revision
            async def body(*a,**kw):
                nonlocal closed
                try:await asyncio.Event().wait()
                finally:closed=True
            async def send(data):
                event=json.loads(data);events.append(event)
                if event.get('state')=='cancelled':self.assertTrue(closed);self.assertFalse(t.active)
            context=SimpleNamespace(agent_engine=SimpleNamespace(_memory=[{'role':'assistant','content':'old recalled fixture'}]))
            with patch.object(single,'_process_single_conversation',side_effect=body):
                await single.process_single_conversation(context,send,'fixture','input',metadata={'_mt1_turn':t})
            self.assertEqual(context.agent_engine._memory,[])
            self.assertTrue(any(e['type']=='memory-invalidated' for e in events))
            n=make_turn();context.agent_engine._memory=[]
            async def new(*a,**kw):return 'new'
            with patch.object(single,'_process_single_conversation',side_effect=new):
                result=await single.process_single_conversation(context,send,'fixture','new',metadata={'_mt1_turn':n})
            self.assertEqual(result,'new');self.assertFalse(n.active)
        asyncio.run(verify())
    def test_cancel_waits_for_body_reaping_before_terminal(self):
        async def verify():
            t=make_turn('deep');started=asyncio.Event();reaped=False;events=[]
            async def body(*a,**kw):
                nonlocal reaped
                try:started.set();await asyncio.Event().wait()
                finally:await asyncio.sleep(.02);reaped=True
            async def send(data):
                event=json.loads(data);events.append(event)
                if event.get('state')=='cancelled':self.assertTrue(reaped);self.assertFalse(t.active)
            context=SimpleNamespace(agent_engine=SimpleNamespace(_memory=[]))
            with patch.object(single,'_process_single_conversation',side_effect=body):
                task=asyncio.create_task(single.process_single_conversation(context,send,'fixture','input',metadata={'_mt1_turn':t}))
                await started.wait();t.cancel_reason='USER_CANCELLED';task.cancel();await task
            self.assertTrue(any(e.get('state')=='cancelled' for e in events));self.assertEqual(t.round_thinking,'')
        asyncio.run(verify())
    def test_exception_body_is_not_forwarded_to_ws(self):
        async def verify():
            t=make_turn();events=[]
            async def body(*a,**kw):raise RuntimeError('SYNTHETIC_THINKING_EXCEPTION_SENTINEL')
            async def send(data):events.append(json.loads(data))
            context=SimpleNamespace(agent_engine=SimpleNamespace(_memory=[]))
            with patch.object(single,'_process_single_conversation',side_effect=body):
                await single.process_single_conversation(context,send,'fixture','input',metadata={'_mt1_turn':t})
            self.assertNotIn('SYNTHETIC_THINKING_EXCEPTION_SENTINEL',json.dumps(events));self.assertEqual(events[-1]['state'],'error')
        asyncio.run(verify())
    def test_busy_and_validation_rejects_include_request_terminal_but_legacy_stays_compatible(self):
        async def verify():
            handler=object.__new__(WebSocketHandler);handler.current_turns={};handler.current_conversation_tasks={};handler.seen_request_ids={}
            ws=SimpleNamespace(send_json=AsyncMock(),send_text=AsyncMock())
            await handler._handle_conversation_trigger(ws,'fixture',{'type':'text-input','request_id':'fixture_invalid','mode':'arbitrary'})
            calls=[x.args[0] for x in ws.send_json.await_args_list]
            self.assertEqual(calls[-1]['request_id'],'fixture_invalid');self.assertEqual(calls[-1]['state'],'error')
            self.assertEqual(calls[-1]['mode'],'normal')
            ws.send_json.reset_mock();pending=asyncio.get_running_loop().create_future();handler.current_conversation_tasks={'other':pending}
            await handler._handle_conversation_trigger(ws,'fixture',{'type':'text-input','request_id':'fixture_busy','mode':'deep','text':'fixture'})
            calls=[x.args[0] for x in ws.send_json.await_args_list]
            self.assertEqual(calls[-1]['request_id'],'fixture_busy');self.assertEqual(calls[-1]['state'],'error');self.assertEqual(calls[-1]['mode'],'deep');pending.cancel()
        asyncio.run(verify())
    def test_deep_timeout_and_budgets_report_distinct_terminal_reasons(self):
        from src.open_llm_vtuber import chat_history_manager
        from src.open_llm_vtuber.ac1_budget import BudgetError
        from src.open_llm_vtuber.ac1_generation import GenerationError, NormalRetry

        async def verify(error, expected_state, expected_reason, final_content_seen, retry_available):
            turn = make_turn('deep')
            turn.desktop_authorized = True
            turn.final_content_seen = final_content_seen
            conf_uid = 'normal-retry-terminal-fixture'
            history_uid = chat_history_manager.create_new_history(conf_uid)
            tail = chat_history_manager.store_message(conf_uid, history_uid, 'human', '合成问题')
            turn.normal_retry = NormalRetry(history_uid, 0, '合成问题', tail, prior_messages=[])
            events = []
            context = SimpleNamespace(
                _ac1_session_id=turn.session_id,
                history_uid=history_uid,
                character_config=SimpleNamespace(conf_uid=conf_uid),
                agent_engine=SimpleNamespace(_memory=[]),
            )

            async def send(data):
                events.append(json.loads(data))

            async def body(*args, **kwargs):
                if error:
                    raise error
                turn.completion_state = 'budget_exceeded'
                return ''

            try:
                with patch.object(single, '_process_single_conversation', side_effect=body):
                    await single.process_single_conversation(
                        context, send, 'fixture', '合成问题', metadata={'_mt1_turn': turn},
                    )
            finally:
                chat_history_manager.delete_history(conf_uid, history_uid)
            terminal = events[-1]
            self.assertEqual(terminal['state'], expected_state)
            self.assertEqual(terminal['reason_code'], expected_reason)
            self.assertIs(terminal['final_content_seen'], final_content_seen)
            self.assertIs(terminal.get('normal_retry_available', False), retry_available)
            self.assertEqual(turn.normal_retry is not None, retry_available)
            self.assertFalse(turn.active)
            self.assertNotIn('合成问题', json.dumps(events, ensure_ascii=False))

        cases = (
            (GenerationError('GENERATION_TIMEOUT'), 'timeout', 'GENERATION_TIMEOUT', False, True),
            (GenerationError('GENERATION_TIMEOUT'), 'timeout', 'GENERATION_TIMEOUT', True, False),
            (BudgetError(estimated=1800, limit=1792), 'budget_exceeded', 'CONTEXT_BUDGET_EXCEEDED', False, True),
            (None, 'budget_exceeded', 'GENERATION_OUTPUT_BUDGET_EXCEEDED', False, True),
        )
        for error, state, reason, final_seen, can_retry in cases:
            with self.subTest(reason=reason, final_content_seen=final_seen):
                asyncio.run(verify(error, state, reason, final_seen, can_retry))

    def test_normal_retry_uses_original_text_and_is_consumed_once(self):
        from src.open_llm_vtuber import chat_history_manager
        from src.open_llm_vtuber.ac1_generation import NormalRetry
        from src.open_llm_vtuber.agent.output_types import Actions, DisplayText, SentenceOutput

        async def verify():
            source = make_turn('deep')
            source.state = 'timeout'
            source.desktop_authorized = True
            source.close()
            conf_uid = 'normal-retry-fixture'
            history_uid = chat_history_manager.create_new_history(conf_uid)
            try:
                prompt = '合成问题：列表如何排序？'
                answer = '可以使用列表的排序方法。'
                tail = chat_history_manager.store_message(conf_uid, history_uid, 'human', prompt)
                previous = [{'role': 'user', 'content': '前一轮的合成问题'}]
                source.normal_retry = NormalRetry(history_uid, 0, prompt, tail, prior_messages=previous)
                captured = []

                async def chat(batch):
                    turn = current_turn()
                    captured.append((batch.texts[0].content, turn, context.agent_engine._memory.copy()))
                    turn.final_content_seen = True
                    yield SentenceOutput(DisplayText(answer), answer, Actions())

                context = SimpleNamespace(
                    _ac1_session_id=source.session_id,
                    _ac1_transcript=[{
                        'message_id': 'original-user', 'request_id': source.request_id,
                        'role': 'user', 'content': prompt, 'source_kind': 'user_statement',
                    }],
                    history_uid=history_uid,
                    character_config=SimpleNamespace(
                        conf_uid=conf_uid, human_name='User', character_name='Astra', avatar=None,
                    ),
                    agent_engine=SimpleNamespace(_memory=[], chat=chat),
                    asr_engine=None, tts_engine=SimpleNamespace(disabled=True),
                    live2d_model=None, translate_engine=None,
                )
                handler = object.__new__(WebSocketHandler)
                handler.current_turns = {'fixture': source}
                handler.current_conversation_tasks = {}
                handler.seen_request_ids = {'fixture': {source.request_id}}
                handler.client_contexts = {'fixture': context}
                handler.client_connections = {}
                handler.received_data_buffers = {}
                handler.chat_group_manager = SimpleNamespace(get_client_group=lambda _: None)
                ws = SimpleNamespace(
                    scope={'ac1_desktop_authorized': True}, send_json=AsyncMock(), send_text=AsyncMock(),
                )
                retry = {'type': 'retry-normal', 'request_id': 'fixture_retry', 'retry_of': source.request_id}
                with (
                    patch.object(single, 'current_search', new_callable=AsyncMock) as search,
                    patch.object(single, 'save_user_statement', new_callable=AsyncMock) as save,
                ):
                    await handler._handle_normal_retry(ws, 'fixture', retry)
                    await asyncio.wait_for(handler.current_conversation_tasks['fixture'], 1)
                    await handler._handle_normal_retry(ws, 'fixture', {**retry, 'request_id': 'fixture_second_retry'})
                    search.assert_not_awaited()
                    save.assert_not_awaited()
                [(retried_prompt, turn, restored_memory)] = captured
                self.assertEqual(retried_prompt, prompt)
                self.assertEqual(restored_memory, previous)
                self.assertEqual(turn.request_id, 'fixture_retry')
                self.assertEqual(turn.mode, 'normal')
                self.assertEqual(turn.state, 'completed')
                self.assertIs(turn.profile['think'], False)
                self.assertIsNone(source.normal_retry)
                for rows, human_role, assistant_role in (
                    (chat_history_manager.get_history(conf_uid, history_uid), 'human', 'ai'),
                    (context._ac1_transcript, 'user', 'assistant'),
                ):
                    self.assertEqual([(row['role'], row['content']) for row in rows], [
                        (human_role, prompt), (assistant_role, answer),
                    ])
            finally:
                chat_history_manager.delete_history(conf_uid, history_uid)

        asyncio.run(verify())

    def test_normal_retry_rejects_spoofed_text_and_stale_session_or_history(self):
        from src.open_llm_vtuber import chat_history_manager
        from src.open_llm_vtuber.ac1_generation import NormalRetry
        from src.open_llm_vtuber.ac1_session_memory import settings

        async def verify():
            source = make_turn('deep')
            source.state = 'timeout'
            source.desktop_authorized = True
            source.close()
            conf_uid = 'normal-retry-denial-fixture'
            history_uid = chat_history_manager.create_new_history(conf_uid)
            try:
                prompt = '合成原始消息'
                tail = chat_history_manager.store_message(conf_uid, history_uid, 'human', prompt)
                candidate = NormalRetry(history_uid, 0, prompt, tail, prior_messages=[])
                context = SimpleNamespace(character_config=SimpleNamespace(conf_uid=conf_uid))
                handler = object.__new__(WebSocketHandler)
                handler.current_turns = {'fixture': source}
                handler.current_conversation_tasks = {}
                handler.client_contexts = {'fixture': context}
                handler._handle_conversation_trigger = AsyncMock()
                envelope = {'type': 'retry-normal', 'request_id': 'fixture_retry', 'retry_of': source.request_id}
                cases = (
                    ('extra text', {**envelope, 'text': '替换原消息'}, True, source.session_id, history_uid, 0),
                    ('extra mode', {**envelope, 'mode': 'deep'}, True, source.session_id, history_uid, 0),
                    ('unauthorized', envelope, False, source.session_id, history_uid, 0),
                    ('unrelated request', {**envelope, 'retry_of': 'unrelated_request'}, True, source.session_id, history_uid, 0),
                    ('changed session', envelope, True, 'new-session', history_uid, 0),
                    ('changed history', envelope, True, source.session_id, 'new-history', 0),
                    ('changed memory policy', envelope, True, source.session_id, history_uid, 1),
                    ('changed history tail', envelope, True, source.session_id, history_uid, 0),
                )
                for label, payload, authorized, session_id, selected_history, revision in cases:
                    with self.subTest(case=label):
                        source.normal_retry = candidate
                        context._ac1_session_id = session_id
                        context.history_uid = selected_history
                        context._ac1_memory_settings = {**settings(context), 'revision': revision}
                        if label == 'changed history tail':
                            chat_history_manager.store_message(conf_uid, history_uid, 'human', '后续消息')
                        ws = SimpleNamespace(
                            scope={'ac1_desktop_authorized': authorized}, send_json=AsyncMock(), send_text=AsyncMock(),
                        )
                        await handler._handle_normal_retry(ws, 'fixture', payload)
                        handler._handle_conversation_trigger.assert_not_awaited()
                        terminal = ws.send_json.await_args_list[-1].args[0]
                        self.assertEqual(terminal['state'], 'error')
                        self.assertEqual(terminal['request_id'], envelope['request_id'])
            finally:
                chat_history_manager.delete_history(conf_uid, history_uid)

        asyncio.run(verify())

    def test_remember_authoritative_user_text_hash_and_no_llm(self):
        async def verify():
            FakeMemory.calls=[];FakeMemory.gate=None;FakeMemory.started=None
            context=SimpleNamespace(_ac1_transcript=[{'message_id':'own-user','role':'user','content':'合成偏好：先举例','source_kind':'user_statement'}])
            t=make_turn();events=[]
            async def send(data):events.append(json.loads(data))
            t.sender=send
            with patch.object(transcript,'MemoryClient',FakeMemory):await transcript.remember(context,t,'own-user')
            source=FakeMemory.calls[0][1]
            self.assertEqual(source['content_hash'],hashlib.sha256('合成偏好：先举例'.encode()).hexdigest())
            self.assertEqual(source['message_refs'],[{'id':'own-user','kind':'user_statement'}])
            self.assertEqual(events[-1]['type'],'memory-candidate');self.assertFalse(any(p.endswith('/source/cancel') for p,_ in FakeMemory.calls))
        asyncio.run(verify())
    def test_summary_only_selected_final_entries_preserves_unverified_source_and_dependencies(self):
        async def verify():
            FakeMemory.calls=[];FakeMemory.gate=None;FakeMemory.started=None;captured=[]
            context=SimpleNamespace(_ac1_transcript=[
                {'message_id':'chosen','role':'assistant','content':'合成尚未验证的建议','source_kind':'assistant_final_unverified','dependency_ids':[{'id':'preference1','version':2}]},
                {'message_id':'excluded','role':'user','content':'OUTSIDE_SELECTED_RANGE','source_kind':'user_statement'}])
            async def completion(messages,system=None,tools=None):
                captured.append((messages,system,tools,current_turn().profile));yield '用户待核验摘要候选。'
            context.agent_engine=SimpleNamespace(_llm=SimpleNamespace(chat_completion=completion))
            t=make_turn('summary');events=[]
            async def send(data):events.append(json.loads(data))
            t.sender=send
            with patch.object(transcript,'MemoryClient',FakeMemory),turn_scope(t):await transcript.summarize(context,t,['chosen'])
            self.assertNotIn('OUTSIDE_SELECTED_RANGE',json.dumps(captured));self.assertIn('assistant_final_unverified',json.dumps(captured))
            self.assertIsNone(captured[0][2]);self.assertEqual(captured[0][3]['memory_tokens'],0);self.assertIs(captured[0][3]['think'],False)
            self.assertEqual(FakeMemory.calls[0][1]['dependency_ids'],[{'id':'preference1','version':2}]);self.assertEqual(events[-1]['type'],'summary-candidate')
        asyncio.run(verify())
    def test_cancel_during_core_draft_cancels_source_and_never_delivers_candidate(self):
        async def verify():
            FakeMemory.calls=[];FakeMemory.gate=asyncio.Event();FakeMemory.started=asyncio.Event()
            context=SimpleNamespace(_ac1_transcript=[{'message_id':'own','role':'user','content':'合成偏好','source_kind':'user_statement'}])
            t=make_turn();events=[]
            async def send(data):events.append(json.loads(data))
            t.sender=send
            with patch.object(transcript,'MemoryClient',FakeMemory):
                task=asyncio.create_task(transcript.remember(context,t,'own'));await FakeMemory.started.wait();task.cancel()
                with self.assertRaises(asyncio.CancelledError):await task
            self.assertTrue(any(p.endswith('/source/cancel') for p,_ in FakeMemory.calls));self.assertEqual(events,[])
            FakeMemory.gate=None;FakeMemory.started=None
        asyncio.run(verify())

if __name__=='__main__':unittest.main(verbosity=2)
