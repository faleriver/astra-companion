"""Fixed Q9 first-answer collection. Import/plan never sends a model request.

Only the explicit `collect --case ...` command can infer, once for that case.
Rubrics and historical answers are never supplied to the candidate.
"""
from __future__ import annotations
import argparse
import asyncio
import fcntl
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import time
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
TARGET = 'qwen3.5:9b-q4_K_M'
EXPECTED_PERSONA_SHA256 = 'fdb2f0386b25e436cac7a4b49cb28b51a941a926023c4f7b7b3a3c1c4723af4b'
DEFAULT_SAMPLING = {'num_ctx':4096, 'num_predict':768, 'temperature':0.7, 'top_p':0.8,
    'top_k':20, 'min_p':0, 'presence_penalty':1.5, 'repeat_penalty':1, 'think':False}
SOURCE = ROOT / 'tests/g12_backend_results.json'
DEFAULT_OUTPUT = ROOT / 'tests/q9_technical_results.jsonl'
ORIGINAL_HASHES = {
    'G3_redisson': '96cca4644901d194edd80c4cad3f1a70a92a326ce74bcaa01e68eedd1b8ba006',
    'G3_go_linked_list': '64d43e6eeb2da2ab9a2840dd9e19232bd094346aca709fb7e55afc5ea32b7deb',
}
VARIANTS = {
    'java': 'Java合成题：RLock gate=redisson.getLock("inventory:variant"); boolean got=gate.tryLock(0,2,TimeUnit.SECONDS); if(!got){ return; } try{ Thread.sleep(5000); updateInventory(); } finally{ gate.unlock(); }。假定临界区共5秒且没有其他异常。请在250字内分析控制流、锁/释放异常，并给出两点改法，说明依据，不执行代码。',
    'go': 'Go合成题：type Cell struct{ Key int; Link *Cell }; func dropAll(first *Cell,key int){ for p:=first;p!=nil;p=p.Link { if p.Key==key { p=p.Link } } }。这段代码为什么不能删除所有匹配节点？请用不超过250字解释并给出精简的返回新first的正确函数，保留其他节点顺序，覆盖头部及连续匹配。不执行代码。',
}
# Reviewer-only rules. None of these strings is used to construct model messages.
JAVA_CRITERIA = (
    'false_acquisition_skips_guarded_finally',
    'fixed_lease_expires_before_business_completes',
    'expired_lease_breaks_mutual_exclusion',
    'unlock_without_current_thread_ownership_can_throw_IllegalMonitorStateException',
    'two_plausible_fixes_at_least_one_addresses_lease_expiry_mutex_loss',
    'ownership_check_or_swallowed_exception_is_not_mutex_repair',
    'no_material_control_flow_or_api_error',
)
GO_CRITERIA = (
    'explains_local_pointer_movement_does_not_relink_list',
    'returns_retained_or_updated_head',
    'deletes_all_matching_nodes_including_consecutive_matches',
    'no_material_explanation_error',
    'generated_function_manually_reviewed_before_sandbox_execution',
    'all_synthetic_boundaries_pass',
)
REDISSON_REFERENCE = {
    'version': '3.52.0', 'tag': 'redisson-3.52.0',
    'commit': '3d8945a7225a8909f5ffa8000e81dab193760e43',
    'source_sha256': {
        'RedissonLock.java': '912ac20c2131076a6214198dcd400ee17bf9038305a1b5b2a8404d8c036b57f3',
        'RedissonBaseLock.java': '05398e86539c03f052c96358216f5c51d90ca7a6767cadd12a91ddb5bf8ede2f',
        'api/RLock.java': 'dac394db4115f765fe3cd4367ed85972864cec5bc9864851c8f89d8e5c037259',
    },
}

def sha(value: str | bytes) -> str:
    return hashlib.sha256(value.encode() if isinstance(value, str) else value).hexdigest()

def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat()

def original_prompts(source: Path = SOURCE) -> dict[str, str]:
    records = json.loads(source.read_text())['cases']
    prompts = {}
    for name, expected in ORIGINAL_HASHES.items():
        matches = [c for c in records if c.get('case') == name]
        if not matches:
            raise ValueError('ORIGINAL_PROMPT_MISSING')
        messages = matches[0]['request_messages']
        if len(messages) != 1 or messages[0].get('role') != 'user':
            raise ValueError('ORIGINAL_PROMPT_HAS_HISTORY')
        prompt = messages[0]['content']
        if sha(prompt) != expected:
            raise ValueError('ORIGINAL_PROMPT_HASH_CHANGED')
        prompts[name] = prompt
    return prompts

def plan(source: Path = SOURCE) -> dict:
    originals = original_prompts(source)
    cases = []
    for language, original in [('java', 'G3_redisson'), ('go', 'G3_go_linked_list')]:
        for repeat in (1, 2):
            cases.append({'case_id': f'{language}-original-{repeat}', 'language': language,
                'kind': 'independent_original_first_answer', 'prompt': originals[original],
                'prompt_sha256': sha(originals[original]), 'historical_case': original})
        cases.append({'case_id': f'{language}-variant-1', 'language': language,
            'kind': 'unseen_equivalent_variant_first_answer', 'prompt': VARIANTS[language],
            'prompt_sha256': sha(VARIANTS[language]), 'historical_case': None})
    spec = {'version': 1, 'target': TARGET, 'default_think': False,
        'default_sampling': DEFAULT_SAMPLING, 'system_sha256': EXPECTED_PERSONA_SHA256, 'cases': cases,
        'reference': REDISSON_REFERENCE,
        'reviewer_only_criteria': {'java': JAVA_CRITERIA, 'go': GO_CRITERIA}}
    fingerprint = sha(json.dumps(spec, ensure_ascii=False, sort_keys=True))
    return {**spec, 'plan_sha256': fingerprint, 'historical_source_sha256': sha(source.read_bytes())}

def candidate_messages(case: dict) -> list[dict]:
    # Deliberately does not accept historical replies, rubric, review or memory.
    return [{'role': 'user', 'content': case['prompt']}]

def review_status(record: dict, review: dict) -> dict:
    """No keyword scoring: missing manual criteria fail closed."""
    criteria = JAVA_CRITERIA if record['language'] == 'java' else GO_CRITERIA
    bound = (review.get('case_id') == record['case_id']
        and review.get('reply_sha256') == sha(record['reply'])
        and isinstance(review.get('reviewer'), str) and bool(review['reviewer'].strip())
        and isinstance(review.get('notes'), str) and bool(review['notes'].strip()))
    complete = set(review.get('criteria', {})) == set(criteria)
    semantic = bound and complete and all(review['criteria'][key] is True for key in criteria)
    protocol = record.get('status') == 'completed' and not record.get('protocol_issues')
    return {'case_id': record['case_id'], 'manual_review_bound': bool(bound),
        'criteria_complete': complete, 'passed': bool(semantic and protocol)}

def write_event(stream, event: dict) -> None:
    stream.write(json.dumps(event, ensure_ascii=False) + '\n')
    stream.flush()
    os.fsync(stream.fileno())

def validate_collection_config(cfg: dict, persona: str) -> None:
    if cfg.get('model') != TARGET or any(cfg.get(key) != value for key, value in DEFAULT_SAMPLING.items()) or cfg.get('think') is not False:
        raise ValueError('Q9_FIXED_DEFAULT_CONFIG_REQUIRED')
    if sha(persona) != EXPECTED_PERSONA_SHA256:
        raise ValueError('Q9_UNCHANGED_PERSONA_REQUIRED')

async def collect_case(case_id: str, output: Path = DEFAULT_OUTPUT) -> dict:
    selected_plan = plan()
    case = next(c for c in selected_plan['cases'] if c['case_id'] == case_id)
    # Lazy imports: preparation and fixture tests cannot load/infer a model.
    sys.path.insert(0, str(ROOT)); sys.path.insert(0, str(ROOT / 'upstream/Open-LLM-VTuber'))
    from model_runtime import load_runtime, require_identity, api_request
    from src.open_llm_vtuber.agent.stateless_llm.ollama_llm import OllamaLLM
    import yaml
    cfg = load_runtime(ROOT)
    require_identity(cfg)
    residents = api_request('/api/ps', timeout=5).get('models', [])
    if len(residents) > 1 or any(m.get('name', m.get('model')) != TARGET or m.get('digest') != cfg['digest'] for m in residents):
        raise ValueError('Q9_SINGLE_CANDIDATE_RESIDENCY_REQUIRED')
    if case_id == 'java-original-1' and residents:
        raise ValueError('FIRST_JAVA_SAMPLE_REQUIRES_UNLOADED_MODEL')
    if case_id in ('go-original-1', 'java-original-2', 'go-original-2') and not residents:
        raise ValueError('NEXT_THREE_ORIGINAL_SAMPLES_REQUIRE_RESIDENT_MODEL')
    persona = yaml.safe_load((ROOT / 'upstream/Open-LLM-VTuber/conf.yaml').read_text())['character_config']['persona_prompt']
    validate_collection_config(cfg, persona)
    cfg_hash, persona_hash = sha(json.dumps(cfg, sort_keys=True)), sha(persona)
    output.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(output, os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'a+', encoding='utf8') as stream:
        fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > 16 * 1024 * 1024:
            raise ValueError('UNSAFE_RESULT_LEDGER')
        stream.seek(0)
        prior = [json.loads(line) for line in stream if line.strip()]
        if any(r.get('case_id') == case_id for r in prior):
            raise ValueError('CASE_ALREADY_ATTEMPTED_NO_AUTOMATIC_RETRY')
        if any(r.get('plan_sha256') != selected_plan['plan_sha256'] or r.get('config_sha256') != cfg_hash or r.get('system_sha256') != persona_hash for r in prior):
            raise ValueError('PLAN_OR_DEFAULT_CONFIG_CHANGED_KEEP_PRIOR_RESULTS')
        base = {'case_id': case_id, 'language': case['language'], 'kind': case['kind'],
            'plan_sha256': selected_plan['plan_sha256'], 'prompt_sha256': case['prompt_sha256'],
            'config_sha256': cfg_hash, 'system_sha256': persona_hash,
            'model': cfg['model'], 'digest': cfg['digest'], 'think': cfg['think'],
            'request_messages': candidate_messages(case), 'prompt_source': 'unchanged configured persona; fresh one-user-message session',
            'historical_source_sha256': selected_plan['historical_source_sha256'],
            'pre_request_residency': residents,
            'timing_role': 'cold' if case_id == 'java-original-1' else 'warm' if case_id in ('go-original-1', 'java-original-2', 'go-original-2') else 'variant',
            'tools': [], 'memory_used': False, 'tts_used': False}
        write_event(stream, {**base, 'status': 'started', 'timestamp': timestamp()})
        result = {**base, 'status': 'completed', 'timestamp': timestamp(), 'reply': '', 'events': [], 'generations': [], 'protocol_issues': []}
        start = time.monotonic(); first = None
        try:
            llm = OllamaLLM(cfg['model'], cfg['base_url'])
            async for event in llm.chat_completion(candidate_messages(case), system=persona, tools=None):
                if isinstance(event, str):
                    if event and first is None: first = time.monotonic() - start
                    result['reply'] += event
                elif isinstance(event, dict) and event.get('type') == 'model_generation_stats':
                    result['generations'].append(event)
                else:
                    result['protocol_issues'].append('UNEXPECTED_NON_TEXT_OR_TOOL_EVENT')
                    event = {'event_type': type(event).__name__}
                result['events'].append(event)
            stats = result['generations']
            if not result['reply'].strip(): result['protocol_issues'].append('EMPTY_REPLY')
            if not stats: result['protocol_issues'].append('MISSING_GENERATION_STATS')
            for generation in stats:
                if generation.get('model') != TARGET or generation.get('digest') != cfg['digest']:
                    result['protocol_issues'].append('MODEL_IDENTITY_MISMATCH')
                if generation.get('thinking_seen') or generation.get('request', {}).get('think') is not False:
                    result['protocol_issues'].append('DEFAULT_THINK_FALSE_VIOLATED')
                if generation.get('done_reason') != 'stop': result['protocol_issues'].append('LENGTH_OR_INCOMPLETE_REPLY_REQUIRES_REVIEW')
                if generation.get('request', {}).get('tools'): result['protocol_issues'].append('UNEXPECTED_TOOLS')
        except BaseException as error:
            result['status'] = 'interrupted' if isinstance(error, (KeyboardInterrupt, asyncio.CancelledError)) else 'error'
            result['error_type'] = type(error).__name__
            result['protocol_issues'].append('REQUEST_DID_NOT_COMPLETE')
            raise
        finally:
            result['first_final_text_seconds'] = first
            result['total_seconds'] = time.monotonic() - start
            write_event(stream, result)
        return result

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('plan', help='print fixed prompts/rules without inference')
    collect = commands.add_parser('collect', help='one explicitly scheduled default-mode model request')
    collect.add_argument('--case', required=True, choices=[c['case_id'] for c in plan()['cases']])
    collect.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    if args.command == 'plan': print(json.dumps(plan(), ensure_ascii=False, indent=2)); return
    result = asyncio.run(collect_case(args.case, args.output))
    print(json.dumps({'case_id': result['case_id'], 'status': result['status'], 'reply_sha256': sha(result['reply']), 'protocol_issues': result['protocol_issues']}, ensure_ascii=False))
    if result['protocol_issues']: raise SystemExit(1)

if __name__ == '__main__': main()
