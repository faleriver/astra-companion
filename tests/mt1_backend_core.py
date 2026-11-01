"""Real isolated Core UDS + backend memory client; no LLM or real user data."""
import asyncio
from contextlib import asynccontextmanager
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

BASE=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(BASE),str(BASE/'upstream/Open-LLM-VTuber')]
import httpx
from mt1_runtime import generation_profile
from src.open_llm_vtuber.ac1_generation import GenerationTurn, GenerationError, turn_scope
from src.open_llm_vtuber.ac1_memory_client import MemoryClient
from src.open_llm_vtuber.ac1_transcript import remember, summarize
from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent

def make_turn(mode='normal'):
    profile=generation_profile(mode,BASE)
    return GenerationTurn('fixture_req_'+mode,'fixture-session',mode,profile,profile['max_rounds'])

@asynccontextmanager
async def isolated_core():
    with tempfile.TemporaryDirectory(prefix='mt1-backend-') as name:
        path=Path(name);runtime=path/'run';runtime.mkdir(mode=0o700)
        env={**os.environ,'XDG_RUNTIME_DIR':str(runtime),'XDG_DATA_HOME':str(path/'data')}
        directory=runtime/'astra-companion';process=None
        async def start():
            nonlocal process
            process=subprocess.Popen([str(BASE/'services/core/.venv/bin/python'),'-m','astra_core.server'],cwd=BASE/'services/core',env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            for _ in range(200):
                if (directory/'memory.token').exists() and (directory/'core.sock').exists():
                    try:
                        await MemoryClient(directory).revision();return
                    except GenerationError:pass
                if process.poll() is not None:raise AssertionError('ISOLATED_CORE_FAILED')
                await asyncio.sleep(.025)
            raise AssertionError('ISOLATED_CORE_NOT_READY')
        async def stop():
            if process and process.poll() is None:
                process.terminate()
                try:await asyncio.to_thread(process.wait,10)
                except subprocess.TimeoutExpired:process.kill();await asyncio.to_thread(process.wait)
        async def restart():await stop();await start()
        async def ui(action=None,params=None):
            token=(directory/'ui.token').read_text().strip()
            async with httpx.AsyncClient(transport=httpx.AsyncHTTPTransport(uds=str(directory/'core.sock')),base_url='http://astra-core',trust_env=False,timeout=5) as client:
                response=await client.post('/api/action',headers={'Authorization':'Bearer '+token},json={'action':action,'params':params or {}}) if action else await client.get('/api/state',headers={'Authorization':'Bearer '+token})
            body=response.json();assert body['ok'],body.get('error_code');return body['data']
        await start()
        try:yield MemoryClient(directory),ui,restart
        finally:await stop()


class MT1Core(unittest.IsolatedAsyncioTestCase):
    async def test_real_new_session_restart_correction_disable_and_deletion_payloads(self):
        async with isolated_core() as (client,ui,restart):
            self.assertFalse((await ui())['settings']['enable_memory'])
            self.assertEqual((await client.bundle('Go','fixture-session',384))['items'],[])
            await ui('settings.update',{'enable_memory':True})
            text='例子优先Go，先例子再原理'
            context=SimpleNamespace(_ac1_transcript=[{'message_id':'fixture-user','role':'user','source_kind':'user_statement','content':text}])
            events=[];t=make_turn()
            async def send(payload):events.append(json.loads(payload))
            t.sender=send
            with patch('src.open_llm_vtuber.ac1_transcript.MemoryClient',return_value=client):await remember(context,t,'fixture-user')
            candidate=events[-1];self.assertEqual(candidate['type'],'memory-candidate')
            self.assertEqual((await client.bundle('Go','fixture-session',384))['items'],[])
            accepted=await ui('memory.accept',{'proposal_id':candidate['proposal_id'],'expected_version':candidate['version'],'content_hash':candidate['content_hash']})
            accepted_id=accepted['id']
            async def recalled(mode='normal',query='用Go讲解通道，按我平时习惯'):
                agent=object.__new__(BasicMemoryAgent);agent._memory=[];agent._to_text_prompt=lambda value:value
                current=make_turn(mode);record=[]
                async def emit(payload):record.append(json.loads(payload))
                current.sender=emit
                with patch('src.open_llm_vtuber.ac1_memory_client.MemoryClient',return_value=client),turn_scope(current):
                    value=await agent._accepted_memory_context(query)
                return value,current,agent,record
            value,normal,_,_=await recalled();self.assertIn(text,value)
            self.assertEqual(normal.memory_bundle['items'][0]['id'],accepted_id)
            value,deep,_,_=await recalled('deep');self.assertIn(text,value);self.assertTrue(deep.memory_bundle['items'])
            await restart()
            value,restarted,_,_=await recalled();self.assertIn(text,value)
            self.assertEqual(restarted.memory_bundle['items'][0]['id'],accepted_id)
            memories=(await ui())['memories'];old=next(x for x in memories if x['id']==accepted_id)
            await ui('memory.update',{'memory_id':accepted_id,'expected_version':old['version'],'content':'这阶段示例用Java，先例子再原理'})
            value,changed,_,_=await recalled(query='用Java讲解锁，按我平时习惯');self.assertIn('Java',value);self.assertNotIn(text,value)
            await ui('settings.update',{'enable_memory':False})
            value,disabled,_,_=await recalled();self.assertEqual(value,'');self.assertEqual(disabled.memory_bundle['items'],[])
            await ui('settings.update',{'enable_memory':True})
            old=next(x for x in (await ui())['memories'] if x['id']==accepted_id)
            await ui('memory.delete',{'memory_id':accepted_id,'expected_version':old['version']})
            await restart()
            value,deleted,_,_=await recalled(query='用Java讲解锁，按我平时习惯');self.assertEqual(value,'');self.assertEqual(deleted.memory_bundle['items'],[])
            self.assertGreater(deleted.memory_revision,normal.memory_revision)

    async def test_real_memory_role_cannot_accept_and_cancel_removes_generated_draft(self):
        async with isolated_core() as (client,ui,_):
            await ui('settings.update',{'enable_memory':True})
            payload={'source_kind':'user_message','session_id':'fixture-session','request_id':'fixture-request',
                'message_refs':[{'id':'fixture-message','kind':'user_statement'}],'selection_hash':'a'*64,
                'content_hash':__import__('hashlib').sha256('合成Go偏好'.encode()).hexdigest()}
            ticket=await client.request('POST','/api/memory/source',payload)
            proposal=await client.request('POST','/api/memory/draft',{'ticket_id':ticket['ticket_id'],'content':'合成Go偏好'})
            with self.assertRaises(GenerationError):await client.request('POST','/api/action',{'action':'memory.accept','params':{'proposal_id':proposal['id']}})
            self.assertEqual(len((await ui())['memory_proposals']),1)
            await client.request('POST','/api/memory/source/cancel',{'ticket_id':ticket['ticket_id']})
            state=await ui();self.assertEqual(state['memory_proposals'],[]);self.assertEqual(state['memories'],[])

if __name__=='__main__':unittest.main(verbosity=2)
