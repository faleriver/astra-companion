"""Meaningful AC1 backend boundary regressions; no real user content or network."""
import asyncio
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND = Path(__file__).resolve().parents[1] / 'upstream/Open-LLM-VTuber'
sys.path.insert(0, str(BACKEND))
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route, WebSocketRoute
from starlette.testclient import TestClient
from src.open_llm_vtuber.ac1_runtime import LocalAuthMiddleware, optional_asr, optional_tts, DisabledTTS, enforce_local_config
from src.open_llm_vtuber.config_manager import validate_config, read_yaml
from src.open_llm_vtuber import chat_history_manager as history

TOKEN = 'test-only-token-abcdefghijklmnopqrstuvwxyz-0123456789'
CODE = 'test-only-bootstrap-code'

class BackendSecurity(unittest.TestCase):
    def setUp(self):
        async def ok(request): return JSONResponse({'ok': True})
        async def ws(websocket):
            await websocket.accept()
            await websocket.send_json({'ok': True})
            await websocket.close()
        app = Starlette(routes=[Route('/', ok), Route('/change', ok, methods=['POST']), WebSocketRoute('/client-ws', ws)])
        self.tmp = tempfile.TemporaryDirectory()
        self.app = LocalAuthMiddleware(app, token=TOKEN, bootstrap_code=CODE, directory=Path(self.tmp.name))
        self.client = TestClient(self.app, base_url='http://127.0.0.1:12393',client=('127.0.0.1',51000))
        self.headers = {'Authorization': 'Bearer ' + TOKEN}
    def tearDown(self): self.tmp.cleanup()
    def test_auth_required_including_static_equivalent(self):
        self.assertEqual(self.client.get('/').status_code, 401)
        self.assertEqual(self.client.get('/', headers=self.headers).status_code, 200)
        self.assertEqual(self.client.get('/', headers={'Authorization': 'Bearer wrong'}).status_code, 401)
    def test_body_limit_runs_before_multipart_parser(self):
        response=self.client.post('/change',headers=self.headers,content=b'x'*(2*1024*1024+65537))
        self.assertEqual(response.status_code,413)

    def test_bad_origin_denied_even_with_token(self):
        self.assertEqual(self.client.get('/', headers={**self.headers,'Origin':'https://attacker.example'}).status_code,403)
        self.assertEqual(self.client.get('/', headers={**self.headers,'Origin':'null'}).status_code,403)
    def test_host_rebinding_denied(self):
        self.assertEqual(self.client.get('/', headers={**self.headers,'Host':'attacker.example:12393'}).status_code,403)
    def test_one_time_bootstrap_cookie_and_csrf(self):
        response=self.client.get('/ac1/bootstrap?code='+CODE, follow_redirects=False)
        self.assertEqual(response.status_code,303)
        self.assertIn('HttpOnly',response.headers['set-cookie'])
        self.assertIn('SameSite=Strict',response.headers['set-cookie'])
        self.assertEqual(self.client.get('/').status_code,200)
        self.assertEqual(self.client.get('/ac1/bootstrap?code='+CODE).status_code,403)
        self.assertEqual(self.client.post('/change').status_code,403)
        self.assertEqual(self.client.post('/change',headers={'Origin':'http://127.0.0.1:12393'}).status_code,200)
    def test_authenticated_ws(self):
        with self.client.websocket_connect('ws://127.0.0.1:12393/client-ws',headers={**self.headers,'Origin':'http://astra.localhost'}) as ws:
            self.assertTrue(ws.receive_json()['ok'])
    def test_forged_ws_rejected(self):
        from starlette.websockets import WebSocketDisconnect
        with self.assertRaises(WebSocketDisconnect):
            with self.client.websocket_connect('ws://127.0.0.1:12393/client-ws',headers={**self.headers,'Origin':'https://attacker.example'}): pass
    def test_missing_asr_never_downloads(self):
        config=validate_config(read_yaml(str(BACKEND/'conf.yaml')))
        with patch.dict(os.environ, {'AC1_ASR_ENABLED':'1','AC1_TTS_ENABLED':'1'}):
            config.character_config.asr_config.sherpa_onnx_asr.sense_voice='/not/exist/model.onnx'
            config.character_config.tts_config.sherpa_onnx_tts.vits_model='/not/exist/model.onnx'
            self.assertIsNone(optional_asr(config.character_config.asr_config))
            self.assertIsInstance(optional_tts(config.character_config.tts_config),DisabledTTS)
    def test_cloud_config_rejected(self):
        config=validate_config(read_yaml(str(BACKEND/'conf.yaml')))
        enforce_local_config(config)
        config.character_config.agent_config.llm_configs.ollama_llm.base_url='https://cloud.example/v1'
        with self.assertRaises(ValueError): enforce_local_config(config)
    def test_history_is_ephemeral_and_bounded(self):
        before=set(BACKEND.glob('chat_history/**/*'))
        uid=history.create_new_history('fixture')
        for i in range(120): history.store_message('fixture',uid,'human','fixture '+str(i))
        self.assertLessEqual(len(history.get_history('fixture',uid)),100)
        self.assertEqual(before,set(BACKEND.glob('chat_history/**/*')))
        self.assertTrue(history.delete_history('fixture',uid))
        self.assertEqual(history.get_history('fixture',uid),[])

    def test_local_history_survives_process_exit_and_deletion(self):
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / 'history.sqlite3'
            env = {**os.environ, 'AC1_CHAT_HISTORY_PATH': str(database)}
            prefix = 'from src.open_llm_vtuber import chat_history_manager as h\n'
            uid = subprocess.check_output([sys.executable, '-c', prefix + '''
uid = h.create_new_history('fixture')
h.store_message('fixture', uid, 'human', '合成消息')
h.store_message('fixture', uid, 'ai', '只显示的回复', replay=False)
h.update_metadate('fixture', uid, {'memory_settings': {'use_memory': False, 'allow_proposals': False}})
print(uid)
'''], cwd=BACKEND, env=env, text=True).strip()
            verify = '''
import sys
uid = sys.argv[1]
assert h.get_history_list('fixture')[0]['uid'] == uid
assert [m['content'] for m in h.get_history('fixture', uid)] == ['合成消息', '只显示的回复']
assert h.get_history('fixture', uid)[-1]['replay'] is False
assert h.get_metadata('fixture', uid)['memory_settings']['use_memory'] is False
assert h.get_history_list('another-config') == []
assert h.delete_history('fixture', uid)
'''
            subprocess.run([sys.executable, '-c', prefix + verify, uid], cwd=BACKEND, env=env, check=True)
            subprocess.run([sys.executable, '-c', prefix + "assert h.get_history_list('fixture') == []"],
                           cwd=BACKEND, env=env, check=True)
            self.assertEqual(database.stat().st_mode & 0o777, 0o600)

    def test_legacy_import_is_transactional_and_conservative(self):
        timestamp = '2026-11-06T00:00:00+08:00'
        messages = [{'role': 'human', 'content': '合成旧消息', 'timestamp': timestamp},
                    {'role': 'ai', 'content': '合成旧回复', 'timestamp': timestamp}]
        record = {'conf_uid': 'fixture', 'uid': 'legacy', 'messages': messages}
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {
                'AC1_CHAT_HISTORY_PATH': str(Path(directory) / 'history.sqlite3')}):
            with self.assertRaises(ValueError):
                history.import_histories([record, {'conf_uid': 'bad'}])
            self.assertEqual(history.get_history_list('fixture'), [])
            self.assertEqual(history.import_histories([record]), 1)
            self.assertEqual(history.import_histories([record]), 0)
            self.assertEqual([m['replay'] for m in history.get_history('fixture', 'legacy')], [True, False])
            self.assertEqual(history.get_metadata('fixture', 'legacy')['memory_settings'],
                             {'use_memory': False, 'allow_proposals': False})
            with self.assertRaisesRegex(ValueError, 'HISTORY_SNAPSHOT_CONFLICT'):
                history.import_histories([{**record, 'messages': [messages[0]]}])
            self.assertEqual(len(history.get_history('fixture', 'legacy')), 2)

    def test_unsafe_history_database_path_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'history.sqlite3'
            target = Path(directory) / 'untouched'
            target.write_text('fixture')
            path.symlink_to(target)
            with patch.dict(os.environ, {'AC1_CHAT_HISTORY_PATH': str(path)}):
                with self.assertRaises(history.HistoryStorageError):
                    history.create_new_history('fixture')
            self.assertEqual(target.read_text(), 'fixture')
    def test_tool_schema_keeps_nullable_and_nested_constraints(self):
        from src.open_llm_vtuber.mcpp.tool_adapter import ToolAdapter
        from src.open_llm_vtuber.mcpp.types import FormattedTool
        schema={'type':'object','properties':{'name':{'anyOf':[{'type':'string','maxLength':20},{'type':'null'}]}},'additionalProperties':False}
        adapter=object.__new__(ToolAdapter)
        tools,_=adapter.format_tools_for_api({'fixture':FormattedTool(schema,'astra-safe-tools')})
        self.assertEqual(tools[0]['function']['parameters'],schema)
    def test_ollama_tool_roundtrip_uses_native_arguments(self):
        from src.open_llm_vtuber.agent.stateless_llm.ollama_llm import bounded_messages,relevant_tools
        messages=[{'role':'user','content':'查看系统显卡'}, {'role':'assistant','content':None,'tool_calls':[{'id':'a','type':'function','function':{'name':'system_snapshot','arguments':'{}'}}]}, {'role':'tool','tool_call_id':'a','content':'fixture'}]
        result=bounded_messages(messages,'system',[])
        self.assertEqual(result[2]['tool_calls'][0]['function']['arguments'],{})
        self.assertEqual(result[3]['tool_name'],'system_snapshot')
        tools=[{'function':{'name':'system_snapshot'}},{'function':{'name':'project_read'}}]
        self.assertEqual(len(relevant_tools(tools,messages)),1)

    def test_only_accepted_enabled_memory_enters_prompt_and_revocation_clears_context(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        import json
        from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
        agent=object.__new__(BasicMemoryAgent)
        agent._use_mcpp=True
        client=SimpleNamespace(call_tool=AsyncMock())
        agent._tool_executor=SimpleNamespace(_mcp_client=client)
        client.call_tool.return_value={'content_items':[{'type':'text','text':json.dumps({'ok':True,'data':{'memories':[{'type':'preference','content':'Prefer Go examples','consent_at':'fixture'},{'type':'preference','content':'UNACCEPTED_SECRET'}]}})}]}
        context=asyncio.run(agent._accepted_memory_context())
        self.assertIn('Prefer Go examples',context)
        self.assertNotIn('UNACCEPTED_SECRET',context)
        agent._memory=[{'role':'assistant','content':'Previous reply used preference'}]
        client.call_tool.return_value={'content_items':[{'type':'text','text':'{"ok":true,"data":{"memories":[]}}'}]}
        self.assertEqual(asyncio.run(agent._accepted_memory_context()),'')
        self.assertEqual(agent._memory,[])

    def test_core_envelope_denial_and_pending_are_not_success(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        from src.open_llm_vtuber.mcpp.tool_executor import ToolExecutor
        client=SimpleNamespace(call_tool=AsyncMock())
        manager=SimpleNamespace(get_tool=lambda _:SimpleNamespace(related_server='astra-safe-tools'))
        executor=ToolExecutor(client,manager)
        client.call_tool.return_value={'content_items':[{'type':'text','text':'{"ok":false,"error_code":"DENIED"}'}]}
        result=asyncio.run(executor.run_single_tool('fixture','a',{}));self.assertTrue(result[0])
        client.call_tool.return_value={'content_items':[{'type':'text','text':'{"ok":true,"data":{"status":"pending"}}'}]}
        result=asyncio.run(executor.run_single_tool('fixture','a',{}));self.assertIn('尚未执行',result[1])

    def test_config_generator_is_portable_and_preserves_existing_edits(self):
        import shutil,subprocess,json
        with tempfile.TemporaryDirectory() as temporary:
            directory=Path(temporary);(directory/'config_templates').mkdir()
            installation=directory/'installation';(installation/'config').mkdir(parents=True)
            shutil.copyfile(BACKEND.parents[1]/'model_runtime.py',installation/'model_runtime.py')
            shutil.copyfile(BACKEND.parents[1]/'config/local-model.json',installation/'config/local-model.json')
            (installation/'config/local-model.json').chmod(0o600)
            for source in ['generate_ac1_config.py','mcp_servers.ac1.json','config_templates/conf.AC1.local.yaml']:
                shutil.copyfile(BACKEND/source,directory/source)
            command=[sys.executable,str(directory/'generate_ac1_config.py'),'--root',str(installation),'--model-dir','/fixture/models','--runtime-dir','/fixture/runtime','--uv-bin',shutil.which('uv')]
            process=subprocess.run(command,capture_output=True,text=True)
            self.assertEqual(process.returncode,0,process.stderr)
            generated=(directory/'conf.yaml').read_text()
            self.assertIn('/fixture/models',generated)
            self.assertNotIn('/home/s',generated)
            original_mcp=(directory/'mcp_servers.json').read_text()
            (directory/'conf.yaml').write_text('user-edited: true')
            self.assertNotEqual(subprocess.run(command,capture_output=True).returncode,0)
            self.assertEqual((directory/'conf.yaml').read_text(),'user-edited: true')
            self.assertEqual((directory/'mcp_servers.json').read_text(),original_mcp)

    def test_generation_busy_is_global_across_ui_connections(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        from src.open_llm_vtuber.websocket_handler import WebSocketHandler
        async def verify():
            handler=object.__new__(WebSocketHandler)
            active=asyncio.get_running_loop().create_future()
            handler.current_conversation_tasks={'another-ui':active}
            ws=SimpleNamespace(send_json=AsyncMock())
            await handler._handle_conversation_trigger(ws,'this-ui',{'type':'text-input','text':'fixture'})
            ws.send_json.assert_awaited_once_with({'type':'error','message':'GENERATION_BUSY'})
            active.cancel()
        asyncio.run(verify())
    def test_project_context_uses_only_granted_ids_and_observed_names(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        import json
        from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
        from src.open_llm_vtuber.agent.input_types import BatchInput,TextData,TextSource
        client=SimpleNamespace(call_tool=AsyncMock(side_effect=[
            {'content_items':[{'type':'text','text':json.dumps({'ok':True,'data':{'roots':[{'root_id':'fixture-id','label':'Fixture'}]}})}]},
            {'content_items':[{'type':'text','text':json.dumps({'ok':True,'data':{'entries':[{'name':'Actual.java','type':'file'}]}})}]}]))
        agent=object.__new__(BasicMemoryAgent);agent._use_mcpp=True
        agent._tool_executor=SimpleNamespace(_mcp_client=client)
        context,events=asyncio.run(agent._project_context(BatchInput(texts=[TextData(source=TextSource.INPUT,content='分析Fixture项目')],images=[])))
        self.assertIn('fixture-id',context);self.assertIn('Actual.java',context)
        self.assertNotIn('/home/',context)
        self.assertEqual([e['tool_name'] for e in events],['project_roots','project_list'])
        self.assertEqual(client.call_tool.await_count,2)

    def test_project_context_ignores_learning_or_javascript_substrings_and_empty_roots(self):
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        import json
        from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
        from src.open_llm_vtuber.agent.input_types import BatchInput,TextData,TextSource
        from src.open_llm_vtuber.agent.stateless_llm.ollama_llm import relevant_tools
        tools=[{'function':{'name':'project_roots'}},{'function':{'name':'project_read'}}]
        for prompt in ('老婆～带我学习javascrip好不好', '带我学习 Java 和 Spring', '什么是 Redis 缓存击穿？', '累死了刚写完一天代码'):
            client=SimpleNamespace(call_tool=AsyncMock())
            agent=object.__new__(BasicMemoryAgent);agent._use_mcpp=True
            agent._tool_executor=SimpleNamespace(_mcp_client=client)
            context,events=asyncio.run(agent._project_context(BatchInput(texts=[TextData(source=TextSource.INPUT,content=prompt)],images=[])))
            self.assertEqual((context,events),('',[]))
            client.call_tool.assert_not_called()
            self.assertEqual(relevant_tools(tools,[{'role':'user','content':prompt}]),[])
        # Even on explicit project inspection wording, empty authorized roots stays silent instead of spamming UI.
        empty_client=SimpleNamespace(call_tool=AsyncMock(return_value={'content_items':[{'type':'text','text':json.dumps({'ok':True,'data':{'roots':[]}})}]}))
        agent=object.__new__(BasicMemoryAgent);agent._use_mcpp=True
        agent._tool_executor=SimpleNamespace(_mcp_client=empty_client)
        context,events=asyncio.run(agent._project_context(BatchInput(texts=[TextData(source=TextSource.INPUT,content='帮我看看项目结构')],images=[])))
        self.assertEqual((context,events),('',[]))

    def test_casual_and_learning_messages_never_mistrigger_unrelated_tools_or_reminders(self):
        from datetime import datetime
        from src.open_llm_vtuber.ac1_host_tools import host_request
        from src.open_llm_vtuber.ac1_tool_policy import turn_policy
        from src.open_llm_vtuber.agent.stateless_llm.ollama_llm import relevant_tools
        all_tools=[{'function':{'name':name}} for name in (
            'project_roots','project_read','system_snapshot','service_status','service_logs',
            'app_launch','todo_create','reminder_create','study_quiz','focus_set',
        )]
        now=datetime.fromisoformat('2026-11-27T18:00:00+08:00')
        casual_prompts=(
            '老婆～带我学习javascrip好不好',
            '没问题，换个话题聊吧',
            '温柔一点叫我老公嘛',
            '快点叫我呀',
            '给记账本增加预算提醒功能',
            '这个报错是在提醒我少了分号',
            '今天在公司开发了一个后端服务累死了，快哄哄我',
            '什么是操作系统和 Java 内存模型？',
            '专注看着我，别看别的地方',
            '打开心扉聊聊嘛，你喜欢甜 / 咸还是辣',
            '微服务架构是什么？',
            '老婆，教我怎么写一个网页应用好不好',
        )
        for prompt in casual_prompts:
            with self.subTest(prompt=prompt):
                messages=[{'role':'user','content':prompt}]
                self.assertEqual(relevant_tools(all_tools,messages),[])
                policy=turn_policy(messages,now)
                self.assertFalse(policy['reminder_intent'])
                self.assertIsNone(policy['clarification'])
                host=host_request(messages)
                self.assertFalse(host['intent'])
                self.assertFalse(host['dev_mode'])
        # Previous unrelated turn does not leak system_snapshot into a new casual chat turn.
        history=[
            {'role':'user','content':'查看系统显卡'},
            {'role':'assistant','content':'RTX 5060'},
            {'role':'user','content':'老婆过来抱抱我'},
        ]
        self.assertEqual(relevant_tools(all_tools,history),[])
        # Genuine tool requests still match cleanly.
        self.assertEqual([t['function']['name'] for t in relevant_tools(all_tools,[{'role':'user','content':'查看本机显卡和显存占用'}])],['system_snapshot'])
        self.assertEqual([t['function']['name'] for t in relevant_tools(all_tools,[{'role':'user','content':'查看后端日志'}])],['service_status','service_logs'])
        self.assertEqual([t['function']['name'] for t in relevant_tools(all_tools,[{'role':'user','content':'帮我打开浏览器'}])],['app_launch'])
        self.assertEqual([t['function']['name'] for t in relevant_tools(all_tools,[{'role':'user','content':'给我出几道测验题'}])],['study_quiz'])
        self.assertEqual([t['function']['name'] for t in relevant_tools(all_tools,[{'role':'user','content':'切换到专注模式'}])],['focus_set'])
        self.assertEqual([t['function']['name'] for t in relevant_tools(all_tools,[{'role':'user','content':'添加待办：买牛奶'}])],['todo_create'])
        self.assertTrue(turn_policy([{'role':'user','content':'下午一点叫我起来喝水'}],now)['reminder_intent'])

    def test_metadata_only_logging(self):
        import io
        from loguru import logger
        from run_server import init_logger
        stream=io.StringIO()
        with patch('sys.stderr',stream):
            init_logger()
            logger.info('SYNTHETIC_SECRET_TEST')
        self.assertNotIn('SYNTHETIC_SECRET_TEST',stream.getvalue())
        logger.remove()

if __name__ == '__main__': unittest.main(verbosity=2)
