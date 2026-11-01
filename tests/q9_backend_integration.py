"""Q9 engineering-only checks. Quality/cold/hot requests are separately scheduled.

No G12 data is overwritten or reused as Q9 evidence. Run under the owner guard.
"""
import argparse
import asyncio
import json
from pathlib import Path
import sys

BASE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE));sys.path.insert(0,str(BASE/'upstream/Open-LLM-VTuber'))
from run_server import init_logger
init_logger('WARNING')
from model_runtime import load_runtime,require_identity

OUTPUT=BASE/'tests/q9_backend_results.json'

def save(record):
    data=json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {'stage':'Q9','cases':[]}
    data['cases'].append(record);OUTPUT.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(record,ensure_ascii=False),flush=True)

async def main(phase):
    cfg=load_runtime(BASE);require_identity(cfg)
    assert cfg['model']=='qwen3.5:9b-q4_K_M','Q9_PROFILE_NOT_ACTIVE'
    from q9_backend_phases import tools_phase,cancel_phase
    if phase in ('tools','all'):await tools_phase(save)
    if phase=='tools-tail':await tools_phase(save,tail_only=True)
    if phase in ('cancel','all'):await cancel_phase(save)
    if phase in ('voice','all'):
        import q9_backend_voice_ws
        await q9_backend_voice_ws.main()
    save({'case':'Q9_engineering_'+phase,'passed':True,'model':cfg['model'],'digest':cfg['digest'],
          'scope':'Only requested engineering phase(s); not a technical-quality or whole-Q9 acceptance claim'})

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--phase',required=True,choices=['tools','tools-tail','cancel','voice','all'])
    asyncio.run(main(parser.parse_args().phase))
