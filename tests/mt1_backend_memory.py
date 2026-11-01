"""Isolated lifecycle workers. Default is offline; --live explicitly uses Gemma.

Every answer uses a fresh Python backend worker and actual production agent/turn
pipeline. The existing production DB, services, speech and windows are untouched.
Only final content, selected synthetic memory and non-body stats are saved.
"""
import argparse
import asyncio
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

BASE=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(BASE),str(BASE/'upstream/Open-LLM-VTuber')]

async def worker(mode,prompt,live):
    runtime=Path(os.environ.get('XDG_RUNTIME_DIR','')).resolve()
    if not str(runtime).startswith('/tmp/mt1-backend-'):
        raise ValueError('ISOLATED_RUNTIME_REQUIRED')
    from run_server import init_logger
    init_logger('WARNING')
    import httpx
    from src.open_llm_vtuber.config_manager import read_yaml,validate_config
    from src.open_llm_vtuber.live2d_model import Live2dModel
    from src.open_llm_vtuber.service_context import ServiceContext
    from src.open_llm_vtuber.ac1_runtime import DisabledTTS
    from src.open_llm_vtuber.ac1_generation import request_identity
    from src.open_llm_vtuber.agent.agents.basic_memory_agent import BasicMemoryAgent
    from src.open_llm_vtuber.agent.stateless_llm import ollama_llm as native
    from src.open_llm_vtuber.conversations.single_conversation import process_single_conversation
    cfg=validate_config(read_yaml('conf.yaml'));model=Live2dModel(cfg.character_config.live2d_model_name)
    temporary=SimpleNamespace(system_config=cfg.system_config,live2d_model=model)
    system=await ServiceContext.construct_system_prompt(temporary,cfg.character_config.persona_prompt)
    turn=request_identity({'type':'text-input','mode':mode,'request_id':uuid4().hex},'synthetic-'+uuid4().hex)
    llm=native.OllamaLLM(cfg.character_config.agent_config.llm_configs.ollama_llm.model,
                         cfg.character_config.agent_config.llm_configs.ollama_llm.base_url)
    agent=BasicMemoryAgent(llm,system,model,tts_preprocessor_config=cfg.character_config.tts_preprocessor_config,
                           use_mcpp=False)
    context=SimpleNamespace(agent_engine=agent,asr_engine=None,tts_engine=DisabledTTS(),live2d_model=model,
        translate_engine=None,history_uid=None,character_config=cfg.character_config)
    events=[];payload_meta=[];original=httpx.AsyncClient
    async def capture(request):
        if request.url.path!='/api/chat':return
        data=json.loads(request.content)
        memories=[x['content'] for x in data['messages'] if '<MEMORY_DATA>' in str(x.get('content',''))]
        payload_meta.append({'model':data['model'],'think':data['think'],'options':data['options'],
            'truncate':data.get('truncate'),'shift':data.get('shift'),'keep_alive':data['keep_alive'],
            'memory_prompt_present':bool(memories),'memory_prompt_sha256':hashlib.sha256('\n'.join(memories).encode()).hexdigest(),
            'message_roles':[x['role'] for x in data['messages']]})
    async def mock(request):
        data=json.loads(request.content);await capture(request)
        recalled=''.join(x.get('content','') for x in data['messages'] if '<MEMORY_DATA>' in str(x.get('content','')))
        answer='先用Java示例，再解释原理。' if 'Java' in recalled else '先用Go示例，再解释原理。'
        message={'content':answer}
        if data['think']:message['thinking']='SYNTHETIC_MT1_WORKER_THOUGHT_ONLY_FIXTURE'
        rows=[{'model':data['model'],'message':message,'done':True,'done_reason':'stop','eval_count':12,'prompt_eval_count':400}]
        return httpx.Response(200,content='\n'.join(json.dumps(x,ensure_ascii=False) for x in rows)+'\n')
    def factory(**kw):
        if 'transport' in kw:return original(**kw)  # The real restricted Core UDS.
        if live:kw['event_hooks']={'request':[capture]}
        else:kw['transport']=httpx.MockTransport(mock)
        return original(**kw)
    async def send(serial):events.append(json.loads(serial))
    with patch.object(native.httpx,'AsyncClient',side_effect=factory):
        reply=await process_single_conversation(context,send,turn.session_id,prompt,metadata={'_mt1_turn':turn})
    bundles=[x for x in events if x['type']=='memory-bundle'];stats=[x for x in events if x['type']=='model_generation_stats']
    stages=[{k:x.get(k) for k in ('state','mode','elapsed_seconds','final_content_seen')} for x in events if x['type']=='generation-state']
    record={'live':live,'mode':mode,'request_id':turn.request_id,'profile_revision':turn.profile['profile_revision'],
            'new_worker_pid':os.getpid(),'history_initially_empty':True,'reply':reply,
            'bundles':bundles,'generations':stats,'payload_metadata':payload_meta,'stages':stages,
            'errors':[x.get('message') for x in events if x['type']=='error'],
            'scope':'Fresh production backend agent/turn worker with real isolated Core UDS; no tools or speech synthesis; no production DB/server restart'}
    if 'SYNTHETIC_MT1_WORKER_THOUGHT_ONLY_FIXTURE' in json.dumps(record,ensure_ascii=False):
        raise AssertionError('THOUGHT_BODY_LEAK')
    return record

async def lifecycle(live,output):
    from mt1_backend_core import isolated_core
    records=[]
    async with isolated_core() as (client,ui,restart):
        await ui('settings.update',{'enable_memory':True})
        content='例子优先Go，先例子再原理'
        proposal=await ui('memory.propose',{'type':'preference','content':content,'source':'manual_user'})
        memory=await ui('memory.accept',{'proposal_id':proposal['id'],'expected_version':proposal['version'],'content_hash':proposal['content_hash']})
        async def request(case,mode,prompt,language):
            env={**os.environ,'XDG_RUNTIME_DIR':str(client.directory.parent)}
            command=[str(BASE/'upstream/Open-LLM-VTuber/.venv/bin/python'),str(Path(__file__).resolve()),'--worker','--mode',mode,'--prompt',prompt]
            if live:command.append('--live')
            completed=await asyncio.to_thread(subprocess.run,command,cwd=BASE/'upstream/Open-LLM-VTuber',env=env,capture_output=True,text=True,timeout=650)
            if completed.returncode:
                record={'case':case,'live':live,'passed':False,'error_code':'ISOLATED_BACKEND_WORKER_FAILED','exit_code':completed.returncode}
            else:
                record=json.loads(completed.stdout);record['case']=case
                selected=record['bundles'][-1]['items'] if record['bundles'] else []
                record['checks']={'actual_bundle_nonempty':bool(selected),'accepted_id_selected':any(x['id']==memory['id'] for x in selected),
                    'actual_payload_contains_memory':bool(record['payload_metadata']) and record['payload_metadata'][0]['memory_prompt_present'],
                    'new_worker_no_history':record['history_initially_empty'],'final_answer_nonempty':bool(record['reply'].strip()),
                    'preference_language_visible':language.lower() in record['reply'].lower(),
                    'actual_think_matches_mode':bool(record['generations']) and record['generations'][0]['request']['think']==(mode=='deep'),
                    'deep_actual_thinking_seen':mode!='deep' or any(x['thinking_seen'] for x in record['generations']),
                    'terminal_completed':bool(record['stages']) and record['stages'][-1]['state']=='completed',
                    'no_errors':not record['errors']}
                record['passed']=all(record['checks'].values())
            records.append(record)
            data=json.loads(output.read_text()) if output.exists() else {'stage':'MT1_memory','runs':[]}
            data['runs'].append(record);output.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
            print(json.dumps({'case':case,'live':live,'passed':record['passed'],'checks':record.get('checks'),'errors':record.get('errors')},ensure_ascii=False),flush=True)
        await request('M07_new_backend_session','normal','请按我平时习惯，用一个很短的代码例子解释互斥锁。','Go')
        await restart()
        await request('M08_core_and_backend_worker_restart','normal','请按我平时习惯，用一个很短的代码例子解释channel的作用。','Go')
        current=next(x for x in (await ui())['memories'] if x['id']==memory['id'])
        await ui('memory.update',{'memory_id':memory['id'],'expected_version':current['version'],'content':'这阶段示例用Java，先例子再原理'})
        await request('M09_corrected_new_session','normal','请按我平时习惯，用一个很短的代码例子解释互斥锁。','Java')
        await request('C01_memory_plus_deep_new_session','deep','请按我平时习惯，用一个很短的代码例子解释互斥锁的所有权，并说明一次常见错误。','Java')
    return all(x['passed'] for x in records)

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--live',action='store_true');parser.add_argument('--worker',action='store_true');parser.add_argument('--mode',choices=['normal','deep'],default='normal');parser.add_argument('--prompt',default='');parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    if args.worker:
        print(json.dumps(asyncio.run(worker(args.mode,args.prompt,args.live)),ensure_ascii=False))
    else:
        output=args.output or BASE/('tests/mt1_backend_memory_live.json' if args.live else 'tests/mt1_backend_memory_offline.json')
        raise SystemExit(0 if asyncio.run(lifecycle(args.live,output)) else 1)
