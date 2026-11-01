"""C03: isolated real Core UDS + independent flags + mocked native payload.

No production XDG state, model request, service restart or user setting is used.
Run with the backend Python environment; the fixture child uses Core's venv.
"""
import asyncio
from contextlib import asynccontextmanager
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

BASE = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(BASE), str(BASE / 'upstream/Open-LLM-VTuber')]


def core_worker(root):
    # This branch imports only dependencies installed in the Core environment.
    import uvicorn
    from astra_core.core import Core
    from astra_core.security import write_secret
    from astra_core.server import create_app
    from mt1_runtime import load_mt1
    root = Path(root)
    runtime = root / 'run'
    runtime.mkdir(mode=0o700)
    write_secret(runtime / 'memory.token', 'fixture-backend-only-token')
    core = Core(root / 'data', mt1_flags=lambda: load_mt1(root))
    app = create_app(core, 'fixture-ui-token', 'fixture-tools-token',
                     scheduler=False, memory_token='fixture-backend-only-token')
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.bind(str(runtime / 'core.sock'))
    (runtime / 'core.sock').chmod(0o600)
    try:
        uvicorn.Server(uvicorn.Config(app, log_level='critical', access_log=False)).run(sockets=[sock])
    finally:
        sock.close()


if __name__ == '__main__' and len(sys.argv) == 3 and sys.argv[1] == '--core-worker':
    core_worker(sys.argv[2])
    raise SystemExit(0)


import httpx
from mt1_runtime import defaults, generation_profile
from src.open_llm_vtuber.ac1_generation import GenerationTurn, turn_scope
from src.open_llm_vtuber.ac1_memory_client import MemoryClient
from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
from src.open_llm_vtuber.agent.stateless_llm import ollama_llm as native


CFG = {'model': 'gemma4:12b-it-qat',
       'digest': '38044be4f923e5a55264ed7df4eaac2676651a905f735197c504045140c02bd3',
       'base_url': 'http://127.0.0.1:11434', 'chat_url': 'http://127.0.0.1:11434/api/chat',
       'num_ctx': 4096, 'num_predict': 768, 'think': False,
       'temperature': 1.0, 'top_p': 0.95, 'top_k': 64, 'keep_alive': 300}
SYNTHETIC_PREFERENCE = '例子优先Go，先例子再原理'


def save_flags(root, value):
    path = root / 'config' / 'mt1.json'
    path.parent.mkdir(mode=0o700, exist_ok=True)
    path.write_text(json.dumps(value))
    path.chmod(0o600)


@asynccontextmanager
async def isolated_flags_core():
    with tempfile.TemporaryDirectory(prefix='mt1-flags-') as directory:
        root = Path(directory)
        flags = defaults()
        save_flags(root, flags)
        process = subprocess.Popen(
            [str(BASE / 'services/core/.venv/bin/python'), str(Path(__file__).resolve()), '--core-worker', str(root)],
            cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        client = MemoryClient(root / 'run')
        try:
            for _ in range(200):
                if process.poll() is not None:
                    raise AssertionError('FIXTURE_CORE_FAILED')
                try:
                    await client.revision()
                    break
                except Exception:
                    await asyncio.sleep(.025)
            else:
                raise AssertionError('FIXTURE_CORE_NOT_READY')

            async def ui(action=None, params=None):
                async with httpx.AsyncClient(
                    transport=httpx.AsyncHTTPTransport(uds=str(root / 'run/core.sock')),
                    base_url='http://astra-core', trust_env=False, timeout=5,
                ) as connection:
                    headers = {'Authorization': 'Bearer fixture-ui-token'}
                    response = await connection.post('/api/action', headers=headers, json={'action': action, 'params': params or {}}) if action else await connection.get('/api/state', headers=headers)
                result = response.json()
                assert result['ok'], result['error_code']
                return result['data']

            yield root, flags, client, ui
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    await asyncio.to_thread(process.wait, 10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    await asyncio.to_thread(process.wait)


class IndependentFlags(unittest.IsolatedAsyncioTestCase):
    async def exercise(self, disabled, mode, expected_memory):
        async with isolated_flags_core() as (root, flags, client, ui):
            self.assertFalse((await ui())['settings']['enable_memory'])
            await ui('settings.update', {'enable_memory': True})
            proposal = await ui('memory.propose', {'type': 'preference', 'content': SYNTHETIC_PREFERENCE})
            formal = await ui('memory.accept', {'proposal_id': proposal['id'],
                'expected_version': proposal['version'], 'content_hash': proposal['content_hash']})
            flags[disabled] = False
            save_flags(root, flags)
            profile = generation_profile(mode, root)
            turn = GenerationTurn('fixture_flags_' + mode, 'fixture-session', mode, profile, profile['max_rounds'])
            events, payloads = [], []
            async def send(serial): events.append(json.loads(serial))
            turn.sender = send
            agent = object.__new__(BasicMemoryAgent)
            agent._memory = []
            agent._to_text_prompt = lambda value: value
            question = '请按我平时习惯解释Go互斥锁'
            original_client = httpx.AsyncClient

            async def mock_native(request):
                self.assertEqual(request.url.path, '/api/chat')
                payload = json.loads(request.content)
                payloads.append(payload)
                message = {'content': '合成最终回答。'}
                if payload['think']:
                    message['thinking'] = 'SYNTHETIC_FLAGS_PRIVATE_THOUGHT'
                row = {'model': CFG['model'], 'message': message, 'done': True,
                       'done_reason': 'stop', 'eval_count': 8, 'prompt_eval_count': 400}
                return httpx.Response(200, content=json.dumps(row, ensure_ascii=False).encode() + b'\n')

            def factory(**kwargs):
                # Only Core's explicit Unix transport remains real. Every
                # native-model request is intercepted; there is no fallback.
                if 'transport' not in kwargs:
                    kwargs['transport'] = httpx.MockTransport(mock_native)
                return original_client(**kwargs)

            try:
                with patch('src.open_llm_vtuber.ac1_memory_client.MemoryClient', return_value=client), \
                     patch.object(native, 'load_runtime', return_value=CFG), \
                     patch.object(native.httpx, 'AsyncClient', side_effect=factory), turn_scope(turn):
                    memory = await agent._accepted_memory_context(question)
                    llm = native.OllamaLLM(CFG['model'], CFG['base_url'])
                    answer = [item async for item in llm.chat_completion(
                        [{'role': 'user', 'content': question}], system='合成系统。\n' + memory, tools=None)]
                self.assertEqual(len(payloads), 1)
                self.assertIs(payloads[0]['think'], mode == 'deep')
                self.assertEqual(payloads[0]['model'], CFG['model'])
                self.assertEqual(payloads[0]['options']['num_ctx'], 4096)
                memory_in_payload = SYNTHETIC_PREFERENCE in json.dumps(payloads[0]['messages'], ensure_ascii=False)
                self.assertEqual(memory_in_payload, expected_memory)
                self.assertEqual(bool(turn.memory_bundle['items']), expected_memory)
                if expected_memory:
                    self.assertEqual(turn.memory_bundle['items'][0]['id'], formal['id'])
                    self.assertEqual(turn.memory_bundle['items'][0]['version'], formal['version'])
                else:
                    self.assertEqual(profile['memory_tokens'], 0)
                self.assertIn('合成最终回答。', answer)
                self.assertNotIn('SYNTHETIC_FLAGS_PRIVATE_THOUGHT', json.dumps(events + answer))
                state = await ui()
                self.assertTrue(state['settings']['enable_memory'])
                self.assertEqual(state['memories'][0]['id'], formal['id'])
                self.assertEqual(state['memories'][0]['content'], SYNTHETIC_PREFERENCE)
                self.assertIs(flags['memory_enabled'], disabled != 'memory_enabled')
                self.assertIs(flags['thinking_enabled'], disabled != 'thinking_enabled')
            finally:
                turn.close()

    async def test_memory_feature_off_still_sends_native_deep_thinking_without_memory(self):
        await self.exercise('memory_enabled', 'deep', False)

    async def test_thinking_feature_off_still_injects_accepted_memory_into_normal_payload(self):
        await self.exercise('thinking_enabled', 'normal', True)


if __name__ == '__main__':
    unittest.main(verbosity=2)
