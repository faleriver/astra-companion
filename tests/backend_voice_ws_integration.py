"""Synthetic speech through the real authenticated WS ASR -> LLM -> TTS flow.

This never accesses a microphone or speaker and never changes user data. The only
input is generated locally with the installed offline Piper model.
"""
import asyncio
import base64
import json
from math import gcd
import os
from pathlib import Path
import sys
import time

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly
from websockets.asyncio.client import connect

BASE = Path(__file__).resolve().parents[1]
BACKEND = BASE / 'upstream/Open-LLM-VTuber'
sys.path.insert(0, str(BACKEND))
from run_server import init_logger
init_logger('WARNING')
from src.open_llm_vtuber.ac1_runtime import optional_tts
from src.open_llm_vtuber.config_manager import read_yaml, validate_config


async def main():
    os.environ['AC1_TTS_ENABLED'] = '1'
    config = validate_config(read_yaml(str(BACKEND / 'conf.yaml')))
    tts = optional_tts(config.character_config.tts_config)
    assert not getattr(tts, 'disabled', False), 'OFFLINE_TTS_UNAVAILABLE'
    path = await tts.async_generate_audio('请用一句话介绍自己。', 'ac1-ws-synthetic-voice')
    assert path, 'SYNTHETIC_TTS_FAILED'
    try:
        samples, sample_rate = sf.read(path, dtype='float32')
        assert samples.ndim == 1
        divisor = gcd(sample_rate, 16000)
        samples = resample_poly(samples, 16000 // divisor, sample_rate // divisor).astype('float32')
    finally:
        tts.remove_file(path)
    assert np.isfinite(samples).all() and len(samples) < 16000 * 60
    assert np.abs(samples).max() <= 1.0

    runtime = Path(os.environ.get('XDG_RUNTIME_DIR', f'/run/user/{os.getuid()}')) / 'astra-companion'
    credential = (runtime / 'backend.token').read_text().strip()
    transcript = None
    replies = []
    audio_chunks = 0
    audio_bytes = 0
    playback_acknowledgements = 0
    first_reply = None
    start = time.monotonic()
    async with connect('ws://127.0.0.1:12393/client-ws',
                       additional_headers={'Authorization': 'Bearer ' + credential},
                       origin='http://astra.localhost', max_size=8 * 1024 * 1024) as ws:
        initial = [json.loads(await asyncio.wait_for(ws.recv(), 20)) for _ in range(5)]
        status = next(item for item in initial if item['type'] == 'ac1-status')
        assert status['asr_available'] and status['tts_available']
        assert not any(item.get('text') == 'start-mic' for item in initial)
        for offset in range(0, len(samples), 4096):
            await ws.send(json.dumps({'type': 'mic-audio-data', 'audio': samples[offset:offset + 4096].tolist()}))
        await ws.send(json.dumps({'type': 'mic-audio-end'}))
        while True:
            item = json.loads(await asyncio.wait_for(ws.recv(), 90))
            if item['type'] == 'error':
                raise AssertionError(item.get('message', 'VOICE_CHAIN_ERROR'))
            if item['type'] == 'user-input-transcription':
                transcript = item.get('text', '')
            if item['type'] == 'audio':
                text = (item.get('display_text') or {}).get('text', '')
                if text:
                    replies.append(text)
                    if first_reply is None:
                        first_reply = time.monotonic() - start
                if item.get('audio'):
                    raw = base64.b64decode(item['audio'], validate=True)
                    assert raw[:4] == b'RIFF' and raw[8:12] == b'WAVE' and len(raw) > 44
                    audio_chunks += 1
                    audio_bytes += len(raw)
            if item['type'] == 'backend-synth-complete':
                # No playback is performed. Acknowledge the protocol after the
                # server has installed its playback-complete waiter.
                await asyncio.sleep(.05)
                await ws.send(json.dumps({'type': 'frontend-playback-complete'}))
                playback_acknowledgements += 1
            if item['type'] == 'control' and item.get('text') == 'conversation-chain-end':
                break
    answer = ''.join(replies)
    assert transcript and '介绍自己' in transcript, 'SYNTHETIC_ASR_NOT_RECOGNIZED'
    assert answer and 'Astra' in answer and '<think>' not in answer
    assert audio_chunks > 0 and playback_acknowledgements > 0
    result = {
        'passed': True,
        'scope': 'Synthetic local TTS input; real WS/ASR/LLM/TTS; no physical microphone or playback',
        'sample_rate': 16000,
        'channels': 1,
        'wire_samples': 'normalized float32 JSON arrays',
        'input_samples': len(samples),
        'input_seconds': round(len(samples) / 16000, 3),
        'wire_chunk_samples': 4096,
        'input_chunks': (len(samples) + 4095) // 4096,
        'transcript': transcript,
        'reply': answer,
        'reply_audio_chunks': audio_chunks,
        'reply_wav_bytes': audio_bytes,
        'playback_acknowledgements': playback_acknowledgements,
        'first_reply_seconds': round(first_reply or 0, 3),
        'total_seconds': round(time.monotonic() - start, 3),
    }
    (BASE / 'tests/backend_voice_ws_results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    asyncio.run(main())
