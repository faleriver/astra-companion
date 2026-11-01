"""Synthetic speech through the real authenticated WS ASR -> LLM -> TTS flow.

This never accesses a microphone or speaker and never changes user data. The only
input is generated locally with the installed offline Piper model.
"""
import asyncio
import base64
import json
import io
import wave
from math import gcd
import os
from pathlib import Path
import sys
import time
from uuid import uuid4

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly
from websockets.asyncio.client import connect

BASE = Path(__file__).resolve().parents[1]
BACKEND = BASE / 'upstream/Open-LLM-VTuber'
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BASE))
from model_runtime import load_runtime, require_identity
from run_server import init_logger
init_logger('WARNING')
from src.open_llm_vtuber.ac1_runtime import optional_tts
from src.open_llm_vtuber.config_manager import read_yaml, validate_config


async def main():
    expected = load_runtime(BASE)
    require_identity(expected)
    assert expected['model']=='gemma4:12b-it-qat','MT1_GEMMA_REQUIRED'
    os.environ['AC1_TTS_ENABLED'] = '1'
    config = validate_config(read_yaml(str(BACKEND / 'conf.yaml')))
    tts = optional_tts(config.character_config.tts_config)
    assert not getattr(tts, 'disabled', False), 'OFFLINE_TTS_UNAVAILABLE'
    path = await tts.async_generate_audio('请用一句话介绍自己。', 'mt1-ws-synthetic-voice')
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
    request_id = uuid4().hex
    transcript = None
    first_audio = None
    generations = []
    event_trace = []
    errors = []
    invalid_audio_chunks = 0
    replies = []
    audio_chunks = 0
    audio_bytes = 0
    playback_acknowledgements = 0
    first_reply = None
    terminal_state = None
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
        await ws.send(json.dumps({'type': 'mic-audio-end', 'mode':'normal', 'request_id':request_id}))
        while True:
            item = json.loads(await asyncio.wait_for(ws.recv(), 600))
            trace = {'type': item['type']}
            if item['type'] in ('control','full-text','user-input-transcription'):
                trace['text'] = item.get('text')
            if item['type'] == 'audio':
                trace['display_text'] = item.get('display_text')
                trace['has_audio'] = bool(item.get('audio'))
            event_trace.append(trace)
            if item['type'] == 'error':
                errors.append(item.get('message', 'VOICE_CHAIN_ERROR'))
                break
            if item['type'] == 'model_generation_stats':
                generations.append(item)
            if item['type'] == 'user-input-transcription':
                transcript = item.get('text', '')
            if item['type'] == 'audio':
                text = (item.get('display_text') or {}).get('text', '')
                if text:
                    replies.append(text)
                    if first_reply is None:
                        first_reply = time.monotonic() - start
                if item.get('audio'):
                    try:
                        raw = base64.b64decode(item['audio'], validate=True)
                        valid = raw[:4] == b'RIFF' and raw[8:12] == b'WAVE' and len(raw) > 44
                        with wave.open(io.BytesIO(raw), 'rb') as wav:
                            valid = valid and wav.getnchannels() == 1 and wav.getsampwidth() == 2 and wav.getframerate() > 0 and wav.getnframes() > 0
                        if not valid: invalid_audio_chunks += 1
                        if first_audio is None: first_audio = time.monotonic() - start
                        audio_chunks += 1
                        audio_bytes += len(raw)
                    except Exception as exc:
                        invalid_audio_chunks += 1
                        errors.append('INVALID_WAV_' + type(exc).__name__)
            if item['type'] == 'backend-synth-complete':
                # No playback is performed. Acknowledge the protocol after the
                # server has installed its playback-complete waiter.
                await asyncio.sleep(.05)
                await ws.send(json.dumps({'type': 'frontend-playback-complete', 'request_id': request_id}))
                playback_acknowledgements += 1
            if item['type'] == 'generation-state' and item.get('request_id') == request_id and item.get('state') in ('completed','cancelled','timeout','error','budget_exceeded'):
                terminal_state = item['state']
                break
    answer = ''.join(replies)
    checks = {
        'asr_transcribed_introduction': bool(transcript and '介绍自己' in transcript),
        'nonempty_chinese_final_text': bool(answer and any('\u4e00' <= char <= '\u9fff' for char in answer)),
        'no_thinking_in_final_text': '<think>' not in answer,
        'valid_wav_output': audio_chunks > 0 and invalid_audio_chunks == 0,
        'request_bound_terminal_completed': terminal_state == 'completed',
        'playback_protocol_ack': playback_acknowledgements > 0,
        'no_backend_errors': not errors,
        'actual_normal_profile': bool(generations and all(g.get('mode')=='normal' and g.get('request_id')==request_id and g['request']['options']['num_predict']==768 and g['request']['options']['num_ctx']==4096 for g in generations)),
        'actual_model_identity': bool(generations and all(item.get('model') == expected['model'] and item.get('digest') == expected['digest'] and not item.get('thinking_seen') for item in generations)),
    }
    result = {
        'case': 'MT1_synthetic_voice_ws',
        'passed': all(checks.values()),
        'checks': checks,
        'expected_model': expected['model'],
        'expected_digest': expected['digest'],
        'event_trace': event_trace,
        'errors': errors,
        'invalid_audio_chunks': invalid_audio_chunks,
        'generations': generations,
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
        'ack_request_bound':True,
        'terminal_state':terminal_state,
        'request_id':request_id,
        'first_audio_seconds':round(first_audio or 0,3),
        'first_reply_seconds': round(first_reply or 0, 3),
        'total_seconds': round(time.monotonic() - start, 3),
    }
    output = BASE / 'tests/mt1_backend_voice_ws_results.json'
    if output.exists():
        prior = json.loads(output.read_text())
        result['previous_runs'] = prior.get('previous_runs', []) + [{key: value for key, value in prior.items() if key != 'previous_runs'}]
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({k:result[k] for k in ('case','passed','checks','first_reply_seconds','first_audio_seconds','total_seconds')}, ensure_ascii=False), flush=True)
    assert all(checks.values()), 'VOICE_CHECKS_FAILED: ' + ','.join(key for key,value in checks.items() if not value)


if __name__ == '__main__':
    asyncio.run(main())
