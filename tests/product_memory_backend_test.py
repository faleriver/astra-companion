"""Chat-local memory preferences: real isolated Core and bounded synthetic streams.

No production settings, model requests, saved user memories or service changes.
"""
import asyncio
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT/'upstream/Open-LLM-VTuber'), str(ROOT/'tests')]
from loguru import logger
logger.remove()
from mt1_runtime import generation_profile
from mt1_backend_core import isolated_core
from src.open_llm_vtuber.ac1_generation import GenerationTurn, GenerationError, turn_scope
from src.open_llm_vtuber import ac1_session_memory as local
from src.open_llm_vtuber import ac1_transcript as transcript
from src.open_llm_vtuber import chat_history_manager as history
from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
from src.open_llm_vtuber.mcpp.tool_executor import ToolExecutor
from src.open_llm_vtuber.websocket_handler import WebSocketHandler
from src.open_llm_vtuber.conversations import single_conversation as single


def make_turn(mode='normal'):
    profile = generation_profile(mode, ROOT)
    return GenerationTurn('product-memory-'+mode, 'fixture-chat', mode, profile, profile['max_rounds'])


def context():
    return SimpleNamespace(_ac1_session_id='fixture-chat', _ac1_transcript=[{'message_id':'fixture-user', 'role':'user', 'source_kind':'user_statement', 'content':'合成Go偏好：先举例再解释'}],
        agent_engine=SimpleNamespace(_memory=[{'role':'assistant','content':'old recalled preference'}]), asr_engine=object())


def handler(ctx):
    value = object.__new__(WebSocketHandler)
    value.client_contexts={'fixture':ctx};value.current_turns={};value.current_conversation_tasks={};value.seen_request_ids={}
    return value


class Socket:
    def __init__(self):self.events=[]
    async def send_text(self, serial):self.events.append(json.loads(serial))
    async def send_json(self, event):self.events.append(event)


class ProductMemory(unittest.IsolatedAsyncioTestCase):
    async def test_defaults_are_local_choices_not_a_core_consent_grant(self):
        ctx=context(); value=local.settings(ctx)
        self.assertEqual(value, {'session_id':'fixture-chat','revision':0,'use_memory':True,'allow_proposals':True})
        self.assertNotIn('enable_memory',value)
        self.assertEqual(local.prompt_note(make_turn()),'')
        off=make_turn();off.use_memory=False;off.allow_memory_proposals=False
        self.assertIn('已关闭长期记忆参考',local.prompt_note(off));self.assertIn('禁止创建记忆候选',local.prompt_note(off))
        other=context();other._ac1_session_id='other-chat';other._ac1_memory_settings={'session_id':'fixture-chat','revision':99,'use_memory':False,'allow_proposals':False}
        self.assertEqual(local.settings(other)['revision'],0);self.assertTrue(local.settings(other)['use_memory'])

    async def test_malformed_or_extra_settings_fail_without_changing_state(self):
        ctx=context();h=handler(ctx);ws=Socket();before=local.settings(ctx)
        invalid=[{}, {'type':'session-memory-settings','use_memory':'false','allow_proposals':False},
            {'type':'session-memory-settings','use_memory':0,'allow_proposals':True},
            {'type':'session-memory-settings','use_memory':False,'allow_proposals':False,'model':'anything'},
            {'type':'session-memory-settings','use_memory':False,'allow_proposals':True,'enable_memory':True}]
        for data in invalid:
            await h._handle_session_memory_settings(ws,'fixture',data)
            self.assertEqual(local.settings(ctx),before)
            self.assertEqual(ws.events[-1]['type'],'session-memory-settings-error')
            self.assertEqual(ws.events[-1]['error_code'],'INVALID_SESSION_MEMORY_SETTINGS')

    async def test_independent_choices_ack_server_session_revision_and_clear_old_model_context(self):
        ctx=context();h=handler(ctx);ws=Socket()
        await h._handle_session_memory_settings(ws,'fixture',{'type':'session-memory-settings','use_memory':False,'allow_proposals':True})
        self.assertEqual(ws.events[-1],{'type':'session-memory-settings','session_id':'fixture-chat','revision':1,'use_memory':False,'allow_proposals':True})
        self.assertEqual(ctx.agent_engine._memory,[]);self.assertEqual(len(ctx._ac1_transcript),1)
        await h._handle_session_memory_settings(ws,'fixture',{'type':'session-memory-settings','use_memory':False,'allow_proposals':False})
        self.assertEqual(ws.events[-1]['revision'],2);self.assertFalse(ws.events[-1]['allow_proposals'])

    async def test_unchanged_choices_do_not_cancel_or_advance_revision(self):
        ctx=context();h=handler(ctx);ws=Socket();t=make_turn();h.current_turns['fixture']=t
        await h._handle_session_memory_settings(ws,'fixture',{'type':'session-memory-settings','use_memory':True,'allow_proposals':True})
        self.assertTrue(t.active);self.assertIsNone(t.cancel_reason);self.assertEqual(ws.events[-1]['revision'],0)
        self.assertEqual(ctx.agent_engine._memory,[{'role':'assistant','content':'old recalled preference'}])

    async def test_memory_off_never_constructs_core_client_and_does_not_leak_old_recall(self):
        agent=object.__new__(BasicMemoryAgent);agent._memory=[{'role':'assistant','content':'old recalled preference'}]
        t=make_turn();t.use_memory=False;ws=Socket();t.sender=ws.send_text
        with patch('src.open_llm_vtuber.ac1_memory_client.MemoryClient',side_effect=AssertionError('bundle must not be queried')),turn_scope(t):
            result=await agent._accepted_memory_context('new unrelated question')
        self.assertEqual(result,'');self.assertEqual(agent._memory,[])
        self.assertEqual(ws.events[-1]['items'],[]);self.assertFalse(ws.events[-1]['enabled']);self.assertTrue(ws.events[-1]['session_memory_disabled'])
        # Later turns in the same off-policy chat retain current conversation,
        # while still never injecting saved long-term memory.
        agent._memory=[{'role':'user','content':'current no-memory conversation'}]
        t=make_turn();t.use_memory=False
        with patch('src.open_llm_vtuber.ac1_memory_client.MemoryClient',side_effect=AssertionError('bundle must not be queried')),turn_scope(t):
            self.assertEqual(await agent._accepted_memory_context('follow-up'),'')
        self.assertEqual(agent._memory[0]['content'],'current no-memory conversation')

    async def test_proposals_off_blocks_remember_and_summary_before_source_or_llm(self):
        ctx=context();ctx._ac1_memory_settings={**local.settings(ctx),'allow_proposals':False};h=handler(ctx);ws=Socket()
        with patch('src.open_llm_vtuber.ac1_transcript.MemoryClient',side_effect=AssertionError('source must not exist')):
            await h._handle_remember_input(ws,'fixture',{'type':'remember-input','request_id':'fixture-remember','selected_message_id':'fixture-user'})
            self.assertEqual(ws.events[-1]['reason_code'],'SESSION_MEMORY_PROPOSALS_DISABLED')
            await h._handle_conversation_trigger(ws,'fixture',{'type':'summary-input','request_id':'fixture-summary','selected_message_ids':['fixture-user']})
            self.assertEqual(ws.events[-1]['reason_code'],'SESSION_MEMORY_PROPOSALS_DISABLED')
        self.assertEqual(h.current_turns,{})

    async def test_direct_source_and_draft_paths_also_enforce_proposal_choice(self):
        t=make_turn();t.allow_memory_proposals=False
        with patch('src.open_llm_vtuber.ac1_transcript.MemoryClient',side_effect=AssertionError('source must not exist')):
            with self.assertRaisesRegex(GenerationError,'SESSION_MEMORY_PROPOSALS_DISABLED'):
                await transcript.source_ticket(t,[],'user_message')
        client=SimpleNamespace(request=AsyncMock(side_effect=AssertionError('no draft')))
        with self.assertRaisesRegex(GenerationError,'SESSION_MEMORY_PROPOSALS_DISABLED'):
            await transcript.draft(t,client,'fixture-ticket','fixture','memory-candidate')
        client.request.assert_not_called()

    async def test_model_cannot_call_disabled_memory_propose_even_if_it_forges_the_call(self):
        client=SimpleNamespace(call_tool=AsyncMock(side_effect=AssertionError('MCP must not execute')))
        executor=ToolExecutor(client,SimpleNamespace(get_tool=Mock(side_effect=AssertionError('must deny first'))))
        t=make_turn();t.allow_memory_proposals=False
        with turn_scope(t):
            error,text,_,_=await executor.run_single_tool('memory_propose','fixture-call',{'type':'preference','content':'fixture'})
        self.assertTrue(error);self.assertIn('SESSION_MEMORY_PROPOSALS_DISABLED',text);client.call_tool.assert_not_called()

    async def test_policy_revision_stops_late_memory_or_candidate_events(self):
        ctx=context();t=make_turn();local.bind_turn(ctx,t);ws=Socket();t.sender=ws.send_text
        ctx._ac1_memory_settings={**local.settings(ctx),'revision':1,'use_memory':False}
        for kind in ('memory-bundle','memory-candidate','transcript-entry'):
            with self.assertRaisesRegex(GenerationError,'SESSION_MEMORY_CHANGED'):await t.emit({'type':kind})
        self.assertEqual(ws.events,[])

    async def test_switch_waits_for_generation_cleanup_and_terminal_before_ack_only_for_this_client(self):
        ctx=context();h=handler(ctx);ws=Socket();t=make_turn();local.bind_turn(ctx,t);h.current_turns['fixture']=t
        started=asyncio.Event();cleaned=asyncio.Event()
        async def blocked(*args,**kwargs):
            started.set()
            try:await asyncio.Event().wait()
            finally:await asyncio.sleep(.01);cleaned.set()
        async def send(serial):
            event=json.loads(serial)
            if event.get('type')=='generation-state' and event.get('state')=='cancelled':self.assertTrue(cleaned.is_set())
            ws.events.append(event)
        with patch.object(single,'_process_single_conversation',side_effect=blocked):
            running=asyncio.create_task(single.process_single_conversation(ctx,send,'fixture','synthetic',metadata={'_mt1_turn':t}))
            other=asyncio.create_task(asyncio.Event().wait());h.current_conversation_tasks={'fixture':running,'other':other}
            try:
                await started.wait()
                await h._handle_session_memory_settings(ws,'fixture',{'type':'session-memory-settings','use_memory':False,'allow_proposals':False})
                self.assertTrue(cleaned.is_set());self.assertTrue(running.done());self.assertFalse(other.done());self.assertFalse(t.active)
                states=[e for e in ws.events if e.get('type')=='generation-state'];self.assertEqual(states[-1]['state'],'cancelled')
                self.assertEqual(ws.events[-1]['type'],'session-memory-settings');self.assertFalse(ws.events[-1]['use_memory'])
            finally:other.cancel();await asyncio.gather(other,return_exceptions=True)

    async def test_new_chat_replaces_source_ids_and_resets_local_preferences(self):
        ctx=context();ctx._ac1_memory_settings={**local.settings(ctx),'revision':3,'use_memory':False,'allow_proposals':False}
        h=handler(ctx);ws=Socket();await h._reset_current_transcript(ws,'fixture')
        self.assertNotEqual(ctx._ac1_session_id,'fixture-chat');self.assertEqual(ctx._ac1_transcript,[])
        self.assertEqual(ws.events[-2]['type'],'transcript-reset');self.assertEqual(ws.events[-1]['type'],'session-memory-settings')
        self.assertTrue(ws.events[-1]['use_memory']);self.assertTrue(ws.events[-1]['allow_proposals']);self.assertEqual(ws.events[-1]['revision'],0)

    async def test_reopening_history_restores_saved_opt_out_and_only_safe_model_context(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {
            'AC1_CHAT_HISTORY_PATH': str(Path(directory) / 'history.sqlite3'),
        }):
            ctx = context()
            ctx.character_config = SimpleNamespace(conf_uid='fixture')
            ctx.history_uid = history.create_new_history('fixture')
            uid = ctx.history_uid
            await handler(ctx)._handle_session_memory_settings(Socket(), 'fixture', {
                'type': 'session-memory-settings', 'use_memory': False, 'allow_proposals': False,
            })
            history.store_message('fixture', uid, 'human', '安全的历史问题')
            history.store_message('fixture', uid, 'ai', '安全的历史回答', replay=True)
            history.store_message('fixture', uid, 'ai', '历史工具或记忆输出', replay=False)

            reopened = context()
            reopened.character_config = ctx.character_config
            reopened.agent_engine = object.__new__(BasicMemoryAgent)
            reopened.agent_engine._mt1_bundle_fingerprint = 'prior-chat'
            ws = Socket()
            await handler(reopened)._handle_fetch_history(ws, 'fixture', {'history_uid': uid})
            settings_event = next(event for event in ws.events if event['type'] == 'session-memory-settings')
            self.assertFalse(settings_event['use_memory'])
            self.assertFalse(settings_event['allow_proposals'])
            self.assertEqual(settings_event['revision'], 0)
            self.assertEqual([row['content'] for row in ws.events[-1]['messages']], [
                '安全的历史问题', '安全的历史回答', '历史工具或记忆输出',
            ])

            turn = make_turn()
            turn.session_id = reopened._ac1_session_id
            local.bind_turn(reopened, turn)
            with patch('src.open_llm_vtuber.ac1_memory_client.MemoryClient', side_effect=AssertionError('recall disabled')), turn_scope(turn):
                self.assertEqual(await reopened.agent_engine._accepted_memory_context('继续'), '')
            self.assertEqual(reopened.agent_engine._memory, [
                {'role': 'user', 'content': '安全的历史问题'}, {'role': 'assistant', 'content': '安全的历史回答'},
            ])

    async def test_legacy_assistant_and_non_chat_roles_are_never_replayed(self):
        agent = object.__new__(BasicMemoryAgent)
        with patch('src.open_llm_vtuber.agent.agents.basic_memory_agent.get_history', return_value=[
            {'role': 'system', 'content': 'system fixture', 'replay': True},
            {'role': 'human', 'content': 'human fixture'},
            {'role': 'ai', 'content': 'legacy assistant fixture'},
            {'role': 'tool', 'content': 'tool fixture', 'replay': True},
        ]):
            agent.set_memory_from_history('fixture', 'legacy')
        self.assertEqual(agent._memory, [{'role': 'user', 'content': 'human fixture'}])

    async def test_authenticated_connection_gets_new_server_session_and_initial_ack(self):
        ctx=context();ctx._ac1_memory_settings={**local.settings(ctx),'use_memory':False,'allow_proposals':False,'revision':7}
        ctx.live2d_model=SimpleNamespace(model_info={});ctx.character_config=SimpleNamespace(conf_name='fixture',conf_uid='fixture')
        ctx.tts_engine=SimpleNamespace(disabled=True)
        h=handler(ctx);h.client_connections={};h.received_data_buffers={};h.chat_group_manager=SimpleNamespace(client_group_map={});h.send_group_update=AsyncMock();ws=Socket()
        await h._store_client_data(ws,'fixture',ctx)
        self.assertNotEqual(ctx._ac1_session_id,'fixture-chat')
        await h._send_initial_messages(ws,'fixture',ctx)
        event=ws.events[-1];self.assertEqual(event['type'],'session-memory-settings');self.assertEqual(event['session_id'],ctx._ac1_session_id)
        self.assertEqual(event['revision'],0);self.assertTrue(event['use_memory']);self.assertTrue(event['allow_proposals'])

    async def test_text_deep_audio_and_summary_routes_freeze_actual_session_choices(self):
        ctx=context();ctx._ac1_memory_settings={**local.settings(ctx),'use_memory':False,'allow_proposals':True};h=handler(ctx);ws=Socket()
        h.client_connections={'fixture':ws};h.chat_group_manager=object();h.received_data_buffers={}
        captured=[]
        async def launch(**kw):
            t=kw['data']['_mt1_turn'];captured.append((t.mode,t.use_memory,t.allow_memory_proposals,t.session_id));t.close()
        choices=[{'type':'text-input','mode':'normal','text':'synthetic'}, {'type':'text-input','mode':'deep','text':'synthetic'},
            {'type':'mic-audio-end','mode':'normal'}, {'type':'summary-input','selected_message_ids':['fixture-user']}]
        with patch('src.open_llm_vtuber.websocket_handler.handle_conversation_trigger',side_effect=launch):
            for index,data in enumerate(choices):
                await h._handle_conversation_trigger(ws,'fixture',{**data,'request_id':'product-route-'+str(index)})
        self.assertEqual(captured,[('normal',False,True,'fixture-chat'),('deep',False,True,'fixture-chat'),('normal',False,True,'fixture-chat'),('summary',False,True,'fixture-chat')])

    async def test_real_core_global_off_cannot_be_enabled_by_local_choices(self):
        async with isolated_core() as (client,ui,_):
            await ui('settings.update',{'enable_memory':False})
            self.assertFalse((await ui())['settings']['enable_memory'])
            ctx=context();t=make_turn();local.bind_turn(ctx,t);ws=Socket();t.sender=ws.send_text
            agent=object.__new__(BasicMemoryAgent);agent._memory=[];agent._to_text_prompt=lambda value:value
            with patch('src.open_llm_vtuber.ac1_memory_client.MemoryClient',return_value=client),turn_scope(t):
                self.assertEqual(await agent._accepted_memory_context('合成Go偏好'),'')
            self.assertFalse(t.memory_bundle['enabled']);self.assertEqual(t.memory_bundle['items'],[])
            with patch('src.open_llm_vtuber.ac1_transcript.MemoryClient',return_value=client):
                with self.assertRaisesRegex(GenerationError,'MEMORY_DISABLED'):
                    await transcript.remember(ctx,t,'fixture-user')
            state=await ui();self.assertEqual(state['memory_proposals'],[]);self.assertEqual(state['memories'],[]);self.assertFalse(state['settings']['enable_memory'])

    async def test_real_core_independent_allow_proposals_and_use_memory_choices(self):
        async with isolated_core() as (client,ui,_):
            await ui('settings.update',{'enable_memory':True})
            ctx=context();ctx._ac1_memory_settings={**local.settings(ctx),'use_memory':False,'allow_proposals':True}
            t=make_turn();local.bind_turn(ctx,t);ws=Socket();t.sender=ws.send_text
            with patch('src.open_llm_vtuber.ac1_transcript.MemoryClient',return_value=client):await transcript.remember(ctx,t,'fixture-user')
            candidate=ws.events[-1];self.assertEqual(candidate['type'],'memory-candidate')
            self.assertEqual((await ui())['memories'],[])
            await ui('memory.accept',{'proposal_id':candidate['proposal_id'],'expected_version':candidate['version'],'content_hash':candidate['content_hash']})
            ctx._ac1_memory_settings={**local.settings(ctx),'revision':1,'use_memory':True,'allow_proposals':False}
            read=make_turn();local.bind_turn(ctx,read);agent=object.__new__(BasicMemoryAgent);agent._memory=[];agent._to_text_prompt=lambda value:value
            with patch('src.open_llm_vtuber.ac1_memory_client.MemoryClient',return_value=client),turn_scope(read):
                self.assertIn('先举例',await agent._accepted_memory_context('Go偏好'))
            self.assertTrue(read.memory_bundle['items']);self.assertFalse(read.allow_memory_proposals)
            with patch('src.open_llm_vtuber.ac1_transcript.MemoryClient',return_value=client):
                with self.assertRaisesRegex(GenerationError,'SESSION_MEMORY_PROPOSALS_DISABLED'):await transcript.remember(ctx,read,'fixture-user')
            self.assertEqual(len((await ui())['memories']),1)

if __name__=='__main__':unittest.main(verbosity=2)
