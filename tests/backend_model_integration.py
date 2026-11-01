"""Real GPU-backed chat/tools/fixture evidence. No private project is read."""
import asyncio
import json
import os
from pathlib import Path
import time
import sys
import httpx
from websockets.asyncio.client import connect

BASE=Path(__file__).resolve().parents[1]
RUNTIME=Path(os.environ.get('XDG_RUNTIME_DIR',f'/run/user/{os.getuid()}'))/'astra-companion'

async def conversation(prompt):
    token=(RUNTIME/'backend.token').read_text().strip()
    start=time.monotonic();first=None;chunks=[];tools=[];audio=0
    async with connect('ws://127.0.0.1:12393/client-ws',additional_headers={'Authorization':'Bearer '+token},origin='http://astra.localhost',max_size=8*1024*1024) as ws:
        for _ in range(5):await asyncio.wait_for(ws.recv(),20)
        await ws.send(json.dumps({'type':'text-input','text':prompt}))
        while True:
            item=json.loads(await asyncio.wait_for(ws.recv(),180))
            if item.get('type')=='error':raise AssertionError(item.get('message'))
            if item.get('type')=='audio':
                text=(item.get('display_text') or {}).get('text','')
                if text:
                    chunks.append(text)
                    if first is None:first=time.monotonic()-start
                if item.get('audio'):audio+=1
            if item.get('type')=='tool_call_status':
                if item.get('status')=='completed':tools.append(item.get('tool_name'))
                if item.get('status') in ('running','error'):
                    print(json.dumps({'tool':item.get('tool_name'),'status':item.get('status'),'fixture_detail':str(item.get('content',''))[:900]},ensure_ascii=False),flush=True)
            if item.get('type')=='backend-synth-complete':
                await asyncio.sleep(.05)
                await ws.send(json.dumps({'type':'frontend-playback-complete'}))
            if item.get('type')=='control' and item.get('text')=='conversation-chain-end':break
    text=''.join(chunks)
    assert text and '<think>' not in text
    result={'first_display_seconds':round(first or 0,3),'total_seconds':round(time.monotonic()-start,3),'tools':tools,'offline_audio_chunks':audio,'text':text}
    print(json.dumps(result,ensure_ascii=False),flush=True)
    return result

async def main():
    if '--project-only' not in sys.argv:
        greeting=await conversation('请用中文用一句话介绍自己，不调用工具，不展示思考。')
        assert any('\u4e00'<=c<='\u9fff' for c in greeting['text'])
        snapshot=await conversation('请调用 system_snapshot 工具，查看本机 GPU 型号和显存大小，用中文简短告诉我。')
        assert 'system_snapshot' in snapshot['tools'] and '5060' in snapshot['text']
    token=(RUNTIME/'ui.token').read_text().strip()
    transport=httpx.AsyncHTTPTransport(uds=str(RUNTIME/'core.sock'))
    async with httpx.AsyncClient(transport=transport,base_url='http://astra-core',trust_env=False) as client:
        async def action(name,params):
            response=await client.post('/api/action',headers={'Authorization':'Bearer '+token},json={'action':name,'params':params})
            data=response.json();assert data['ok'],data;return data['data']
        root=await action('project.grant',{'path':str(BASE/'tests/backend_fixture'),'label':'AC1 Java合成验收'})
        try:
            result=await conversation('请只读取已授权的 AC1 Java合成验收 项目中的 PriceService.java，找出 quantity=null 时的问题，并明确引用文件相对路径和代码行号。不要运行或修改任何文件。')
            assert 'project_roots' in result['tools'] and 'project_read' in result['tools']
            assert 'PriceService.java' in result['text'] and '5' in result['text'] and any(k in result['text'].lower() for k in ['null','空','npe'])
        finally:
            await action('project.revoke',{'root_id':root['id']})
    print('REAL_MODEL_WS_CHAT_SYSTEM_PROJECT: PASS',flush=True)

if __name__=='__main__':asyncio.run(main())
