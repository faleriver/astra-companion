"""G12 conservative resource guard and synthetic Core contracts; no model load."""
from copy import deepcopy
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import sys

import pytest

from astra_core.core import Core
from astra_core.security import CoreError

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('g12_monitor_fixture', ROOT / 'scripts/g12-monitor.py')
monitor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(monitor)


def sample(at=0, available=1024, swap_in=0, swap_out=0, oom=0):
    return {'type': 'sample', 'at': 'fixture', 'monotonic': float(at),
            'mem_available_bytes': available * monitor.MIB, 'swap_total_bytes': 4 * 1024 * monitor.MIB,
            'swap_free_bytes': 1900 * monitor.MIB, 'pswpin_pages_total': swap_in,
            'pswpout_pages_total': swap_out, 'pswpin_pages_delta': swap_in,
            'pswpout_pages_delta': swap_out, 'oom_kill_delta': oom,
            'cpu_percent': 10, 'gpu': {'devices': [{'index': 0, 'used_mib': 4000}]},
            'watched_processes': {}}


def test_low_memory_requires_ten_continuous_seconds_and_resets():
    guard = monitor.Guard()
    for at in range(10): assert guard.update(sample(at, available=511)) == []
    assert guard.update(sample(10, available=511))[0]['code'] == 'LOW_MEMORY_SUSTAINED'
    guard = monitor.Guard()
    assert guard.update(sample(0, available=511)) == []
    assert guard.update(sample(9, available=512)) == []  # Recovery resets, equality is not below threshold.
    assert guard.update(sample(15, available=511)) == []
    assert guard.update(sample(24, available=511)) == []
    assert guard.update(sample(25, available=511))[0]['code'] == 'LOW_MEMORY_SUSTAINED'


def test_new_oom_and_process_identity_loss_are_explicit_stop_alerts():
    guard = monitor.Guard()
    assert guard.update(sample(0, oom=1))[0]['code'] == 'OOM_EVENT'
    data = sample(1); data['watched_processes'] = {'owned_backend': {'alive': False, 'pid': 123}}
    assert guard.update(data)[0]['code'] == 'WATCHED_PROCESS_EXITED'


def test_used_swap_is_not_new_swapping_or_an_automatic_failure():
    guard = monitor.Guard()
    for at in range(15): assert guard.update(sample(at), interaction_lag=True) == []
    assert monitor.summary([sample(0), sample(10)], [])['initial_swap_used_mib'] > 2000
    assert monitor.summary([sample(0), sample(10)], [])['stop_requested'] is False


def test_sustained_swap_needs_separate_interaction_lag_evidence():
    guard = monitor.Guard()
    for at in range(10): assert guard.update(sample(at, swap_in=5), interaction_lag=False) == []
    alerts = guard.update(sample(10, swap_in=5), interaction_lag=True)
    assert alerts[0]['code'] == 'SWAPPING_WITH_OBSERVED_INTERACTION_LAG'


def test_multiple_resident_models_violates_single_model_contract():
    data = sample(); data['ollama'] = {'models': [{'name': 'selected'}, {'name': 'unexpected'}]}
    assert monitor.Guard().update(data)[0]['code'] == 'MULTIPLE_RESIDENT_MODELS'


def test_summary_reports_counter_deltas_and_whole_device_peak():
    first = sample(0, swap_in=100, swap_out=200)
    last = sample(5, available=768, swap_in=103, swap_out=207)
    last['gpu']['devices'][0]['used_mib'] = 7000
    result = monitor.summary([first, last], [])
    assert result['min_mem_available_mib'] == 768
    assert result['pswpin_pages_delta'] == 3 and result['pswpout_pages_delta'] == 7
    assert result['peak_device_vram_used_mib'] == {'0': 7000}
    assert result['swap_counter_page_bytes'] == os.sysconf('SC_PAGE_SIZE')


def test_cli_guard_emits_stop_request_without_signalling_any_process(tmp_path, monkeypatch, capsys):
    clock = [0.0]
    class FakeCollector:
        def __init__(self, *args): pass
        def sample(self): return sample(clock[0], available=400)
    monkeypatch.setattr(monitor, 'Collector', FakeCollector)
    monkeypatch.setattr(monitor.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(monitor.time, 'sleep', lambda seconds: clock.__setitem__(0, clock[0] + seconds))
    def forbidden(*args): raise AssertionError('Monitor must never signal a process')
    monkeypatch.setattr(monitor.os, 'kill', forbidden)
    monkeypatch.setattr(monitor.os, 'killpg', forbidden)
    log, report = tmp_path / 'samples.jsonl', tmp_path / 'summary.json'
    monkeypatch.setattr(sys, 'argv', ['g12-monitor.py', '--duration', '20', '--interval', '2', '--output', str(log), '--summary', str(report)])
    assert monitor.main() == 2
    result = json.loads(report.read_text())
    assert result['stop_requested'] is True
    assert result['alerts'][0]['code'] == 'LOW_MEMORY_SUSTAINED'
    assert result['elapsed_seconds'] == 10
    assert any(row['type'] == 'alert' for row in map(json.loads, log.read_text().splitlines()))


def test_cli_refuses_to_overwrite_evidence(tmp_path, monkeypatch):
    report = tmp_path / 'existing.json'
    report.write_text('SYNTHETIC_EXISTING_EVIDENCE')
    monkeypatch.setattr(sys, 'argv', ['g12-monitor.py', '--summary', str(report)])
    with pytest.raises(SystemExit) as exc: monitor.main()
    assert exc.value.code == 2
    assert report.read_text() == 'SYNTHETIC_EXISTING_EVIDENCE'


def test_loopback_residency_query_never_loads_a_model_or_uses_proxy(monkeypatch):
    from io import BytesIO
    class Opener:
        def open(self, url, timeout):
            assert url == 'http://127.0.0.1:11434/api/ps'
            assert timeout == 1.5
            return BytesIO(b'{"models":[{"name":"fixture-model","size":8,"size_vram":5,"secret":"omit"}]}')
    monkeypatch.setattr(monitor.urllib.request, 'build_opener', lambda handler: Opener())
    result = monitor.ollama_residency()
    assert result['models'][0]['size_vram'] == 5
    assert 'secret' not in result['models'][0]


def test_core_reminder_natural_time_contract_and_denial_use_fixture_only(tmp_path):
    # Fixture local time = 19:00 in Asia/Shanghai; requested 20:00 is unambiguous.
    at = datetime.fromisoformat('2026-11-01T11:00:00+00:00').timestamp()
    core = Core(tmp_path / 'fixture', clock=lambda: at)
    try:
        core.state()
        request = core.call_tool('reminder_create', {'title': 'SYNTHETIC 活动一下', 'notify_at': '2026-11-01T20:00:00+08:00', 'idempotency_key': 'g12-fixture'})
        assert request['status'] == 'pending'
        assert core.all('reminders') == []
        with pytest.raises(CoreError) as exc:
            core.call_tool('approval.resolve', {'request_id': request['id'], 'approve': True})
        assert exc.value.code == 'FORBIDDEN'
        core.call_ui('approval.resolve', {'request_id': request['id'], 'approve': False})
        assert core.all('reminders') == []
        for malformed in [{'text': '晚上八点叫我起来活动一下'}, {'text': '先别创建提醒，只聊怎么设计'}]:
            with pytest.raises(CoreError) as exc: core.call_tool('reminder_create', malformed)
            assert exc.value.code == 'INVALID_PARAMS'
        assert core.all('reminders') == []
    finally: core.close()


def test_fixture_sqlite_backup_and_restore_preserve_data_and_permissions(tmp_path):
    data = tmp_path / 'source'
    core = Core(data)
    try:
        todo = core.call_ui('todo.create', {'title': 'SYNTHETIC keep across rollback'})
        before = core.state()
        backup = tmp_path / 'backup.sqlite3'
        destination = sqlite3.connect(backup)
        core.db.backup(destination); destination.close()
        restored_dir = tmp_path / 'restored'
        restored_dir.mkdir(mode=0o700)
        source = sqlite3.connect(backup)
        restored_db = sqlite3.connect(restored_dir / 'core.sqlite3')
        source.backup(restored_db); source.close(); restored_db.close()
        restored = Core(restored_dir)
        try:
            after = restored.state()
            assert restored.get('todos', todo['id'])['title'] == 'SYNTHETIC keep across rollback'
            for field in ('projects', 'apps', 'services', 'settings', 'memories', 'memory_proposals', 'todos', 'reminders', 'study_sessions'):
                assert before[field] == after[field]
        finally: restored.close()
    finally: core.close()
