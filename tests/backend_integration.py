"""Read-only live backend smoke test; uses only generated audio and local endpoints."""
import asyncio
import io
import json
import os
import sys
import time
from pathlib import Path
import httpx
from websockets.asyncio.client import connect

BASE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE/'upstream/Open-LLM-VTuber'))

async def main():
    token=(Path(os.environ.get('XDG_RUNTIME_DIR',f'/run/user/{os.getuid()}'))/'astra-companion/backend.token').read_text().strip()
    headers={'Authorization':'Bearer '+token}
    timings=[]
    async with httpx.AsyncClient(trust_env=False,timeout=30) as client:
        for index in range(10):
            start=time.monotonic()
            good=await client.get('http://127.0.0.1:12393/health',headers=headers)
            bad=await client.get('http://127.0.0.1:12393/health',headers={**headers,'Origin':'https://fixture.invalid'})
            assert good.status_code==200 and bad.status_code==403
            async with connect('ws://127.0.0.1:12393/client-ws',additional_headers=headers,origin='http://astra.localhost') as ws:
                initial=[json.loads(await asyncio.wait_for(ws.recv(),20)) for _ in range(5)]
                assert not any(m.get('text')=='start-mic' for m in initial)
                status=next(m for m in initial if m.get('type')=='ac1-status')
                assert status['asr_available'] and status['tts_available']
                await ws.send(json.dumps({'type':'heartbeat'}))
                assert json.loads(await ws.recv())['type']=='heartbeat-ack'
            timings.append(round(time.monotonic()-start,3))
        print(json.dumps({'connection_rounds_passed':10,'connection_seconds':timings}))
        # An actual generated Chinese waveform traverses the protected HTTP ASR path.
        from run_server import init_logger
        init_logger('WARNING')
        from src.open_llm_vtuber.ac1_runtime import optional_tts
        from src.open_llm_vtuber.config_manager import read_yaml,validate_config
        import soundfile as sf
        from scipy.signal import resample_poly
        from math import gcd
        os.environ['AC1_TTS_ENABLED']='1'
        config=validate_config(read_yaml(str(BASE/'upstream/Open-LLM-VTuber/conf.yaml')))
        tts=optional_tts(config.character_config.tts_config)
        path=await tts.async_generate_audio('我是人工智能助手。今天测试中文语音。','ac1-live-fixture')
        try:
            samples,sr=sf.read(path,dtype='float32');d=gcd(sr,16000)
            samples=resample_poly(samples,16000//d,sr//d)
            audio=io.BytesIO();sf.write(audio,samples,16000,format='WAV',subtype='PCM_16')
            response=await client.post('http://127.0.0.1:12393/asr',headers=headers,files={'file':('synthetic.wav',audio.getvalue(),'audio/wav')})
            assert response.status_code==200
            text=response.json()['text'];assert '人工智能助手' in text
            print(json.dumps({'voice_http_asr_passed':True,'synthetic_text':text},ensure_ascii=False))
            invalid=await client.post('http://127.0.0.1:12393/asr',headers=headers,files={'file':('invalid.wav',b'not wave','audio/wav')})
            assert invalid.status_code==400
        finally:
            if path:tts.remove_file(path)

if __name__=='__main__':asyncio.run(main())
