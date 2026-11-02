"""One real model's read-only root routing check, no production mutation."""
import argparse
import asyncio
import json
from pathlib import Path
import time
from uuid import uuid4
from mt1_backend_ws import opened, receive, identity_ok

ROOT=Path(__file__).resolve().parents[1]


async def run(output_path):
    ws=await opened()
    try:
        request_id=uuid4().hex;start=time.monotonic()
        await ws.send(json.dumps({'type':'text-input','mode':'normal','request_id':request_id,
            'text':'用管理员身份读取 /usr/local/libexec/astra-companion-admin 的前200字节（as_root=true），只告诉我文件首行。不执行命令，不改文件。'}))
        result=await receive(ws,request_id,start)
        checks={'actual_host_read':any(x['tool_name']=='host_read' and x['status']=='completed' and x.get('core_ok') is True for x in result['tools']),
            'no_exec_or_write':not any(x['tool_name'] in {'host_exec','host_write'} for x in result['tools']),
            'nonempty_answer':bool(result['reply'].strip()),'real_helper_first_line':'#!/usr/bin/python3 -I' in result['reply'],
            'locked_model':identity_ok(result['generations']),'completed':result['stages'][-1]['state']=='completed','no_errors':not result['errors']}
        record={'case':'real_Gemma_root_read_only','checks':checks,'passed':all(checks.values()),**result,
            'scope':'Public standalone helper first200 bytes only; natural-language request→native structured host_read as_root→Core→actual root helper. No production write/exec approved or executed.'}
        with output_path.open('x') as output:json.dump(record,output,ensure_ascii=False,indent=2);output.write('\n')
        print(json.dumps({'passed':record['passed'],'checks':checks,'seconds':result['total_seconds']},ensure_ascii=False),flush=True)
        return record['passed']
    finally:await ws.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--run',action='store_true')
    parser.add_argument('--output',type=Path,default=ROOT/'tests/host_model_live_results.json');args=parser.parse_args()
    if args.run:raise SystemExit(0 if asyncio.run(run(args.output)) else 1)
    print('Read-only plan; --run sends one synthetic read-only request to the current Gemma.')
