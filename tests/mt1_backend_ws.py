"""Serial live production WS checks. Never changes production memory/voice flags."""
import argparse
import asyncio
import hashlib
import json
import os
from pathlib import Path
import sys
import time
from uuid import uuid4

BASE=Path(__file__).resolve().parents[1];sys.path.insert(0,str(BASE))
from websockets.asyncio.client import connect
from model_runtime import load_runtime,require_identity

OUTPUT=BASE/'tests/mt1_backend_ws_results.json'

def save(record):
    data=json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {'stage':'MT1_real_WS','cases':[]}
    data['cases'].append(record);OUTPUT.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'case':record['case'],'passed':record['passed'],'checks':record.get('checks'),'errors':record.get('errors')},ensure_ascii=False),flush=True)

async def opened():
    cfg=load_runtime(BASE);require_identity(cfg);assert cfg['model']=='gemma4:12b-it-qat'
    directory=Path(os.environ.get('XDG_RUNTIME_DIR',f'/run/user/{os.getuid()}'))/'astra-companion'
    ws=await connect('ws://127.0.0.1:12393/client-ws',additional_headers={'Authorization':'Bearer '+(directory/'backend.token').read_text().strip()},origin='http://astra.localhost',max_size=8*1024*1024)
    while True:
        event=json.loads(await asyncio.wait_for(ws.recv(),30))
        if event['type']=='ac1-status':
            assert event['mt1']['enabled'] and event['mt1']['thinking_enabled'];return ws

async def receive(ws,request_id,start):
    record={'reply':'','generations':[],'stages':[],'tools':[],'errors':[],'audio_chunks':0}
    while True:
        event=json.loads(await asyncio.wait_for(ws.recv(),650))
        if event.get('request_id')!=request_id:continue
        kind=event['type']
        if kind=='audio':
            record['reply']+=(event.get('display_text') or {}).get('text','')
            record['audio_chunks']+=bool(event.get('audio'))
        elif kind=='backend-synth-complete':
            await ws.send(json.dumps({'type':'frontend-playback-complete','request_id':request_id}))
        elif kind=='model_generation_stats':record['generations'].append(event)
        elif kind=='tool_call_status':
            content=str(event.get('content',''));entry={'tool_name':event.get('tool_name'),'status':event.get('status'),'content_sha256':hashlib.sha256(content.encode()).hexdigest()}
            try:
                envelope=json.loads(content);entry.update(core_ok=envelope.get('ok'),core_error_code=envelope.get('error_code'),core_request_id=envelope.get('request_id'))
            except ValueError:pass
            record['tools'].append(entry)
        elif kind=='error':record['errors'].append(event.get('message'))
        elif kind=='generation-state':
            record['stages'].append(event)
            if event['state'] in {'completed','cancelled','timeout','budget_exceeded','error'}:break
    record['total_seconds']=time.monotonic()-start
    return record

def identity_ok(stats):
    cfg=load_runtime(BASE)
    return bool(stats) and all(x.get('model')==cfg['model'] and x.get('digest')==cfg['digest'] for x in stats)

async def tools():
    ws=await opened()
    try:
        request_id=uuid4().hex;start=time.monotonic()
        await ws.send(json.dumps({'type':'text-input','mode':'deep','request_id':request_id,'text':'这台电脑现在忙不忙？请先查询本机状态，只需简短总结。'}))
        result=await receive(ws,request_id,start)
        checks={'actual_snapshot_completed':any(x['tool_name']=='system_snapshot' and x['status']=='completed' and x.get('core_ok') is True for x in result['tools']),
            'two_native_rounds':len(result['generations'])>=2,'actual_think_true':bool(result['generations']) and all(x['request']['think'] is True for x in result['generations']),
            'actual_thinking_seen':any(x['thinking_seen'] for x in result['generations']),
            'final_answer_nonempty':bool(result['reply'].strip()),'terminal_completed':result['stages'][-1]['state']=='completed',
            'same_locked_identity':identity_ok(result['generations']),'no_errors':not result['errors']}
        save({'case':'T12_real_deep_snapshot_tool_roundtrip','checks':checks,'passed':all(checks.values()),**result})
        return all(checks.values())
    finally:await ws.close()

async def cancel():
    ws=await opened()
    try:
        request_id=uuid4().hex;start=time.monotonic()
        await ws.send(json.dumps({'type':'text-input','mode':'deep','request_id':request_id,'text':'请深入分析一个复杂并发系统的锁顺序与死锁，详细思考所有情况。'}))
        observed=[]
        while True:
            event=json.loads(await asyncio.wait_for(ws.recv(),210))
            if event.get('request_id')==request_id:
                observed.append(event)
                if event.get('type')=='generation-state' and event.get('state')=='thinking':break
                if event.get('type')=='generation-state' and event.get('state') in {'completed','timeout','error','budget_exceeded'}:raise AssertionError('NO_ACTUAL_THINKING_TO_CANCEL')
        await ws.send(json.dumps({'type':'interrupt-signal','request_id':request_id,'text':''}))
        stopped=await receive(ws,request_id,start)
        next_id=uuid4().hex;new_start=time.monotonic()
        await ws.send(json.dumps({'type':'text-input','mode':'normal','request_id':next_id,'text':'这是新的普通问题，请只回答：新的普通消息已收到。'}))
        new=await receive(ws,next_id,new_start)
        checks={'cancelled_after_real_thinking':stopped['stages'][-1]['state']=='cancelled','new_normal_final':bool(new['reply'].strip()) and '收到' in new['reply'],
            'new_actual_think_false':bool(new['generations']) and all(x['request']['think'] is False for x in new['generations']),
            'new_locked_identity':identity_ok(new['generations']),'new_completed':new['stages'][-1]['state']=='completed','new_no_errors':not new['errors']}
        save({'case':'T10_real_thinking_stop_then_normal','passed':all(checks.values()),'checks':checks,'stop':stopped,'new_normal':new,
              'scope':'Actual WS received thinking phase only, no thought body; closed old request and awaited released terminal before new normal request'})
        return all(checks.values())
    finally:await ws.close()

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--phase',required=True,choices=['tools','cancel'])
    args=parser.parse_args();raise SystemExit(0 if asyncio.run(tools() if args.phase=='tools' else cancel()) else 1)
