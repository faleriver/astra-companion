"""Synthetic auto memory turns exercising the real backend boundaries without local services."""
import asyncio
from contextlib import ExitStack
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
import httpx

BASE = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(BASE), str(BASE / 'upstream/Open-LLM-VTuber')]
from loguru import logger
logger.remove()
from mt1_runtime import generation_profile
from src.open_llm_vtuber import ac1_auto_memory as auto
from src.open_llm_vtuber.ac1_generation import GenerationError, GenerationTurn, current_turn
from src.open_llm_vtuber.ac1_model_config import load_runtime
from src.open_llm_vtuber.ac1_session_memory import bind_turn
from src.open_llm_vtuber.ac1_transcript import add_entry
from src.open_llm_vtuber.agent.output_types import Actions, DisplayText, SentenceOutput
from src.open_llm_vtuber.agent.stateless_llm import ollama_llm
from src.open_llm_vtuber.conversations import single_conversation as single

PREFERENCE = '我喜欢先看例子，再讲原理。'
STATUS = {'enabled': True, 'auto_memory_enabled': True, 'memory_revision': 7}
SAVED = {'id': 'memory-fixture', 'version': 1, 'saved': True,
         'source_kind': 'auto_user_statement', 'memory_revision': 7}


class AutoMemoryBackend(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.turn = GenerationTurn('request-fixture', 'session-fixture', 'normal', generation_profile('normal', BASE),
                                   desktop_authorized=True)
        self.context = SimpleNamespace(_ac1_session_id=self.turn.session_id, asr_engine=None,
            tts_engine=None, live2d_model=None, translate_engine=None, history_uid=None,
            character_config=SimpleNamespace(human_name='fixture'), agent_engine=SimpleNamespace(_memory=[]))
        bind_turn(self.context, self.turn)
        self.events = []
        self.turn.sender = self.send
        self.status = dict(STATUS)
        self.saved = dict(SAVED)
        self.calls = []
        self.model_inputs = []
        self.answer = {'quote': PREFERENCE, 'topic_tags': ['先看例子', 'hallucinated-tag']}
        self.client = SimpleNamespace(request=self.request, revision=AsyncMock(return_value=7))
        self.context.agent_engine._llm = SimpleNamespace(chat_completion=self.complete)
        self.patchers = ExitStack()
        self.addCleanup(self.patchers.close)
        self.patchers.enter_context(patch.object(auto, 'MemoryClient', return_value=self.client))

    async def send(self, data):
        self.events.append(json.loads(data))

    async def request(self, method, path, payload=None):
        self.calls.append((method, path, payload))
        if path == '/api/memory/revision':
            return self.status
        if path == '/api/memory/auto/source':
            return {'ticket_id': 'ticket-fixture', 'memory_revision': 7}
        if path == '/api/memory/auto/save':
            if isinstance(self.saved, Exception):
                raise self.saved
            return self.saved
        if path == '/api/memory/source/cancel':
            return {'cancelled': True}
        if path == '/api/memory/auto/context':
            return {**self.status, 'dialogue_style': getattr(self, 'existing_style', {}), 'memories': getattr(self, 'existing_memories', [])}
        if path == '/api/memory/auto/reflect':
            return {'memory_revision': 7, 'style_updated': bool(payload.get('dialogue_style')),
                    'saved_ids': ['auto-mem-1'] if payload.get('memories') else [], 'updated_ids': [], 'skipped': 0}
        raise AssertionError(path)

    async def complete(self, messages, *, system, tools):
        turn = current_turn()
        self.model_inputs.append((messages, system, tools, turn))
        yield json.dumps(self.answer, ensure_ascii=False)
        yield {'type': 'model_generation_stats', 'sentinel': 'internal-only'}
        turn.final_content_seen = True

    async def entry(self, role='user', content=PREFERENCE):
        return (await add_entry(self.context, self.turn, role, content))['message_id']

    def saved_events(self):
        return [event for event in self.events if event['type'] == 'memory-auto-saved']

    async def test_extractor_gets_only_current_user_source_and_emits_real_receipt(self):
        await self.entry('assistant', 'ASSISTANT_UNVERIFIED')
        await self.entry('user', 'OTHER_MESSAGE_NOT_SELECTED')
        msg = await self.entry()
        await auto.save_user_statement(self.context, self.turn, msg)

        [(messages, _system, tools, internal)] = self.model_inputs
        self.assertEqual(messages, [{'role': 'user', 'content': json.dumps({'user_statement': PREFERENCE}, ensure_ascii=False)}])
        self.assertIsNone(tools)
        self.assertIsNone(internal.sender)
        self.assertIsNot(self.turn, internal)
        self.assertFalse(internal.active)
        self.assertFalse(internal.profile['think'])
        self.assertGreaterEqual(internal.profile['num_ctx'], 4096)
        self.assertLessEqual(internal.profile['num_predict'], 256)
        self.assertEqual(internal.max_rounds, 1)
        self.assertEqual(self.calls[1], ('POST', '/api/memory/auto/source', {
            'session_id': self.turn.session_id, 'request_id': self.turn.request_id,
            'message_id': msg, 'text': PREFERENCE, 'expected_memory_revision': 7}))
        self.assertEqual(self.calls[2], ('POST', '/api/memory/auto/save', {
            'ticket_id': 'ticket-fixture', 'quote': PREFERENCE, 'topic_tags': ['先看例子']}))
        [receipt] = self.saved_events()
        self.assertEqual((receipt['session_id'], receipt['request_id'], receipt['memory_id'],
            receipt['version'], receipt['saved_memory_revision']),
            (self.turn.session_id, self.turn.request_id, 'memory-fixture', 1, 7))
        self.assertNotIn('quote', receipt)
        self.assertNotIn('internal-only', json.dumps(self.events))

    async def test_default_off_and_global_memory_disabled_stop_before_inference(self):
        msg = await self.entry()
        for status in ({'enabled': True, 'memory_revision': 7}, {**STATUS, 'enabled': False}):
            self.status = status
            self.calls.clear()
            await auto.save_user_statement(self.context, self.turn, msg)
            self.assertEqual(self.calls, [('GET', '/api/memory/revision', None)])
        self.assertEqual(self.model_inputs, [])
        self.assertEqual(self.saved_events(), [])

    async def test_cookie_browser_cannot_auto_save_even_with_global_opt_in(self):
        self.turn.desktop_authorized = False
        with patch.object(auto, 'MemoryClient') as client:
            await auto.save_user_statement(self.context, self.turn, await self.entry())
        client.assert_not_called()
        self.assertEqual(self.calls, [])
        self.assertEqual(self.model_inputs, [])
        self.assertEqual(self.saved_events(), [])

    async def test_session_recall_and_automatic_writes_are_independent(self):
        for use_memory, allow_proposals in ((False, True), (False, False), (True, False)):
            with self.subTest(use_memory=use_memory, allow_proposals=allow_proposals):
                self.context._ac1_memory_settings.update(use_memory=use_memory, allow_proposals=allow_proposals)
                bind_turn(self.context, self.turn)
                self.calls.clear()
                self.model_inputs.clear()
                self.events.clear()
                await auto.save_user_statement(self.context, self.turn, await self.entry())
                self.assertEqual(len(self.saved_events()), int(allow_proposals))
                if allow_proposals:
                    self.assertEqual(self.calls[-1][1], '/api/memory/auto/save')
                else:
                    self.assertEqual(self.calls, [])
                    self.assertEqual(self.model_inputs, [])

    async def test_wrong_role_previous_request_or_sensitive_source_is_never_submitted(self):
        self.context._ac1_transcript = [
            {'message_id': 'old', 'request_id': 'previous-turn', 'role': 'user', 'content': PREFERENCE}]
        ids = ['old', await self.entry('assistant'), await self.entry(content=f'{PREFERENCE} 密码：secret123')]
        for msg in ids:
            await auto.save_user_statement(self.context, self.turn, msg)
        self.assertEqual(self.calls, [])
        self.assertEqual(self.model_inputs, [])

    async def test_stable_self_statement_does_not_require_a_remember_command(self):
        statement = '我是一名后端开发者。'
        self.answer = {'quote': statement, 'topic_tags': ['后端']}
        await auto.save_user_statement(self.context, self.turn, await self.entry(content=statement))
        self.assertEqual(self.calls[2][2]['quote'], statement)
        self.calls.clear()
        for text in ('我今天在排查 Go 服务。', '我觉得这道题有意思。', '我叫你看一下。'):
            await auto.save_user_statement(self.context, self.turn, await self.entry(content=text))
        self.assertEqual(self.calls, [])

    async def test_rephrasing_or_empty_output_releases_ticket_without_writing(self):
        msg = await self.entry()
        for candidate in ({'quote': '偏爱从例子开始', 'topic_tags': []}, {}):
            self.answer = candidate
            self.calls.clear()
            await auto.save_user_statement(self.context, self.turn, msg)
            self.assertEqual([path for _, path, _ in self.calls], [
                '/api/memory/revision', '/api/memory/auto/source', '/api/memory/source/cancel'])
        self.assertEqual(self.saved_events(), [])

    async def test_duplicate_and_failed_save_are_silent(self):
        msg = await self.entry()
        for saved, released in (({**SAVED, 'saved': False}, False), (GenerationError('MEMORY_REVISION_CHANGED'), True)):
            self.saved = saved
            self.calls.clear()
            await auto.save_user_statement(self.context, self.turn, msg)
            self.assertEqual(self.calls[2][1], '/api/memory/auto/save')
            self.assertEqual(self.saved_events(), [])
            self.assertEqual('/api/memory/source/cancel' in [path for _, path, _ in self.calls], released)

    async def test_native_gemma_wire_never_sends_tools_or_thinking(self):
        llm = object.__new__(ollama_llm.OllamaLLM)
        llm.runtime = load_runtime()
        self.context.agent_engine._llm = llm
        requests = []

        async def native(request):
            requests.append(json.loads(request.content))
            row = {'model': llm.runtime['model'], 'message': {'content': json.dumps(self.answer, ensure_ascii=False)},
                   'done': True, 'done_reason': 'stop', 'eval_count': 26, 'prompt_eval_count': 241}
            return httpx.Response(200, content=json.dumps(row, ensure_ascii=False) + '\n')

        http_client = httpx.AsyncClient
        with patch.object(ollama_llm.httpx, 'AsyncClient', side_effect=lambda **kwargs: http_client(
                transport=httpx.MockTransport(native), **kwargs)):
            await auto.save_user_statement(self.context, self.turn, await self.entry())
        [request] = requests
        self.assertEqual(request['model'], 'gemma4:12b-it-qat')
        self.assertFalse(request['think'])
        self.assertNotIn('tools', request)
        self.assertEqual([row['role'] for row in request['messages']], ['system', 'user'])
        self.assertFalse(request['truncate'])
        self.assertGreaterEqual(request['options']['num_ctx'], 4096)
        self.assertEqual(request['options']['num_predict'], 256)
        self.assertEqual(len(self.saved_events()), 1)

    async def test_stop_closes_inference_and_cancels_the_ticket(self):
        msg = await self.entry()
        started, closed = asyncio.Event(), asyncio.Event()

        async def waiting(*args, **kwargs):
            started.set()
            try:
                await asyncio.Event().wait()
                yield 'unreachable'
            finally:
                closed.set()

        self.context.agent_engine._llm.chat_completion = waiting
        task = asyncio.create_task(auto.save_user_statement(self.context, self.turn, msg))
        await asyncio.wait_for(started.wait(), 1)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertTrue(closed.is_set())
        self.assertEqual([path for _, path, _ in self.calls], [
            '/api/memory/revision', '/api/memory/auto/source', '/api/memory/source/cancel'])

    async def test_session_change_before_save_releases_ticket(self):
        msg = await self.entry()
        original = self.complete

        async def changed(*args, **kwargs):
            async for item in original(*args, **kwargs):
                yield item
            self.context._ac1_memory_settings['revision'] += 1

        self.context.agent_engine._llm.chat_completion = changed
        await auto.save_user_statement(self.context, self.turn, msg)
        self.assertEqual(self.calls[-1][1], '/api/memory/source/cancel')
        self.assertNotIn('/api/memory/auto/save', [path for _, path, _ in self.calls])

    async def test_completed_voice_or_text_pipeline_extracts_after_real_answer_only(self):
        async def chat(_input):
            self.turn.final_content_seen = True
            yield SentenceOutput(DisplayText('ANSWER'), 'ANSWER', Actions())

        async def finalized(**_kwargs):
            self.assertEqual(self.calls, [])

        self.answer = {
            'dialogue_style': '偏好先看例子再听原理，表达简洁直接',
            'dialogue_style_traits': ['先看例子', '简洁直接'],
            'memories': [{'type': 'preference', 'content': '用户学习时喜欢先看例子再讲原理。', 'topic_tags': ['学习方式']}],
        }
        self.context.agent_engine.chat = chat
        self.patchers.enter_context(patch.object(single, 'process_user_input', AsyncMock(return_value=PREFERENCE)))
        self.patchers.enter_context(patch.object(single, 'process_agent_output', AsyncMock(return_value='ANSWER')))
        self.patchers.enter_context(patch.object(single, 'finalize_conversation_turn', side_effect=finalized))
        result = await single.process_single_conversation(self.context, self.send, 'fixture', b'synthetic microphone',
            metadata={'_mt1_turn': self.turn})
        self.assertEqual(result, 'ANSWER')
        # Reply finishes immediately without blocking on reflection; reflection runs in background task.
        self.assertEqual(self.events[-1]['state'], 'completed')
        task = getattr(self.context, '_ac1_reflect_task', None)
        self.assertIsNotNone(task)
        await task
        paths = [path for _, path, _ in self.calls]
        self.assertEqual(paths, ['/api/memory/auto/context', '/api/memory/auto/reflect'])
        reflect_payload = self.calls[-1][2]
        self.assertIn('先看例子', reflect_payload['dialogue_style'])
        self.assertEqual(reflect_payload['memories'][0]['content'], '用户学习时喜欢先看例子再讲原理。')

    async def test_reflection_sanitizes_fences_and_unsafe_items_and_cancels_on_new_turn(self):
        self.existing_memories = [{'id': 'old-1', 'type': 'summary', 'content': '用户养了一只猫', 'source_kind': 'auto_summary'}]
        async def fenced_complete(messages, *, system, tools):
            turn = current_turn()
            self.model_inputs.append((messages, system, tools, turn))
            yield '```json\n' + json.dumps({
                'dialogue_style': '喜欢轻松直接、少说废话的沟通方式',
                'dialogue_style_traits': ['直接简洁', '带点幽默'],
                'memories': [
                    {'type': 'summary', 'content': '用户的 api_key: sk-secret123456', 'topic_tags': []},
                    {'type': 'summary', 'content': '用户养了一只叫咪咪的布偶猫。', 'topic_tags': ['宠物'], 'replace_id': 'old-1'},
                ],
            }, ensure_ascii=False) + '\n```'
            turn.final_content_seen = True

        self.context.agent_engine._llm = SimpleNamespace(chat_completion=fenced_complete)
        outcome = await auto.reflect_conversation(
            self.context,
            session_id=self.turn.session_id,
            request_id=self.turn.request_id,
            desktop_authorized=True,
            allow_proposals=True,
            pairs=[{'user': '我家布偶猫叫咪咪，以后说话直接点别太啰嗦', 'assistant': '好呀，记住了～'}],
        )
        self.assertIsNotNone(outcome)
        body = self.calls[-1][2]
        self.assertEqual(len(body['memories']), 1)
        self.assertEqual(body['memories'][0]['replace_id'], 'old-1')
        self.assertIn('咪咪', body['memories'][0]['content'])
        self.assertIn('直接', body['dialogue_style'])

        # Relevant tools never expose legacy manual memory_propose in chat.
        tools = [{'type': 'function', 'function': {'name': name}} for name in ('memory_propose', 'memory_list', 'web_search')]
        selected = ollama_llm.relevant_tools(tools, [{'role': 'user', 'content': '记住我喜欢吃辣'}])
        self.assertNotIn('memory_propose', [t['function']['name'] for t in selected])

    async def test_basic_memory_agent_preserves_chat_memory_when_bundle_subset_evolves(self):
        from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
        from src.open_llm_vtuber.ac1_generation import turn_scope
        agent = object.__new__(BasicMemoryAgent)
        agent._memory = [{'role': 'user', 'content': '第一轮问题'}, {'role': 'assistant', 'content': '第一轮回答'}]
        agent._conversation_summary = '已有摘要'
        agent._to_text_prompt = lambda x: x
        bundles = [
            {'enabled': True, 'memory_revision': 7, 'items': []},
            {'enabled': True, 'memory_revision': 7, 'items': [{'id': 'm1', 'version': 1, 'type': 'summary', 'short_content': '用户喜欢火锅', 'source_kind': 'auto_summary', 'source_status': 'automatically_summarized_memory', 'scope': {'kind': 'personal'}, 'reason': 'auto_summarized_context'}]},
            {'enabled': True, 'memory_revision': 8, 'items': []},
        ]
        idx = {'n': 0}
        async def fake_bundle(query, session_id, limit, projects):
            item = bundles[idx['n']]
            idx['n'] += 1
            return item
        def make_turn(req_id):
            t = GenerationTurn(req_id, self.turn.session_id, 'normal', generation_profile('normal', BASE), desktop_authorized=True)
            t.sender = self.send
            return t
        client = SimpleNamespace(bundle=fake_bundle, revision=AsyncMock(side_effect=[7, 7, 7, 7, 8, 8]))
        with patch('src.open_llm_vtuber.ac1_memory_client.MemoryClient', return_value=client):
            with turn_scope(make_turn('turn-rev-1')):
                await agent._accepted_memory_context('q1')
                self.assertEqual(len(agent._memory), 2)
            # Same revision, newly auto-saved memory appears -> keep current chat context!
            with turn_scope(make_turn('turn-rev-2')):
                await agent._accepted_memory_context('q2')
                self.assertEqual(len(agent._memory), 2)
                self.assertEqual(agent._conversation_summary, '已有摘要')
            # Revision bumped (e.g. user reset memory) -> immediately wipe working memory!
            with turn_scope(make_turn('turn-rev-3')):
                await agent._accepted_memory_context('q3')
                self.assertEqual(agent._memory, [])
                self.assertEqual(agent._conversation_summary, '')

    async def test_pipeline_skips_proactive_multimodal_and_incomplete_turns(self):
        async def chat(_input):
            self.turn.final_content_seen = True
            yield SentenceOutput(DisplayText('ANSWER'), 'ANSWER', Actions())

        self.context.agent_engine.chat = chat
        self.patchers.enter_context(patch.object(single, 'process_user_input', AsyncMock(return_value=PREFERENCE)))
        self.patchers.enter_context(patch.object(single, 'process_agent_output', AsyncMock(return_value='ANSWER')))
        self.patchers.enter_context(patch.object(single, 'finalize_conversation_turn', AsyncMock()))
        for metadata, images, state in [({'skip_memory': True, 'skip_history': True}, None, 'completed'),
                ({}, [{'data': 'synthetic image'}], 'completed'), ({}, None, 'budget_exceeded')]:
            self.turn = GenerationTurn('request-fixture', 'session-fixture', 'normal', generation_profile('normal', BASE),
                                       desktop_authorized=True)
            self.turn.completion_state = state
            await single.process_single_conversation(self.context, self.send, 'fixture', PREFERENCE, images=images,
                metadata={'_mt1_turn': self.turn, **metadata})
        self.assertEqual(self.calls, [])
        self.assertEqual(self.saved_events(), [])


if __name__ == '__main__':
    unittest.main(verbosity=2)
