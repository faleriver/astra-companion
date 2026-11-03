"""Opt-in one real Gemma emoji answer; no consent, speech or tools are enabled."""
import argparse
import asyncio
import json
import time
from uuid import uuid4
from mt1_backend_ws import opened, receive, identity_ok
from product_memory_live import core, ROOT


async def run():
    before = core(); ws = await opened()
    try:
        prompt = '请用一句自然的问候向我打招呼，并在句末放三个真正的 emoji 表情。不要把方括号里的角色动作标签当作 emoji。'
        request_id = uuid4().hex; start = time.monotonic()
        await ws.send(json.dumps({'type': 'text-input', 'mode': 'normal', 'request_id': request_id, 'text': prompt}))
        result = await receive(ws, request_id, start)
        after = core()
        checks = {'locked_model': identity_ok(result['generations']),
                  'unicode_emoji_received': any(0x1F000 <= ord(char) <= 0x1FAFF or 0x2600 <= ord(char) <= 0x27BF for char in result['reply']),
                  'no_control_tags_in_display': not any(tag in result['reply'] for tag in ('[joy]', '[neutral]', '[smirk]')),
                  'completed': result['stages'][-1]['state'] == 'completed',
                  'no_tools': not result['tools'], 'no_errors': not result['errors'],
                  'settings_preserved': before['settings'] == after['settings'],
                  'no_memory_saved': len(before['memories']) == len(after['memories']) and len(before['memory_proposals']) == len(after['memory_proposals'])}
        record = {'passed': all(checks.values()), 'checks': checks, 'prompt': prompt, **result,
                  'scope': 'One first answer on authenticated real Gemma/backend. No cherry-picking, voice/consent/permission changes or tool calls. Frontend color glyphs checked separately.'}
        (ROOT / 'tests/character_emoji_after.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps({'passed': record['passed'], 'checks': checks, 'reply': result['reply']}, ensure_ascii=False), flush=True)
        return record['passed']
    finally:
        await ws.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('--run', action='store_true')
    if parser.parse_args().run: raise SystemExit(0 if asyncio.run(run()) else 1)
    print('Read-only plan; --run sends one synthetic greeting, preserves Core settings and never approves operations.')
