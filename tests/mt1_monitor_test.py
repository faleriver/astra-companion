"""Resource guard thresholds and process ownership, without inference."""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location('mt1_observer_fixture', Path(__file__).resolve().parents[1] / 'scripts/mt1-monitor.py')
observer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(observer)


def sample(at, available):
    return {'monotonic': at, 'mem_available_bytes': available, 'ollama': {'models': []}}


def test_8k_guard_stops_at_one_gib_for_ten_seconds():
    qualified, normal = observer.Guard(True), observer.Guard(False)
    for at in (0, 5):
        assert not qualified.update(sample(at, 800 * observer.base.MIB))
    assert qualified.update(sample(10, 800 * observer.base.MIB))[0]['code'] == 'LOW_MEMORY_SUSTAINED'
    for at in (0, 10, 20):
        assert not normal.update(sample(at, 800 * observer.base.MIB))


def test_unowned_process_group_is_never_inspected(monkeypatch):
    monkeypatch.setattr(observer.base.Collector, 'sample', lambda self: {'monotonic': 1})
    monkeypatch.setattr(observer.ac1, 'read_pids', lambda: {'ollama': {'pid': 42}})
    monkeypatch.setattr(observer.ac1, 'owns_group', lambda name, entry: False)
    def forbidden(*args): raise AssertionError('foreign process group inspected')
    monkeypatch.setattr(observer.ac1, 'group_members', forbidden)
    assert observer.Collector().sample()['owned_inference_processes'] == []


def test_actual_worker_uses_launcher_member_identity_and_start_time(monkeypatch):
    clock = iter((1, 2, 3))
    monkeypatch.setattr(observer.base.Collector, 'sample', lambda self: {'monotonic': next(clock)})
    monkeypatch.setattr(observer.ac1, 'read_pids', lambda: {'ollama': {'pid': 42}})
    monkeypatch.setattr(observer.ac1, 'owns_group', lambda name, entry: name == 'ollama')
    monkeypatch.setattr(observer.ac1, 'group_members', lambda pgid: [{'pid': 44, 'start_ticks': '1'}])
    rows = iter((('1', 2), ('1', 4), ('2', .1)))
    def process(pid):
        assert pid == 44
        start, seconds = next(rows)
        return {'pid': pid, 'name': 'llama-server', 'start_ticks': start, 'cpu_seconds': seconds, 'rss_bytes': 100}
    monkeypatch.setattr(observer.base, 'process_info', process)
    collector = observer.Collector()
    assert 'cpu_percent_one_core_100' not in collector.sample()['owned_inference_processes'][0]
    assert collector.sample()['owned_inference_processes'][0]['cpu_percent_one_core_100'] == 200
    assert 'cpu_percent_one_core_100' not in collector.sample()['owned_inference_processes'][0]
