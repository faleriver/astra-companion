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
        self.assertEqual(internal.profile['num_ctx'], 4096)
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
        self.assertEqual(request['options']['num_ctx'], 4096)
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

        self.context.agent_engine.chat = chat
        self.patchers.enter_context(patch.object(single, 'process_user_input', AsyncMock(return_value=PREFERENCE)))
        self.patchers.enter_context(patch.object(single, 'process_agent_output', AsyncMock(return_value='ANSWER')))
        self.patchers.enter_context(patch.object(single, 'finalize_conversation_turn', side_effect=finalized))
        result = await single.process_single_conversation(self.context, self.send, 'fixture', b'synthetic microphone',
            metadata={'_mt1_turn': self.turn})
        self.assertEqual(result, 'ANSWER')
        self.assertEqual(len(self.saved_events()), 1)
        kinds = [event['type'] for event in self.events]
        receipt_index = kinds.index('memory-auto-saved')
        self.assertIn('transcript-entry', kinds[:receipt_index])
        self.assertEqual(self.events[-1]['state'], 'completed')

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
