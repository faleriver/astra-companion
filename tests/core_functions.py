from datetime import datetime, timezone

import pytest

from astra_core.core import Core
from astra_core.security import CoreError


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


def test_todo_idempotency_edit_complete_delete_and_restart(tmp_path):
    core = Core(tmp_path / "data")
    params = {"title": "synthetic task", "idempotency_key": "test-1"}
    row = core.call_ui("todo.create", params)
    assert row == core.call_ui("todo.create", params)
    with pytest.raises(CoreError):
        core.call_ui("todo.create", {**params, "title": "conflict"})
    core.call_ui("todo.update", {"todo_id": row["id"], "title": "edited"})
    core.call_ui("todo.complete", {"todo_id": row["id"]})
    core.close()
    core = Core(tmp_path / "data")
    assert core.state()["todos"][0]["status"] == "completed"
    assert core.state()["todos"][0]["title"] == "edited"
    core.call_ui("todo.delete", {"todo_id": row["id"]})
    assert core.state()["todos"] == []
    core.close()


def test_reminder_at_most_once_sleep_restart_and_failed_notification(tmp_path):
    clock = [2000000000.0]
    notified = []
    def notify(title):
        notified.append(title)
        return {"exit_code": 0}
    core = Core(tmp_path / "data", clock=lambda: clock[0], notifier=notify)
    reminder = core.call_ui("reminder.create", {"title": "due", "notify_at": iso(clock[0] + 10), "idempotency_key": "r1"})
    assert reminder == core.call_ui("reminder.create", {"title": "due", "notify_at": iso(clock[0] + 10), "idempotency_key": "r1"})
    clock[0] += 11
    core.tick(); core.tick()
    assert notified == ["due"]
    assert core.get("reminders", reminder["id"])["notification_state"] == "delivered"
    second = core.call_ui("reminder.create", {"title": "sleep", "notify_at": iso(clock[0] + 10)})
    clock[0] += 100
    core.tick()
    assert core.get("reminders", second["id"])["status"] == "missed"
    third = core.call_ui("reminder.create", {"title": "restart", "notify_at": iso(clock[0] + 10)})
    core.close()
    clock[0] += 11
    core = Core(tmp_path / "data", clock=lambda: clock[0], notifier=notify)
    core.tick()
    assert core.get("reminders", third["id"])["status"] == "missed"
    assert notified == ["due"]
    core.close()


def test_cancel_and_focus_off_keep_in_app_reminder_without_desktop(tmp_path):
    clock = [2000000000.0]
    notified = []
    core = Core(tmp_path / "data", clock=lambda: clock[0], notifier=lambda title: notified.append(title))
    first = core.call_ui("reminder.create", {"title": "cancel", "notify_at": iso(clock[0] + 10)})
    core.call_ui("reminder.cancel", {"reminder_id": first["id"]})
    second = core.call_ui("reminder.create", {"title": "off", "notify_at": iso(clock[0] + 10)})
    core.call_ui("focus.set", {"mode": "off"})
    clock[0] += 11
    core.tick()
    assert notified == []
    assert core.get("reminders", first["id"])["status"] == "cancelled"
    assert core.get("reminders", second["id"])["notification_state"] == "in_app_only"
    core.close()


@pytest.mark.parametrize("topic", ["Java", "Go", "408", "C"])
def test_study_five_questions_grading_and_persistence(tmp_path, topic):
    core = Core(tmp_path / "data")
    session = core.call_ui("study.create", {"topic": topic, "count": 5})
    assert session["source"] == "local_reference_bank"
    assert len(session["questions"]) == 5
    answers = [q["reference_answer"] for q in session["questions"]]
    answers[-1] = "wrong"
    result = core.call_ui("study.submit", {"session_id": session["id"], "answers": answers})
    assert result["result"]["score"] == 4
    assert result["result"]["items"][-1]["correct"] is False
    core.close()
    core = Core(tmp_path / "data")
    assert core.state()["study_sessions"][0]["result"]["score"] == 4
    core.close()


def test_accepted_memory_update_delete_export_and_restart(tmp_path):
    core = Core(tmp_path / "data")
    core.call_ui("settings.update", {"enable_memory": True})
    proposal = core.call_ui("memory.propose", {"type": "preference", "content": "prefer Go"})
    row = core.call_ui("memory.accept", {"proposal_id": proposal["id"]})
    core.call_ui("memory.update", {"memory_id": row["id"], "content": "prefer Java"})
    core.close()
    core = Core(tmp_path / "data")
    exported = core.call_ui("memory.export", {})
    assert exported["memories"][0]["content"] == "prefer Java"
    core.call_ui("memory.delete", {"memory_id": row["id"]})
    assert core.call_tool("memory_list", {})["memories"] == []
    core.close()


def test_notification_failure_is_not_retried(tmp_path):
    clock = [2000000000.0]
    attempts = []
    def failed(title):
        attempts.append(title)
        raise OSError("synthetic notification failure")
    core = Core(tmp_path / "data", clock=lambda: clock[0], notifier=failed)
    row = core.call_ui("reminder.create", {"title": "once", "notify_at": iso(clock[0] + 1)})
    clock[0] += 2
    core.tick(); core.tick()
    assert attempts == ["once"]
    assert core.get("reminders", row["id"])["notification_state"] == "failed"
    core.close()


def test_storage_failure_rolls_back_without_claiming_success(tmp_path, monkeypatch):
    import sqlite3
    core = Core(tmp_path / "data")
    original = core.put
    def fail(kind, obj, key=None):
        if kind == "todos":
            raise sqlite3.OperationalError("synthetic disk full")
        return original(kind, obj, key)
    monkeypatch.setattr(core, "put", fail)
    with pytest.raises(sqlite3.OperationalError):
        core.call_ui("todo.create", {"title": "must not claim success"})
    assert not core.db.in_transaction
    assert core.all("todos") == []
    monkeypatch.setattr(core, "put", original)
    assert core.call_ui("todo.create", {"title": "recovered"})["title"] == "recovered"
    core.close()


def test_synthetic_java_fixture_preserves_line_numbers_and_budget(tmp_path):
    from pathlib import Path
    fixture = Path(__file__).parent / "fixtures" / "java"
    core = Core(tmp_path / "data")
    grant = core.call_ui("project.grant", {"path": str(fixture)})
    result = core.call_tool("project_search", {"root_id": grant["id"], "pattern": "count++", "glob": "*.java"})
    assert result["matches"][0]["path"] == "src/Counter.java"
    assert result["matches"][0]["line"] == 4
    read = core.call_tool("project_read", {"root_id": grant["id"], "rel_path": "src/Counter.java", "line_start": 4, "line_count": 1})
    assert read["lines"][0]["line"] == 4
    assert "count++" in read["lines"][0]["text"]
    assert read["cloud_allowed"] is False
    core.call_ui("project.revoke", {"root_id": grant["id"]})
    core.close()


def test_system_snapshot_samples_real_cpu_window_instead_of_first_zero(tmp_path, monkeypatch):
    from types import SimpleNamespace
    import astra_core.core as module
    events = []
    class Process:
        info = {'pid': 123, 'name': 'SYNTHETIC process', 'memory_info': SimpleNamespace(rss=4096)}
        calls = 0
        def cpu_percent(self, interval=None):
            assert interval is None  # Shared system interval avoids N blocking intervals.
            self.calls += 1
            events.append('process_baseline' if self.calls == 1 else 'process_measured')
            return 0.0 if self.calls == 1 else 62.5
    process = Process()
    def measured_cpu(*, interval):
        assert interval > 0 and interval <= .2
        assert process.calls == 1
        events.append('system_measured')
        return 37.5
    monkeypatch.setattr(module.psutil, 'process_iter', lambda attrs: iter([process]))
    monkeypatch.setattr(module.psutil, 'cpu_percent', measured_cpu)
    monkeypatch.setattr(module, 'run_fixed', lambda *a: {'exit_code': 0, 'output': 'SYNTHETIC GPU'})
    core = Core(tmp_path / 'data')
    try:
        snapshot = core.call_tool('system_snapshot', {})
        assert snapshot['cpu']['percent'] == 37.5
        assert snapshot['cpu']['sample_interval_seconds'] == .1
        assert snapshot['cpu']['sample_duration_seconds'] >= 0
        assert snapshot['processes'][0]['cpu_percent'] == 62.5
        assert events == ['process_baseline', 'system_measured', 'process_measured']
        assert core.call_tool('system_snapshot', {}) == snapshot  # Existing 3s cache remains bounded.
        assert len(events) == 3
    finally: core.close()


def test_system_snapshot_process_exiting_during_sample_is_not_reported_as_idle(tmp_path, monkeypatch):
    from types import SimpleNamespace
    import astra_core.core as module
    class Process:
        info = {'pid': 123, 'name': 'SYNTHETIC short process', 'memory_info': SimpleNamespace(rss=4096)}
        calls = 0
        def cpu_percent(self, interval=None):
            self.calls += 1
            if self.calls > 1: raise module.psutil.NoSuchProcess(123)
            return 0.0
    monkeypatch.setattr(module.psutil, 'process_iter', lambda attrs: iter([Process()]))
    monkeypatch.setattr(module.psutil, 'cpu_percent', lambda *, interval: 12.5 if interval > 0 else 0.0)
    monkeypatch.setattr(module, 'run_fixed', lambda *a: {'exit_code': 0, 'output': 'SYNTHETIC GPU'})
    core = Core(tmp_path / 'data')
    try:
        snapshot = core.call_tool('system_snapshot', {})
        assert snapshot['cpu']['percent'] == 12.5
        assert snapshot['processes'][0]['cpu_percent'] is None
    finally: core.close()
