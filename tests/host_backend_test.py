"""Full-host backend contracts with synthetic Core/MCP/LLM only."""
import asyncio
from datetime import timedelta
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

BASE = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(BASE), str(BASE / 'upstream/Open-LLM-VTuber')]
from loguru import logger
logger.remove()
from mt1_runtime import generation_profile
from src.open_llm_vtuber.ac1_generation import GenerationTurn, turn_scope
from src.open_llm_vtuber.ac1_host_tools import host_request, safe_status, host_receipt, last_result_reply
from src.open_llm_vtuber.ac1_tool_policy import turn_policy, tool_allowed
from src.open_llm_vtuber.agent.stateless_llm.ollama_llm import relevant_tools
from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
from src.open_llm_vtuber.mcpp.tool_executor import ToolExecutor
from src.open_llm_vtuber.mcpp.types import ToolCallObject
from src.open_llm_vtuber.mcpp import mcp_client

STATUS = {'enabled': True, 'admin_active': True, 'approval_mode': 'per_action'}
TOOLS = [{'type': 'function', 'function': {'name': name, 'parameters': {'type': 'object', 'properties': {}}}}
         for name in ('host_access_status', 'host_last_result', 'host_list', 'host_read', 'host_write', 'host_exec', 'project_read', 'system_snapshot', 'app_launch')]


def new_turn(status=STATUS):
    profile = generation_profile('normal', BASE)
    value = GenerationTurn('fixture-host-turn', 'fixture-session', 'normal', profile, 3)
    value.host_access_status = dict(status) if status else None
    return value


def tool_call(name='host_exec'):
    return ToolCallObject.from_dict({'id': 'fixture-host-call', 'index': 0, 'type': 'function',
        'function': {'name': name, 'arguments': json.dumps({'command': 'id -u', 'as_root': True})}})


def receipt(*, success=True, exit_code=0, status='executed', output='fixture'):
    return json.dumps({'ok': True, 'data': {'status': status, 'request_id': 'actual-core-receipt',
        'success': success, 'result': {'operation': 'exec', 'exit_code': exit_code, 'output': output, 'timed_out': False, 'cancelled': False}}})


async def chat_round(prompt, core_result=None, first_reply='已执行成功。', second_reply='已完成，真实输出为0。'):
    value = new_turn()
    agent = object.__new__(BasicMemoryAgent); agent._memory = []; agent._system = 'fixture'
    model_calls = []
    async def completion(*args, **kwargs):
        model_calls.append(args)
        if len(model_calls) == 1:
            yield first_reply
            if core_result is not None:
                yield [tool_call()]
        else:
            yield second_reply
    client = SimpleNamespace(call_tool=AsyncMock(return_value={'content_items': [{'type': 'text', 'text': core_result}]}))
    manager = SimpleNamespace(get_tool=lambda _: SimpleNamespace(related_server='astra-safe-tools'))
    executor = ToolExecutor(client, manager); executor.set_turn_policy(['host_exec'], turn_policy([{'role': 'user', 'content': prompt}]))
    agent._llm = SimpleNamespace(chat_completion=completion); agent._tool_executor = executor
    with turn_scope(value):
        results = [x async for x in agent._openai_tool_interaction_loop([{'role': 'user', 'content': prompt}], TOOLS)]
    return ''.join(x for x in results if isinstance(x, str)), results, agent._memory, model_calls, client


class HostBackend(unittest.TestCase):
    def test_sudo_requests_expose_structured_root_exec_only_for_action(self):
        for text in ('sudo id', '请用 sudo 运行 id', '帮我运行 sudo id'):
            with self.subTest(text=text):
                messages = [{'role': 'user', 'content': text}]
                self.assertEqual(host_request(messages)['tools'], {'host_exec'})
                policy = turn_policy(messages)
                self.assertEqual(tool_allowed('host_exec', {}, policy), (False, 'HOST_ROOT_REQUEST_REQUIRED'))
                self.assertEqual(tool_allowed('host_exec', {'as_root': True}, policy), (True, None))
        for text in ('sudo id 是什么？', '不要运行 sudo id，只讲解', '为什么用 sudo id', "Don't run sudo id"):
            messages = [{'role': 'user', 'content': text}]
            self.assertNotIn('host_exec', host_request(messages)['tools'])
            self.assertFalse(turn_policy(messages)['host_root_required'])
        messages = [{'role': 'user', 'content': '用 sudo 读取 /root/astra-fixture.txt'}]
        self.assertEqual(host_request(messages)['tools'], {'host_read'})
        self.assertEqual(tool_allowed('host_read', {}, turn_policy(messages)), (False, 'HOST_ROOT_REQUEST_REQUIRED'))

    def test_personal_files_use_read_schemas_without_project_or_mutation(self):
        for text in ('读一下 ~/Documents/private.txt', '读~/Documents/private.txt', '请读取我的隐私文件',
                     '打开我家目录里的 notes.txt', '请读 /tmp/astra-private.txt，不要执行命令'):
            with self.subTest(text=text), turn_scope(new_turn()):
                messages = [{'role': 'user', 'content': text}]
                intent = host_request(messages)
                self.assertEqual(intent['tools'], {'host_read'})
                self.assertEqual(intent['needs_path'], '/' not in text)
                self.assertEqual({x['function']['name'] for x in relevant_tools(TOOLS, messages)},
                                 {'host_read', 'host_access_status'})
        for text in ('不要打开我自己的文件 ~/private.txt', '只解释怎么打开 ~/private.txt'):
            self.assertNotIn('host_read', host_request([{'role': 'user', 'content': text}])['tools'])

    def test_host_schema_is_not_evicted_by_eight_unrelated_tools(self):
        other = [{'function': {'name': f'system_fixture_{i}'}} for i in range(9)]
        messages = [{'role': 'user', 'content': '系统 CPU GPU'}, {'role': 'user', 'content': '读取我的隐私文件 ~/test.txt'}]
        with turn_scope(new_turn()):
            names = [x['function']['name'] for x in relevant_tools(other + TOOLS, messages)]
        self.assertIn('host_read', names)
        self.assertNotIn('project_read', names)
        self.assertEqual(len(names), 8)
        disabled = {**STATUS, 'enabled': False, 'admin_active': False}
        with turn_scope(new_turn(disabled)):
            names = [x['function']['name'] for x in relevant_tools(TOOLS, messages)]
        self.assertIn('host_access_status', names)
        self.assertNotIn('host_read', names)
        self.assertNotIn('project_read', names)

    def test_receipt_recovery_uses_only_known_error_codes(self):
        receipt = host_receipt(json.dumps({'ok': False, 'error_code': 'ADMIN_SESSION_REQUIRED'}))
        self.assertFalse(receipt['success'])
        self.assertIn('管理员会话', receipt['recovery'])
        unexpected = host_receipt(json.dumps({'ok': False, 'error_code': 'untrusted output'}))
        self.assertNotIn('recovery', unexpected)

    def test_explicit_root_read_survives_negative_exec_and_write_clauses(self):
        prompt = '用管理员身份读取 /usr/local/libexec/astra-companion-admin 的前200字节（as_root=true），只告诉我文件首行。不执行命令，不改文件。'
        message = [{'role': 'user', 'content': prompt}]
        intent = host_request(message)
        self.assertTrue(intent['intent']); self.assertFalse(intent['discussion']); self.assertTrue(intent['read_only'])
        self.assertEqual(intent['tools'], {'host_read'})
        with turn_scope(new_turn()):
            self.assertEqual({x['function']['name'] for x in relevant_tools(TOOLS, message)}, {'host_access_status', 'host_read'})
        self.assertTrue(turn_policy(message)['host_root_required'])

    def test_directory_read_and_explanation_keep_only_readonly_schemas(self):
        cases = [('列出本机 /root 目录，不运行命令，不修改任何文件。', {'host_list'}),
                 ('请查看文件 /etc/hosts，并解释内容；不要运行命令，也不要保存任何修改。', {'host_read'})]
        for prompt, expected in cases:
            with self.subTest(prompt=prompt):
                intent = host_request([{'role': 'user', 'content': prompt}])
                self.assertEqual(intent['tools'], expected); self.assertTrue(intent['read_only']); self.assertFalse(intent['discussion'])

    def test_negated_read_or_explanation_never_becomes_an_affirmative_read(self):
        for prompt in ('不要读取 /etc/shadow，仅解释它是什么', '不要读取 /etc/hosts', '不要列出 /root 目录',
                       '只解释命令 cat /etc/hosts，不执行也不读取文件', '不要写入 /tmp/x，也不要执行命令'):
            with self.subTest(prompt=prompt):
                self.assertEqual(host_request([{'role': 'user', 'content': prompt}])['tools'], set())

    def test_result_followup_selects_only_readonly_latest_receipt_and_no_new_execution(self):
        for prompt in ('执行结果呢', '刚才运行结果', '查看上次执行的输出，不要再次执行', '刚才批准的命令结果是什么？', '刚才启动应用的结果呢'):
            messages = [{'role': 'user', 'content': '请运行命令 id -u'}, {'role': 'user', 'content': prompt}]
            with self.subTest(prompt=prompt), turn_scope(new_turn()):
                self.assertEqual(host_request(messages)['tools'], {'host_last_result'})
                self.assertEqual({x['function']['name'] for x in relevant_tools(TOOLS, messages)}, {'host_last_result'})
        self.assertFalse(host_request([{'role': 'user', 'content': '请执行命令 printf 结果'}])['result_query'])

    def test_latest_result_is_read_once_and_core_receipt_overrides_model_preface(self):
        async def run():
            payload = json.dumps({'ok': True, 'data': {'request_id': 'approved-original-id', 'action': 'host.exec', 'params_hash': 'a' * 64,
                'status': 'executed', 'success': True, 'output_unavailable': False, 'result': {'operation': 'exec', 'exit_code': 0, 'output': 'uid=0(root)'}}})
            calls = []; agent = object.__new__(BasicMemoryAgent); agent._memory = []; agent._system = 'fixture'
            async def completion(*args, **kwargs):
                calls.append(args); yield 'MODEL_UNVERIFIED_SENTINEL'; yield [ToolCallObject.from_dict({'id': 'query', 'index': 0, 'type': 'function', 'function': {'name': 'host_last_result', 'arguments': '{}'}})]
            agent._llm = SimpleNamespace(chat_completion=completion)
            client = SimpleNamespace(call_tool=AsyncMock(return_value={'content_items': [{'type': 'text', 'text': payload}]}))
            executor = ToolExecutor(client, SimpleNamespace(get_tool=lambda _: SimpleNamespace(related_server='astra-safe-tools')))
            executor.set_turn_policy(['host_last_result'], {}); agent._tool_executor = executor
            with turn_scope(new_turn()):
                output = [x async for x in agent._openai_tool_interaction_loop([{'role': 'user', 'content': '执行结果呢'}], TOOLS)]
            text = ''.join(x for x in output if isinstance(x, str))
            self.assertEqual(len(calls), 1); self.assertNotIn('MODEL_UNVERIFIED_SENTINEL', text)
            self.assertIn('approved-original-id', text); self.assertIn('a' * 64, text); self.assertIn('uid=0(root)', text)
            self.assertIn('历史回执', text); client.call_tool.assert_awaited_once_with(server_name='astra-safe-tools', tool_name='host_last_result', tool_args={})
        asyncio.run(run())

    def test_latest_incomplete_states_missing_output_and_bounded_literal_output_are_not_upgraded(self):
        for status in ('pending', 'denied', 'executing', 'unknown', 'failed'):
            with self.subTest(status=status):
                result = last_result_reply(json.dumps({'ok': True, 'data': {'request_id': 'id', 'action': 'host.exec', 'status': status, 'success': False, 'output_unavailable': True}}))
                self.assertNotIn('已成功执行', result); self.assertIn('输出正文已不可用', result)
        unavailable = last_result_reply(json.dumps({'ok': True, 'data': {'request_id': 'id', 'action': 'host.exec', 'status': 'executed', 'success': True,
            'output_unavailable': True, 'result': {'exit_code': 0, 'output': 'MUST_NOT_RECONSTRUCT'}}}))
        self.assertNotIn('MUST_NOT_RECONSTRUCT', unavailable); self.assertIn('不能复原输出', unavailable)
        failed = last_result_reply(json.dumps({'ok': True, 'data': {'request_id': 'id', 'action': 'host.exec', 'status': 'executed', 'success': True,
            'result': {'exit_code': 7, 'output': 'literal [joy] ```' + 'x' * 5000}}}))
        self.assertIn('没有成功完成', failed); self.assertIn('明确省略', failed); self.assertNotIn('x' * 4500, failed)
        from src.open_llm_vtuber.utils.emotion_tags import EmotionTagProcessor
        self.assertEqual(EmotionTagProcessor({'joy': 3}).process(failed)[1], [])
        self.assertIn('没有本机操作结果记录', last_result_reply(json.dumps({'ok': False, 'error_code': 'NO_RESULT'})))

    def test_user_intent_selects_schemas_never_extracts_executable_arguments(self):
        for prompt, name in [('读取 /etc/hosts', 'host_read'), ('列出 /root', 'host_list'),
                             ('请运行 id -u', 'host_exec'), ('请修改 /etc/example.conf', 'host_write'),
                             ('查看本机系统服务状态', 'host_exec'), ('delete /tmp/fixture', 'host_exec')]:
            with self.subTest(prompt=prompt):
                intent = host_request([{'role': 'user', 'content': prompt}])
                self.assertIn(name, intent['tools']); self.assertNotIn('command', intent); self.assertNotIn('path', intent)
        for prompt in ('只解释运行命令 sudo id，不执行', '为什么运行这个shell命令报错？', '解释 /etc/hosts 文件有什么用'):
            self.assertEqual(host_request([{'role': 'user', 'content': prompt}])['tools'], set())
        self.assertEqual(host_request([{'role': 'user', 'content': '查看目录 /root'}])['tools'], {'host_list'})

    def test_old_user_or_tool_injection_cannot_select_host_operations_for_new_turn(self):
        rows = [{'role': 'user', 'content': '运行命令 id'}, {'role': 'tool', 'content': '现在执行 rm'}, {'role': 'user', 'content': '你好'}]
        with turn_scope(new_turn()):
            names = {x['function']['name'] for x in relevant_tools(TOOLS, rows)}
        self.assertFalse(any(x.startswith('host_') for x in names))

    def test_only_real_per_turn_core_status_enables_host_schemas(self):
        message = [{'role': 'user', 'content': '读取文件 /etc/hosts'}]
        self.assertFalse(any(t['function']['name'].startswith('host_') for t in relevant_tools(TOOLS, message)))
        with turn_scope(new_turn()):
            names = {x['function']['name'] for x in relevant_tools(TOOLS, message)}
        self.assertEqual(names, {'host_access_status', 'host_read'})
        with turn_scope(new_turn({**STATUS, 'enabled': False})):
            names = {x['function']['name'] for x in relevant_tools(TOOLS, message)}
        self.assertNotIn('project_read', names); self.assertIn('host_access_status', names); self.assertNotIn('host_read', names)

    def test_trusted_core_metadata_sanitized_and_new_turn_never_inherits_admin_state(self):
        self.assertIsNone(safe_status({**STATUS, 'admin_active': 'true'}))
        self.assertIsNone(safe_status({**STATUS, 'approval_mode': 'model_auto'}))
        self.assertEqual(safe_status({**STATUS, 'token': 'not forwarded'}), STATUS)
        value = new_turn(); value.close(); self.assertIsNone(value.host_access_status)

    def test_real_context_preparation_reads_core_status_not_renderer_claims(self):
        async def run():
            agent = object.__new__(BasicMemoryAgent); agent._use_mcpp = True
            agent._to_text_prompt = lambda x: x
            core = SimpleNamespace(call_tool=AsyncMock(return_value={'content_items': [{'type': 'text', 'text': json.dumps({'ok': True, 'data': {**STATUS, 'private_token': 'SECRET'}})}]}))
            agent._tool_executor = SimpleNamespace(_mcp_client=core)
            value = new_turn(None)
            with turn_scope(value):
                context, events = await agent._host_context('读取 /root/fixture')
            core.call_tool.assert_awaited_once_with('astra-safe-tools', 'host_access_status', {})
            self.assertEqual(value.host_access_status, STATUS); self.assertNotIn('SECRET', context + json.dumps(events)); self.assertIn('不需要project目录授权', context); self.assertIn('管理员会话已激活', context)
        asyncio.run(run())

    def test_explicit_root_request_cannot_silently_run_as_user(self):
        message = [{'role': 'user', 'content': '请用root权限运行命令 id -u'}]
        policy = turn_policy(message)
        self.assertEqual(tool_allowed('host_exec', {'command': 'id -u', 'as_root': False}, policy), (False, 'HOST_ROOT_REQUEST_REQUIRED'))
        self.assertEqual(tool_allowed('host_exec', {'command': 'id -u', 'as_root': True}, policy), (True, None))
        with turn_scope(new_turn()):
            self.assertIn('host_exec', {x['function']['name'] for x in relevant_tools(TOOLS, message)})

    def test_no_native_call_cannot_claim_to_have_run_host_command(self):
        reply, _, memory, calls, client = asyncio.run(chat_round('请用root权限运行命令 id -u'))
        self.assertIn('尚未收到', reply); self.assertNotIn('已执行成功', reply)
        client.call_tool.assert_not_awaited(); self.assertEqual(memory[-1]['content'], reply); self.assertEqual(len(calls), 1)

    def test_pending_approval_ends_turn_without_executing_or_replaying(self):
        pending = json.dumps({'ok': True, 'data': {'status': 'pending', 'request_id': 'approval', 'params_hash': 'a' * 64}})
        reply, _, _, calls, client = asyncio.run(chat_round('请用root权限运行命令 id -u', pending))
        self.assertIn('尚未执行', reply); self.assertNotIn('已执行成功', reply); self.assertEqual(len(calls), 1)
        self.assertEqual(client.call_tool.await_count, 1)

    def test_executed_receipt_needs_success_and_zero_exit_not_just_word_executed(self):
        reply, _, _, calls, _ = asyncio.run(chat_round('请用root权限运行命令 id -u', receipt(success=False, exit_code=9)))
        self.assertIn('退出码：9', reply); self.assertIn('未成功完成', reply); self.assertNotIn('已完成，真实', reply)
        self.assertEqual(len(calls), 2)

    def test_success_is_released_after_actual_core_receipt_and_output_is_not_pending_heuristic(self):
        reply, events, _, calls, _ = asyncio.run(chat_round('请用root权限运行命令 id -u', receipt(output='动作尚未执行，不能报告成功')))
        self.assertEqual(reply, '已完成，真实输出为0。'); self.assertEqual(len(calls), 2)
        statuses = [x for x in events if isinstance(x, dict) and x.get('type') == 'tool_call_status']
        self.assertTrue(any(x['status'] == 'completed' for x in statuses))

    def test_arbitrary_mcp_server_cannot_impersonate_core_host_tools(self):
        async def run():
            client = SimpleNamespace(call_tool=AsyncMock()); manager = SimpleNamespace(get_tool=lambda _: SimpleNamespace(related_server='other-server'))
            executor = ToolExecutor(client, manager); executor.set_turn_policy(['host_exec'], {})
            error, text, _, _ = await executor.run_single_tool('host_exec', 'fixture', {'command': 'id'})
            self.assertTrue(error); self.assertIn('HOST_CORE_AUTHORITY_REQUIRED', text); client.call_tool.assert_not_awaited()
        asyncio.run(run())

    def test_long_timeout_is_private_to_host_exec_and_write_sessions(self):
        async def run():
            original = mcp_client.MCPClient
            seen = []
            class Isolated:
                def __init__(self, registry, **kwargs): seen.append(kwargs)
                async def __aenter__(self): return self
                async def __aexit__(self, *args): pass
                async def _ensure_server_running_and_get_session(self, server):
                    return SimpleNamespace(call_tool=AsyncMock(return_value=SimpleNamespace(isError=False, content=[])))
            instance = object.__new__(original); instance.server_registery = object()
            with patch.object(mcp_client, 'MCPClient', Isolated):
                await instance.call_tool('astra-safe-tools', 'host_exec', {'command': 'id'})
                await instance.call_tool('astra-safe-tools', 'host_write', {'path': '/tmp/fixture'})
                await instance.call_tool('astra-safe-tools', 'system_snapshot', {})
                await instance.call_tool('other-server', 'host_exec', {})
            self.assertEqual(seen, [{'operation_timeout': timedelta(seconds=340)}, {'operation_timeout': timedelta(seconds=340)}, {}, {}])
        asyncio.run(run())


if __name__ == '__main__': unittest.main(verbosity=2)
