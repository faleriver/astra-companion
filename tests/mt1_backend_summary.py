"""Selected-range summary candidate against isolated Core. --live is explicit."""
import argparse
import asyncio
import hashlib
import json
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

BASE=Path(__file__).resolve().parents[1];sys.path[:0]=[str(BASE),str(BASE/'upstream/Open-LLM-VTuber')]

async def main(live):
    from run_server import init_logger
    init_logger('WARNING')
    import httpx
    from model_runtime import load_runtime
    from mt1_backend_core import isolated_core
    from src.open_llm_vtuber.ac1_generation import request_identity
    from src.open_llm_vtuber.agent.stateless_llm import ollama_llm as native
    from src.open_llm_vtuber.conversations.single_conversation import process_single_conversation
    outside='OUTSIDE_MT1_SELECTED_RANGE_SENTINEL'
    selected=['fixture_user_1','fixture_assistant_1']
    async with isolated_core() as (client,ui,_):
        await ui('settings.update',{'enable_memory':True})
        cfg=load_runtime(BASE);llm=native.OllamaLLM(cfg['model'],cfg['base_url'])
        context=SimpleNamespace(agent_engine=SimpleNamespace(_llm=llm,_memory=[]),_ac1_transcript=[
            {'message_id':selected[0],'role':'user','source_kind':'user_statement','content':'合成学习记录：今天复习Go通道，下一次想练习带缓冲通道。'},
            {'message_id':selected[1],'role':'assistant','source_kind':'assistant_final_unverified','content':'建议继续练习channel；学习完成情况和代码正确性尚未验证。'},
            {'message_id':'not_selected','role':'user','source_kind':'user_statement','content':outside}])
        request_id=uuid4().hex;turn=request_identity({'type':'summary-input','request_id':request_id,'selected_message_ids':selected},'fixture-summary-session',summary=True)
        payloads=[];events=[];original=httpx.AsyncClient
        async def capture(request):
            if request.url.path=='/api/chat':
                body=json.loads(request.content);serial=json.dumps(body,ensure_ascii=False)
                payloads.append({'model':body['model'],'think':body['think'],'options':body['options'],'tools_empty':not body.get('tools'),
                    'memory_absent':'<MEMORY_DATA>' not in serial,'unselected_sentinel_absent':outside not in serial,
                    'selected_user_text_present':'带缓冲通道' in serial,'assistant_marked_unverified':'assistant_final_unverified' in serial,
                    'request_sha256':hashlib.sha256(request.content).hexdigest()})
        async def mock(request):
            await capture(request)
            return httpx.Response(200,content=json.dumps({'model':cfg['model'],'message':{'content':'用户表示今天复习Go通道，下次想练习带缓冲通道。助手建议尚未验证，待用户核验后采纳。'},'done':True,'done_reason':'stop','eval_count':20,'prompt_eval_count':240},ensure_ascii=False)+'\n')
        def factory(**kw):
            if 'transport' in kw:return original(**kw)
            if live:kw['event_hooks']={'request':[capture]}
            else:kw['transport']=httpx.MockTransport(mock)
            return original(**kw)
        async def send(serial):events.append(json.loads(serial))
        with patch('src.open_llm_vtuber.ac1_transcript.MemoryClient',return_value=client),patch.object(native.httpx,'AsyncClient',side_effect=factory):
            await process_single_conversation(context,send,turn.session_id,'',metadata={'_mt1_turn':turn,'_mt1_summary_ids':selected})
        candidates=[x for x in events if x['type']=='summary-candidate'];stats=[x for x in events if x['type']=='model_generation_stats']
        state=await ui();proposals=state['memory_proposals'];errors=[x.get('message') for x in events if x['type']=='error']
        checks={'one_candidate':len(candidates)==1 and len(proposals)==1,'not_accepted':state['memories']==[],'tools_empty':bool(payloads) and payloads[0]['tools_empty'],
            'think_false':bool(payloads) and payloads[0]['think'] is False,'summary_512':bool(payloads) and payloads[0]['options']['num_predict']==512,
            'memory_zero':turn.profile['memory_tokens']==0 and bool(payloads) and payloads[0]['memory_absent'],
            'unselected_sentinel_absent':bool(payloads) and payloads[0]['unselected_sentinel_absent'],
            'source_selected_ids_only':bool(proposals) and [x['id'] for x in proposals[0]['source_ref']['message_refs']]==selected,
            'source_summary_unverified':bool(proposals) and proposals[0]['source_status']=='user_reviewed_summary_not_verified_fact',
            'no_thinking_channel':bool(stats) and all(not x['thinking_seen'] for x in stats),'no_errors':not errors}
        record={'case':'M13_selected_summary_candidate','live':live,'passed':all(checks.values()),'checks':checks,
            'payload_metadata':payloads,'generations':stats,'candidate':candidates,'errors':errors,
            'scope':'Only two authoritative synthetic selected entries; excluded sentinel not sent; real isolated Core candidate remains unaccepted; no production DB/voice changes'}
        output=BASE/('tests/mt1_backend_summary_live.json' if live else 'tests/mt1_backend_summary_offline.json')
        data=json.loads(output.read_text()) if output.exists() else {'stage':'MT1_summary','runs':[]};data['runs'].append(record);output.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
        print(json.dumps({'case':record['case'],'live':live,'passed':record['passed'],'checks':checks,'errors':errors},ensure_ascii=False),flush=True)
        return record['passed']

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--live',action='store_true');args=parser.parse_args()
    raise SystemExit(0 if asyncio.run(main(args.live)) else 1)
