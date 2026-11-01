"""Isolated real Core/UDS/stdio memory-consent to backend-context integration."""
import asyncio
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import httpx

BASE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE/'upstream/Open-LLM-VTuber'))
from run_server import init_logger
init_logger('WARNING')
from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
from src.open_llm_vtuber.mcpp.mcp_client import MCPClient
from src.open_llm_vtuber.mcpp.server_registry import ServerRegistry

async def test(directory):
    runtime=directory/'runtime';runtime.mkdir(mode=0o700)
    env=dict(os.environ,XDG_RUNTIME_DIR=str(runtime),XDG_DATA_HOME=str(directory/'data'))
    python=str(BASE/'services/core/.venv/bin/python')
    process=subprocess.Popen([python,'-m','astra_core.server'],env=env,cwd=BASE/'services/core',stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        socket=runtime/'astra-companion/core.sock'
        for _ in range(100):
            if socket.exists():break
            if process.poll() is not None:raise RuntimeError('Fixture Core exited')
            await asyncio.sleep(.05)
        token=(runtime/'astra-companion/ui.token').read_text().strip()
        transport=httpx.AsyncHTTPTransport(uds=str(socket))
        async with httpx.AsyncClient(transport=transport,base_url='http://astra-core',trust_env=False) as http:
            async def action(name,params):
                response=await http.post('/api/action',headers={'Authorization':'Bearer '+token},json={'action':name,'params':params})
                body=response.json();assert body['ok'],body['error_code'];return body['data']
            config=directory/'mcp.json'
            config.write_text(json.dumps({'mcp_servers':{'astra-safe-tools':{'command':python,'args':['-m','astra_core.mcp_server'],'cwd':str(BASE/'services/core'),'env':{'XDG_RUNTIME_DIR':str(runtime)}}}}))
            client=MCPClient(ServerRegistry(config))
            agent=object.__new__(BasicMemoryAgent);agent._use_mcpp=True
            agent._tool_executor=SimpleNamespace(_mcp_client=client)
            assert await agent._accepted_memory_context()==''
            await action('settings.update',{'enable_memory':True})
            proposal=await action('memory.propose',{'type':'preference','content':'我更喜欢用 Go 语言展示代码示例。AC1_FIXTURE_PREFER_GO','source':'synthetic-integration-test'})
            assert await agent._accepted_memory_context()==''
            await action('memory.accept',{'proposal_id':proposal['id']})
            accepted_context = await agent._accepted_memory_context()
            assert 'AC1_FIXTURE_PREFER_GO' in accepted_context
            if '--model' in sys.argv:
                from src.open_llm_vtuber.agent.stateless_llm.ollama_llm import OllamaLLM
                llm=OllamaLLM('astra-qwen3:4b','http://127.0.0.1:11434/v1',temperature=0.1)
                response=''
                async for fragment in llm.chat_completion([{'role':'system','content':accepted_context},{'role':'user','content':'给我一个计算两个整数相加的函数示例。简短回答即可。'}],system='你是Astra，请用中文回答并尊重用户明确的代码示例偏好。'):
                    if isinstance(fragment,str):response+=fragment
                assert 'func ' in response and ('int' in response or 'Go' in response),response
                print('REAL_QWEN_ACCEPTED_MEMORY_GO_EXAMPLE: PASS '+response,flush=True)
            agent._memory=[{'role':'assistant','content':'Used the accepted fixture preference'}]
            await action('settings.update',{'enable_memory':False})
            assert await agent._accepted_memory_context()=='' and agent._memory==[]
            await client.aclose()
            print('REAL_CORE_UDS_STDIO_MEMORY: disabled excluded; proposed excluded; accepted included; disabled revoked PASS')
    finally:
        process.terminate()
        try:process.wait(timeout=10)
        except subprocess.TimeoutExpired:process.kill();process.wait()

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='ac1-backend-memory-') as name:
        asyncio.run(test(Path(name)))
