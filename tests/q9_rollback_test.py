"""Incremental Q9 recovery fixtures: no live process, inference or user data writes."""
from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import sqlite3
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('q9_recovery_fixture', ROOT / 'scripts/q9-rollback.py')
q9 = importlib.util.module_from_spec(spec); spec.loader.exec_module(q9)
YAML_PYTHON = ROOT / 'upstream/Open-LLM-VTuber/.venv/bin/python'


def conf(model, temperature, keep_alive, *, speed=1.0):
    return f'''# Synthetic config; CPU speech and safeguards must survive.
system_config:
  host: 127.0.0.1
  port: 12393
character_config:
  persona_prompt: Keep the G12 natural-language and safety fixes.
  agent_config:
    agent_settings:
      basic_memory_agent:
        llm_provider: ollama_llm
        use_mcpp: true
        mcp_enabled_servers: [astra-safe-tools]
    llm_configs:
      ollama_llm:
        base_url: http://127.0.0.1:11434/v1
        model: {model}
        temperature: {temperature}
        keep_alive: {keep_alive}
        unload_at_exit: true
  asr_config:
    asr_model: sherpa_onnx_asr
    provider: cpu
  tts_config:
    tts_model: sherpa_onnx_tts
    voice: Huayan
    provider: cpu
    speed: {speed}
'''.encode()


@pytest.fixture
def fixture(tmp_path):
    root = tmp_path / 'checkout'; root.mkdir()
    cp = root / '.runtime/q9/checkpoint'; cp.mkdir(parents=True)
    runtime = tmp_path / 'runtime/bin/ollama'; runtime.parent.mkdir(parents=True)
    runtime.write_text('SYNTHETIC unchanged user Ollama')
    checkpoint = {'root': {'head': '1' * 40}, 'backend': {'head': '2' * 40}, 'desktop': {'head': '3' * 40},
                  'runtime_binary': str(runtime), 'runtime_binary_sha256': q9.file_digest(runtime)}
    (cp / 'checkpoint.json').write_text(json.dumps(checkpoint))
    base_profile = {'schema_version': 1, 'model': q9.GEMMA, 'digest': 'a' * 64,
                    'display_name': 'Gemma 4 12B QAT（本地）', 'num_ctx': 4096, 'num_predict': 768,
                    'base_url': 'http://127.0.0.1:11434/v1', 'chat_url': 'http://127.0.0.1:11434/api/chat',
                    'think': False, 'no_cloud': True, 'max_loaded_models': 1, 'num_parallel': 1,
                    'temperature': 1.0, 'top_p': .95, 'top_k': 64, 'keep_alive': 300,
                    'rollback': {'model': 'astra-qwen3:4b', 'checkpoint': '.runtime/g12/checkpoint'}}
    current_profile = deepcopy(base_profile)
    current_profile.update(model=q9.QWEN, digest='b' * 64, display_name='Qwen 3.5 9B（本地）',
                           temperature=.7, top_p=.8, top_k=20, keep_alive=1800,
                           rollback={'model': q9.GEMMA, 'checkpoint': '.runtime/q9/checkpoint'})
    snapshots = {q9.PROFILE: json.dumps(base_profile).encode(),
                 q9.LOCK: json.dumps({'model': q9.GEMMA, 'digest': 'a' * 64, 'technical_acceptance': 'failed'}).encode(),
                 q9.CONF: conf(q9.GEMMA, 1.0, 300)}
    current = {q9.PROFILE: json.dumps(current_profile).encode(),
               q9.LOCK: json.dumps({'model': q9.QWEN, 'digest': 'b' * 64}).encode(),
               q9.CONF: conf(q9.QWEN, .7, 1800)}
    for path in snapshots:
        backup = cp / 'files' / path; backup.parent.mkdir(parents=True, exist_ok=True); backup.write_bytes(snapshots[path])
        target = root / path; target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(current[path])
    (root / 'model_runtime.py').write_text('# SYNTHETIC G12 engineering plus safe Q9 support; keep it')
    (root / 'docs/G12_DEPLOY_REPORT.md').write_text('G3 technical acceptance FAILED; do not erase this status.')
    codec = q9.YamlCodec(python=YAML_PYTHON)
    manifest = q9.build_manifest(root, codec)
    manifest_path = cp / 'rollback-manifest.json'; manifest_path.write_text(json.dumps(manifest))
    return root, cp, codec, manifest_path, snapshots


class IOFixture:
    def __init__(self, *, external=None, unhealthy_external=False, gemma_available=True, extra_resident=False):
        self.events, self.started = [], False
        self.external, self.unhealthy_external = external, unhealthy_external
        self.gemma_available, self.extra_resident = gemma_available, extra_resident
    def listener_present(self, service): return self.external == service
    def command(self, argv, timeout=180):
        self.events.append(('command', list(argv)))
        assert not any(value in ('git', 'reset', 'clean') or 'g12-rollback' in value for value in argv)
        assert not (argv[-2:] == ['stop', 'core'])
        if argv[-1] == 'status':
            result = {name: {'ready': True, 'owned_process': True} for name in ('desktop', 'backend', 'core', 'ollama')}
            if self.external:
                result[self.external]['owned_process'] = False
                if self.unhealthy_external: result[self.external]['ready'] = False
            return subprocess.CompletedProcess(argv, 0, json.dumps(result).encode(), b'')
        if argv[-1] == 'start': self.started = True
        return subprocess.CompletedProcess(argv, 0, b'', b'')
    def api(self, service, path, payload=None, token=None):
        self.events.append(('api', service, path, payload))
        if path == '/api/tags': return {'models': [{'name': q9.GEMMA, 'digest': 'a' * 64}] if self.gemma_available else []}
        if path == '/api/ps':
            return {'models': [{'name': 'unrelated:latest'}] if self.extra_resident else [] if self.started else [{'name': q9.QWEN, 'digest': 'b' * 64}]}
        if path == '/api/chat':
            assert payload == {'model': q9.QWEN, 'messages': [], 'stream': False, 'keep_alive': 0}
            return {'done': True, 'done_reason': 'unload'}
        if path == '/ac1/status':
            assert token == 'fixture-token'
            return {'model': q9.GEMMA, 'cloud_enabled': False}
        raise AssertionError('Unexpected API')


def mutations(events):
    return [event for event in events if event[0] == 'api' and event[2] == '/api/chat'
            or event[0] == 'command' and ('stop' in event[1] or event[1][-1] == 'start')]


def test_plan_is_incremental_and_no_source_restore_command_exists(fixture):
    root, cp, codec, path, snapshots = fixture
    plan = q9.build_plan(root, path, codec)
    assert plan['ready']
    assert {item['path'] for item in plan['actions']} == {q9.PROFILE, q9.LOCK, q9.CONF}
    assert plan['database_action'] == 'untouched'
    assert plan['baseline']['technical_acceptance'] == 'G12_G3_FAILED_NOT_RETESTED'


def test_apply_restores_only_gemma_model_fields_and_preserves_voice_source_data(fixture, tmp_path):
    root, cp, codec, path, snapshots = fixture
    # User speech-speed edit after the manifest is intentionally allowed and kept.
    (root / q9.CONF).write_bytes(conf(q9.QWEN, .7, 1800, speed=1.2))
    engine_before = q9.read_small(root / 'model_runtime.py')
    report_before = q9.read_small(root / 'docs/G12_DEPLOY_REPORT.md')
    db_path = tmp_path / 'private-user.sqlite3'
    db = sqlite3.connect(db_path); db.execute('CREATE TABLE settings(key TEXT,value TEXT)')
    db.execute("INSERT INTO settings VALUES('voice_enabled','true')"); db.commit(); db.close()
    database_before = q9.file_digest(db_path)
    io = IOFixture()
    result = q9.apply_recovery(root, path, codec, io, token_reader=lambda: 'fixture-token')
    assert result['ok'] and result['model'] == q9.GEMMA
    assert result['technical_acceptance'] == 'G12_G3_FAILED_NOT_RETESTED'
    assert q9.read_small(root / q9.PROFILE) == snapshots[q9.PROFILE]
    assert q9.read_small(root / q9.LOCK) == snapshots[q9.LOCK]
    merged = codec.merge(q9.read_small(root / q9.CONF), snapshots[q9.CONF])
    assert merged['current_owned_sha256'] == merged['baseline_owned_sha256']
    assert b'speed: 1.2' in q9.read_small(root / q9.CONF)
    assert b'Huayan' in q9.read_small(root / q9.CONF) and b'provider: cpu' in q9.read_small(root / q9.CONF)
    assert q9.read_small(root / 'model_runtime.py') == engine_before
    assert q9.read_small(root / 'docs/G12_DEPLOY_REPORT.md') == report_before
    assert q9.file_digest(db_path) == database_before
    operations = []
    for event in mutations(io.events):
        operations.append('unload:Qwen' if event[0] == 'api' else ':'.join(event[1][-2:]) if 'stop' in event[1] else 'start')
    assert operations == ['stop:desktop', 'stop:backend', 'unload:Qwen', 'stop:ollama', 'start']


@pytest.mark.parametrize('failure', ['profile_edit', 'ollama_conf_edit', 'checkpoint_edit', 'runtime_edit', 'external_ollama', 'unhealthy_external', 'missing_gemma', 'unrelated_resident'])
def test_preflight_refuses_before_any_stop_or_unload(fixture, failure):
    root, cp, codec, path, snapshots = fixture
    if failure == 'profile_edit':
        obj = json.loads(q9.read_small(root / q9.PROFILE)); obj['keep_alive'] = 300
        (root / q9.PROFILE).write_text(json.dumps(obj))
    if failure == 'ollama_conf_edit': (root / q9.CONF).write_bytes(conf(q9.QWEN, .6, 1800))
    if failure == 'checkpoint_edit': (cp / 'checkpoint.json').write_text((cp / 'checkpoint.json').read_text() + '\n')
    if failure == 'runtime_edit':
        binary = json.loads((cp / 'checkpoint.json').read_text())['runtime_binary']
        Path(binary).write_text('SYNTHETIC changed runtime')
    io = IOFixture(external='ollama' if failure in ('external_ollama', 'unhealthy_external') else None,
                   unhealthy_external=failure == 'unhealthy_external',
                   gemma_available=failure != 'missing_gemma', extra_resident=failure == 'unrelated_resident')
    before = q9.read_small(root / q9.PROFILE)
    with pytest.raises(q9.RecoveryError): q9.apply_recovery(root, path, codec, io, token_reader=lambda: 'fixture-token')
    assert mutations(io.events) == []
    assert q9.read_small(root / q9.PROFILE) == before


def test_model_only_yaml_merge_preserves_persona_tool_gate_and_voice(fixture):
    root, cp, codec, path, snapshots = fixture
    current = conf(q9.QWEN, .7, 1800, speed=1.1)
    result = codec.merge(current, snapshots[q9.CONF])
    assert result['untouched_sha256'] == result['merged_untouched_sha256']
    assert 'Keep the G12 natural-language and safety fixes.' in result['merged_text']
    assert 'mcp_enabled_servers: [astra-safe-tools]' in result['merged_text']
    assert 'speed: 1.1' in result['merged_text']
    assert result['merged_owned_sha256'] == result['baseline_owned_sha256']


def test_symlink_profile_is_refused_without_reading_target(fixture, tmp_path):
    root, cp, codec, path, snapshots = fixture
    profile = root / q9.PROFILE
    outside = tmp_path / 'outside.json'; outside.write_bytes(profile.read_bytes())
    profile.unlink(); profile.symlink_to(outside)
    with pytest.raises(OSError): q9.build_plan(root, path, codec)
    assert outside.read_bytes() != snapshots[q9.PROFILE]


def test_manifest_cannot_accidentally_seal_gemma_before_candidate_activation(fixture):
    root, cp, codec, path, snapshots = fixture
    for relative, raw in snapshots.items(): (root / relative).write_bytes(raw)
    with pytest.raises(q9.RecoveryError, match='CANDIDATE_PROFILE_NOT_ACTIVE_FOR_SEAL'):
        q9.build_manifest(root, codec)
