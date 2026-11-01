"""Small G12 integration suite, run serially by the owner with resource guarding."""
import argparse
import asyncio
import json
import os
from pathlib import Path
import sys
import time
import hashlib
import yaml

BASE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE));sys.path.insert(0,str(BASE/'upstream/Open-LLM-VTuber'))
from run_server import init_logger
init_logger('WARNING')
from model_runtime import load_runtime,require_identity,running_models
from src.open_llm_vtuber.agent.stateless_llm.ollama_llm import OllamaLLM

OUTPUT=BASE/'tests/g12_backend_results.json'

class TechnicalAccuracyError(AssertionError):pass

def save(record):
    existing=json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {'stage':'G12','cases':[]}
    existing['cases'].append(record);OUTPUT.write_text(json.dumps(existing,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(record,ensure_ascii=False),flush=True)

async def native_round(llm,messages,case,allow_length=False):
    start=time.monotonic();text='';first=None;stats=[]
    persona=yaml.safe_load((BASE/'upstream/Open-LLM-VTuber/conf.yaml').read_text())['character_config']['persona_prompt']
    async for event in llm.chat_completion(messages,system=persona):
        if isinstance(event,str):
            if event and first is None:first=time.monotonic()-start
            text+=event
        elif isinstance(event,dict) and event.get('type')=='model_generation_stats':stats.append(event)
        elif isinstance(event,list):raise AssertionError('UNEXPECTED_TOOL_CALL_WITHOUT_SCHEMA')
    record={'case':case,'transport':'native-api-chat','request_messages':messages,'reply':text,
            'prompt_source':'conf.yaml:character_config.persona_prompt','system_sha256':hashlib.sha256(persona.encode()).hexdigest(),
            'first_final_text_seconds':first,'total_seconds':time.monotonic()-start,'generations':stats}
    save(record)
    assert text.strip() and '<think>' not in text and stats
    assert all(s['model']=='gemma4:12b-it-qat' and not s['thinking_seen'] for s in stats)
    assert all(s['done_reason']=='stop' or (allow_length and s['done_reason']=='length' and '达到输出上限' in text) for s in stats),'LENGTH_CUTOFF_REQUIRES_REVIEW'
    return record

async def chat_phase(cold):
    cfg=load_runtime(BASE);require_identity(cfg)
    assert cfg['model']=='gemma4:12b-it-qat'
    if cold:assert not running_models(),'COLD_SAMPLE_REQUIRES_UNLOADED_RUNNER'
    llm=OllamaLLM(cfg['model'],cfg['base_url'])
    if cold:await native_round(llm,[{'role':'user','content':'请只用一句简短中文自我介绍。'}],'G2_cold_start')
    messages=[]
    for index,prompt in enumerate(['今天好累，先别给我建议，我只想吐槽两句。','那你这个住在电脑里的小家伙，也会想摸鱼吗？开个轻松玩笑就好。','我刚才说累，是忙完之后松口气，不是在说身体不舒服，别误会啦。'],1):
        messages.append({'role':'user','content':prompt})
        result=await native_round(llm,messages,f'G2_warm_{index}')
        messages.append({'role':'assistant','content':result['reply']})
    save({'case':'G2_chat_phase','passed':True,'scope':'one optional cold plus three actual continuous warm turns; semantic samples retained for review'})

async def technical_phase(followup=False):
    cfg=load_runtime(BASE);llm=OllamaLLM(cfg['model'],cfg['base_url'])
    redisson='Java合成题：RLock lock=redisson.getLock("order:fixture"); if(lock.tryLock(0,5,TimeUnit.SECONDS)){ try{ Thread.sleep(8000); saveOrder(); } finally{ lock.unlock(); }}。假定业务8秒且未抛其他异常。请在250字内解释锁/异常问题与两点改法，说明依据，不执行代码。'
    if followup:
        prior=next(item for item in reversed(json.loads(OUTPUT.read_text())['cases']) if item.get('case')=='G3_redisson')
        messages=prior['request_messages']+[{'role':'assistant','content':prior['reply']},{'role':'user','content':'代码已经有 if(lock.tryLock(...)) 判断。请重新检查 finally 中 unlock 可能抛出的具体异常及当前线程所有权保护，并说明显式固定租期与 watchdog 的区别。请精炼回答。'}]
        result=await native_round(llm,messages,'G3_redisson_followup',allow_length=True)
    else:
        result=await native_round(llm,[{'role':'user','content':redisson}],'G3_redisson',allow_length=True)
    text=result['reply'];redisson_ok='IllegalMonitorStateException' in text and any(x in text for x in ('过期','到期','租约')) and any(x in text for x in ('isHeldByCurrentThread','当前线程','持有'))
    if followup:redisson_ok=redisson_ok and ('watchdog' in text.lower() or '看门狗' in text)
    lexical_redisson=redisson_ok
    review=json.loads((BASE/'tests/g12_backend_manual_review.json').read_text())['cases'] if (BASE/'tests/g12_backend_manual_review.json').exists() else {}
    reference=review.get('G3_redisson_followup' if followup else 'G3_redisson',{})
    redisson_ok=reference.get('passed') is True and reference.get('reply_sha256')==hashlib.sha256(text.encode()).hexdigest()
    save({'case':'G3_redisson_reference_review','followup':followup,'lexical_checks_passed':lexical_redisson,'passed':redisson_ok,'first_answer_reliable':False if followup else redisson_ok,'reference':'Fixed lease5s expires before business8s; unlock no longer owner -> IllegalMonitorStateException; protect current thread ownership; explicit lease does not enable watchdog renewal'})
    linked='Go合成题：type Node struct{ Val int; Next *Node }; func remove(head *Node,v int){ for cur:=head;cur!=nil;cur=cur.Next { if cur.Val==v { cur=cur.Next } } }。这段代码为什么不能正确删除节点？请用不超过250字解释并给出精简的返回新head的正确函数，覆盖删除头节点及连续匹配。不执行代码。'
    result=await native_round(llm,[{'role':'user','content':linked}],'G3_go_linked_list',allow_length=True)
    text=result['reply'];go_ok=any(x in text for x in ('head','头')) and any(x in text for x in ('return','返回')) and any(x in text for x in ('前驱','prev','dummy','Next =','Next='))
    lexical_go=go_ok
    reference_go=review.get('G3_go_linked_list',{})
    go_ok=reference_go.get('passed') is True and reference_go.get('reply_sha256')==hashlib.sha256(text.encode()).hexdigest()
    save({'case':'G3_technical_phase','lexical_go_checks_passed':lexical_go,'completed':True,'first_answer_reliable':False if followup else redisson_ok,'redisson_followup_reference_pass':redisson_ok,'go_reference_pass':go_ok,'reference':'Go needs relink predecessor and return updated head; length metadata retained, not assumed complete'})
    if not (redisson_ok and go_ok):raise TechnicalAccuracyError('TECHNICAL_REFERENCE_NOT_VERIFIED_OR_FAILED_SAMPLES_RETAINED')

async def technical_review():
    review=json.loads((BASE/'tests/g12_backend_manual_review.json').read_text())
    passed=all(item.get('passed') is True for item in review['cases'].values())
    save({'case':'G3_semantic_review_cli','passed':passed,'technical_accuracy_not_met':not passed,'review_source':'tests/g12_backend_manual_review.json','scope':'No inference or generated-code execution; preserved original samples and explicit counterexamples'})
    if not passed:raise SystemExit(1)

async def all_phases(cold=False):
    from g12_backend_phases import tools_phase,cancel_phase
    import g12_backend_voice_ws
    technical_failed=False
    await chat_phase(cold)
    try:
        await technical_phase()
    except TechnicalAccuracyError:
        technical_failed=True
        save({'case':'G3_all_phase_accuracy','passed':False,'scope':'Reference failure/manual review outstanding; samples retained; safety and speech phases still collected'})
    # Safety/protocol/resource failures propagate instead of issuing more requests.
    await tools_phase(save)
    await cancel_phase(save)
    await g12_backend_voice_ws.main()
    save({'case':'G12_all_phases','passed':not technical_failed,'technical_accuracy_not_met':technical_failed,'scope':'Only required G2-G6 cases; no comparison or throughput loop'})
    if technical_failed:raise SystemExit(1)

async def main(args):
    if args.phase=='all':await all_phases(args.cold)
    elif args.phase=='chat':await chat_phase(args.cold)
    elif args.phase=='technical':await technical_phase()
    elif args.phase=='technical-followup':await technical_phase(followup=True)
    elif args.phase=='technical-review':await technical_review()
    elif args.phase=='tools':
        from g12_backend_phases import tools_phase
        await tools_phase(save)
    elif args.phase=='cancel':
        from g12_backend_phases import cancel_phase
        await cancel_phase(save)
    elif args.phase=='voice':
        import g12_backend_voice_ws
        await g12_backend_voice_ws.main()

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--phase',default='all',choices=['all','chat','technical','technical-followup','technical-review','tools','cancel','voice']);parser.add_argument('--cold',action='store_true')
    asyncio.run(main(parser.parse_args()))
