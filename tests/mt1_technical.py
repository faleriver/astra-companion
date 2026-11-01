"""Eight fixed Gemma first answers. No inference until explicit collect command.

The rubric stays in q9_technical and is never in candidate_messages. Thinking
text remains solely in the adapter's transient turn, never in this ledger.
"""
import argparse
import asyncio
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import sys
import time
from uuid import uuid4

from q9_technical import ROOT, original_prompts, VARIANTS, sha, timestamp, EXPECTED_PERSONA_SHA256

DEFAULT_OUTPUT = ROOT / 'tests/mt1_technical_results.jsonl'


def plan():
    originals = original_prompts()
    result = []
    for kind in ('original', 'variant'):
        for language, original in (('java', 'G3_redisson'), ('go', 'G3_go_linked_list')):
            prompt = originals[original] if kind == 'original' else VARIANTS[language]
            for mode in ('normal', 'deep'):
                result.append({'case_id': f'{language}-{kind}-{mode}', 'language': language,
                    'kind': kind, 'mode': mode, 'prompt': prompt, 'prompt_sha256': sha(prompt)})
    return result


def emit(out, record):
    out.write(json.dumps(record, ensure_ascii=False) + '\n'); out.flush(); os.fsync(out.fileno())


async def collect(case_id, output):
    case = next(c for c in plan() if c['case_id'] == case_id)
    sys.path[:0] = [str(ROOT), str(ROOT / 'upstream/Open-LLM-VTuber')]
    from model_runtime import load_runtime, require_identity, api_request
    from src.open_llm_vtuber.ac1_generation import request_identity, turn_scope
    from src.open_llm_vtuber.agent.stateless_llm.ollama_llm import OllamaLLM
    import yaml
    from loguru import logger
    logger.remove()  # no third-party exception/prompt dumps
    spec = importlib.util.spec_from_file_location('mt1_monitor', ROOT / 'scripts/mt1-monitor.py')
    monitor = importlib.util.module_from_spec(spec); spec.loader.exec_module(monitor)
    cfg = load_runtime(ROOT); require_identity(cfg)
    if cfg['model'] != 'gemma4:12b-it-qat': raise ValueError('GEMMA_REQUIRED')
    resident = api_request('/api/ps', timeout=5)['models']
    if len(resident) > 1 or any(m['digest'] != cfg['digest'] for m in resident):
        raise ValueError('SINGLE_GEMMA_RESIDENCY_REQUIRED')
    persona = yaml.safe_load((ROOT / 'upstream/Open-LLM-VTuber/conf.yaml').read_text())['character_config']['persona_prompt']
    if sha(persona) != EXPECTED_PERSONA_SHA256: raise ValueError('UNCHANGED_PERSONA_REQUIRED')
    turn = request_identity({'type': 'text-input', 'mode': case['mode'], 'request_id': uuid4().hex}, 'mt1-synthetic-' + uuid4().hex)
    base = {**case, 'model': cfg['model'], 'digest': cfg['digest'], 'system_sha256': sha(persona),
            'profile': turn.profile, 'sampling': {k: cfg[k] for k in ('temperature', 'top_p', 'top_k')},
            'tools': [], 'memory_used': False, 'tts_used': False, 'pre_request_residency': resident}
    output.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(output, os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'a+', encoding='utf8') as out:
        fcntl.flock(out, fcntl.LOCK_EX | fcntl.LOCK_NB)
        out.seek(0)
        if any(json.loads(line).get('case_id') == case_id for line in out if line.strip()):
            raise ValueError('FIRST_ANSWER_ALREADY_ATTEMPTED')
        emit(out, {**base, 'status': 'started', 'timestamp': timestamp()})
        result = {**base, 'status': 'completed', 'timestamp': timestamp(), 'reply': '', 'generations': [], 'states': [], 'issues': []}
        samples, alerts = [], []
        collector, guard = monitor.Collector(), monitor.Guard()
        started = time.monotonic()

        async def sender(raw):
            event = json.loads(raw)
            if event.get('type') == 'generation-state':
                result['states'].append({k: event[k] for k in ('state', 'elapsed_seconds', 'mode', 'profile_revision') if k in event})

        turn.sender = sender

        async def infer():
            with turn_scope(turn):
                llm = OllamaLLM(cfg['model'], cfg['base_url'])
                async for event in llm.chat_completion([{'role': 'user', 'content': case['prompt']}], system=persona, tools=None):
                    if isinstance(event, str):
                        result['reply'] += event
                    elif isinstance(event, dict) and event.get('type') == 'model_generation_stats':
                        result['generations'].append(event)
                    else:
                        result['issues'].append('UNEXPECTED_TOOL_OR_EVENT')

        task = asyncio.create_task(infer())
        try:
            while not task.done():
                sample = await asyncio.to_thread(collector.sample)
                samples.append(sample); alerts = guard.update(sample)
                if alerts:
                    task.cancel(); result['issues'].append('RESOURCE_GUARD_STOP'); break
                await asyncio.wait({task}, timeout=1)
            await task
            result['completion_state'] = turn.completion_state
            if turn.completion_state != 'completed': result['issues'].append('OUTPUT_BUDGET_EXCEEDED')
            if not result['reply'].strip() or not result['generations']: result['issues'].append('NO_FINAL_OR_STATS')
            for stat in result['generations']:
                if stat['request']['think'] != (case['mode'] == 'deep'): result['issues'].append('WRONG_THINK_MODE')
                if stat['done_reason'] != 'stop': result['issues'].append('INCOMPLETE_ANSWER')
        except BaseException as error:
            result['status'] = 'cancelled' if isinstance(error, asyncio.CancelledError) else 'error'
            result['error_code'] = str(error) if getattr(error, 'code', None) else type(error).__name__
            result['issues'].append('REQUEST_DID_NOT_COMPLETE')
        finally:
            turn.close()
            result['total_seconds'] = round(time.monotonic() - started, 3)
            result['resources'] = monitor.summarize(samples, alerts)
            emit(out, result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('plan', 'collect'))
    parser.add_argument('--case', choices=[c['case_id'] for c in plan()])
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    if args.command == 'plan':
        print(json.dumps(plan(), ensure_ascii=False, indent=2)); return
    if not args.case: parser.error('--case required')
    value = asyncio.run(collect(args.case, args.output))
    print(json.dumps({k: value[k] for k in ('case_id', 'status', 'issues', 'total_seconds')}, ensure_ascii=False))


if __name__ == '__main__': main()
