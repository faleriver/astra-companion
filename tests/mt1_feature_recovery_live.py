"""Explicit --run checks feature-only shutdown and re-enable on this checkout."""
import argparse
import asyncio
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import sys
import time
from uuid import uuid4
from websockets.asyncio.client import connect

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from mt1_runtime import load_mt1
from model_runtime import load_runtime
from mt1_backend_ws import receive, identity_ok


def semantic_data():
    db = Path(os.environ.get('XDG_DATA_HOME', str(Path.home() / '.local/share'))) / 'astra-companion/core.sqlite3'
    with sqlite3.connect('file:' + str(db) + '?mode=ro', uri=True) as connection:
        settings = dict(connection.execute('SELECT key,value FROM kv WHERE key != "memory_revision"'))
        entities = list(connection.execute('SELECT kind,id,payload,idempotency_key FROM entities ORDER BY kind,id'))
    return {'settings_sha256_excluding_revision': hashlib.sha256(json.dumps(settings, sort_keys=True).encode()).hexdigest(),
            'entities_sha256': hashlib.sha256(json.dumps(entities, sort_keys=True).encode()).hexdigest(),
            'entity_count': len(entities), 'enable_memory': json.loads(settings['enable_memory']),
            'voice_enabled': json.loads(settings['voice_enabled'])}


async def ordinary():
    runtime = Path(os.environ.get('XDG_RUNTIME_DIR', f'/run/user/{os.getuid()}')) / 'astra-companion'
    async with connect('ws://127.0.0.1:12393/client-ws', additional_headers={'Authorization': 'Bearer ' + (runtime / 'backend.token').read_text().strip()},
                       origin='http://astra.localhost', max_size=8 * 1024 * 1024) as ws:
        while True:
            event = json.loads(await asyncio.wait_for(ws.recv(), 30))
            if event['type'] == 'ac1-status':
                assert event['mt1']['enabled'] is False and event['mt1']['thinking_enabled'] is False
                break
        request = uuid4().hex
        start = time.monotonic()
        await ws.send(json.dumps({'type': 'text-input', 'mode': 'normal', 'request_id': request, 'text': '普通模式恢复检查，请只回答：恢复正常。'}))
        result = await receive(ws, request, start)
    assert result['stages'][-1]['state'] == 'completed' and result['reply'].strip() and not result['errors']
    assert identity_ok(result['generations']) and all(s['request']['think'] is False and s['request']['options']['num_ctx'] == 4096 and s['request']['options']['num_predict'] == 768 for s in result['generations'])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('--run', action='store_true'); args = parser.parse_args()
    if not args.run:
        print('Read-only: add --run for the authorized local feature recovery acceptance.'); return
    cfg = load_mt1(ROOT)
    assert all(cfg[k] is True for k in ('enabled', 'memory_enabled', 'thinking_enabled')), 'EXPECTED_INITIAL_FEATURE_FLAGS'
    spec = importlib.util.spec_from_file_location('mt1_feature_recovery', ROOT / 'scripts/mt1-features.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    before, model_before = semantic_data(), load_runtime(ROOT)
    result = {'case': 'C06_live_feature_only_recovery', 'before': before, 'original_flags': {k: cfg[k] for k in ('enabled', 'memory_enabled', 'thinking_enabled')}}
    try:
        result['disable'] = module.apply(ROOT, 'disable', 'all')
        result['normal_when_disabled'] = asyncio.run(ordinary())
    finally:
        result['enable'] = module.apply(ROOT, 'enable', 'all')
        result['after'] = semantic_data()
        result['data_preserved'] = before == result['after']
        result['model_profile_unchanged'] = model_before == load_runtime(ROOT)
        result['passed'] = bool(result.get('normal_when_disabled') and result['data_preserved'] and result['model_profile_unchanged'])
        path = ROOT / 'tests/mt1_feature_recovery_live.json'
        with path.open('x') as out: json.dump(result, out, ensure_ascii=False, indent=2); out.write('\n')
    print(json.dumps({k: result[k] for k in ('case', 'passed', 'data_preserved', 'model_profile_unchanged')}))


if __name__ == '__main__': main()
