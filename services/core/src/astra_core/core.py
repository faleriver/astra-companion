from __future__ import annotations

import configparser
import fnmatch
import json
import os
import secrets
import shlex
import shutil
import sqlite3
import stat
import subprocess
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

import psutil
from pydantic import ValidationError

from . import schemas, study, web_search
from .memory import MemoryStore
from .host_access import HostAccess
from .security import CoreError, MAX_FILE, canonical_hash, clean, components, open_absolute_dir, private_dir, read_text, run_fixed, safe_fd


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def uid() -> str:
    return uuid.uuid4().hex


def timestamp(value: str | None) -> str | None:
    if value is None:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None or dt.utcoffset() is None:
            raise ValueError
        return dt.astimezone(timezone.utc).isoformat()
    except (ValueError, TypeError):
        raise CoreError("INVALID_PARAMS") from None


DEFAULTS = {"enable_memory": True, "auto_memory_enabled": True, "companion_style": "warm", "auto_web_search": True,
            "voice_enabled": False, "cloud_enabled": False, "allow_project_content_to_cloud": False}


class Core:
    def __init__(self, data_dir: Path, *, notifier=None, clock=time.time, mt1_flags=None, host_config=None, host_admin=None):
        self.data_dir = private_dir(data_dir)
        self.clock = clock
        self.notifier = notifier or self._notify
        self.lock = threading.RLock()
        self._mt1_flags = mt1_flags
        self.memory = None
        self.host_access = HostAccess(config_loader=host_config, admin=host_admin)
        self._host_pending = {}
        self._host_results = {}
        self.ui_seen = 0.0
        self.ui_seen_mono = 0.0
        self._snapshot_cache = None
        self._snapshot_time = 0.0
        self.db_path = self.data_dir / "core.sqlite3"
        if self.db_path.is_symlink():
            raise CoreError("UNSAFE_STORAGE")
        self.db = sqlite3.connect(self.db_path, check_same_thread=False, isolation_level=None)
        os.chmod(self.db_path, 0o600)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
        PRAGMA journal_mode=WAL;
        PRAGMA foreign_keys=ON;
        PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS entities(kind TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,
          idempotency_key TEXT, PRIMARY KEY(kind,id), UNIQUE(kind,idempotency_key));
        CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY,action TEXT NOT NULL,params TEXT NOT NULL,
          params_hash TEXT NOT NULL,nonce TEXT NOT NULL UNIQUE,status TEXT NOT NULL,
          created_at TEXT NOT NULL,expires_at REAL NOT NULL,result TEXT);
        CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,created_at TEXT NOT NULL,
          action TEXT NOT NULL,resource_id TEXT,decision TEXT NOT NULL,error_code TEXT);
        CREATE INDEX IF NOT EXISTS entity_kind ON entities(kind);
        CREATE INDEX IF NOT EXISTS approval_status ON approvals(status);
        """)
        self.db.execute("INSERT OR IGNORE INTO schema_migrations VALUES(1,?)", (now(),))
        for key, value in DEFAULTS.items():
            self.db.execute("INSERT OR IGNORE INTO kv VALUES(?,?)", (key, json.dumps(value)))
        self.db.execute("INSERT OR IGNORE INTO kv VALUES('focus','\"rest\"')")
        self.db.execute("INSERT OR IGNORE INTO kv VALUES('learned_dialogue_style','{}')")
        self.db.execute("UPDATE approvals SET status='expired' WHERE status IN ('pending','approved')")
        self.db.execute("UPDATE approvals SET status='unknown' WHERE status='executing'")
        # Restart must never replay overdue external notifications.
        for row in self.all("reminders"):
            if row["status"] == "pending" and datetime.fromisoformat(row["notify_at"]).timestamp() <= self.clock():
                row.update(status="missed", notification_state="missed_during_shutdown")
                self.put("reminders", row)
        migrated = bool(self.db.execute('SELECT 1 FROM schema_migrations WHERE version=2').fetchone())
        if migrated or self.mt1_memory_feature():
            try: self.memory = MemoryStore(self, migrate=not migrated)
            except Exception:
                self.db.close(); raise

    def mt1_flags(self):
        try:
            value = self._mt1_flags() if callable(self._mt1_flags) else self._mt1_flags
            return value if isinstance(value, dict) else {}
        except Exception: return {}

    def mt1_memory_feature(self):
        value = self.mt1_flags()
        return value.get('enabled') is True and value.get('memory_enabled') is True

    def memory_status(self):
        if self.memory: return self.memory.status()
        return {'memory_revision': 0, 'enabled': False, 'feature_enabled': False, 'auto_memory_enabled': False}

    def learned_dialogue_style(self) -> dict:
        row = self.db.execute("SELECT value FROM kv WHERE key='learned_dialogue_style'").fetchone()
        if row is None:
            return {}
        try:
            value = json.loads(row[0])
            return value if isinstance(value, dict) else {}
        except Exception:
            return {}

    def companion_profile(self):
        with self.lock:
            learned = self.learned_dialogue_style() if self.setting('enable_memory') is True else {}
            summary = learned.get('summary') if isinstance(learned.get('summary'), str) else ''
            traits = [t for t in learned.get('traits', []) if isinstance(t, str)] if isinstance(learned.get('traits'), list) else []
            return {'style': self.setting('companion_style'), 'focus': self.setting('focus'),
                    'auto_web_search': self.setting('auto_web_search') is True,
                    'dialogue_style': summary, 'dialogue_style_traits': traits}

    def memory_api(self, action, params):
        with self.lock:
            if not self.memory:
                if action == 'revision': return self.memory_status()
                if action == 'auto.context': return {**self.memory_status(), 'dialogue_style': {}, 'memories': []}
                if action == 'bundle': return {**self.memory_status(), 'items': [], 'budget': {'limit': params['budget_tokens'], 'estimated_tokens': 0, 'estimated': True}}
                raise CoreError('MEMORY_FEATURE_DISABLED')
            self.memory.maintenance()
            if action == 'revision': return self.memory.status()
            if action == 'auto.context': return self.memory.auto_context()
            if action == 'bundle': return self.memory.bundle(params)
            with self.memory.transaction():
                operations = {'source': self.memory.source, 'draft': self.memory.draft,
                              'cancel': self.memory.cancel_source, 'auto.source': self.memory.auto_source,
                              'auto.save': self.memory.auto_save, 'auto.reflect': self.memory.auto_reflect}
                result = operations[action](params)
                # Tickets are backend-only capabilities, not UI audit resources.
                self.audit('memory.' + action, result.get('id'), 'executed')
            if action == 'auto.save':
                self.memory.commit_auto_source(params['ticket_id'])
            return result

    def close(self):
        self.host_access.close()
        with self.lock:
            self.db.execute("UPDATE approvals SET status='expired' WHERE status='pending'")
            self.db.close()

    def all(self, kind: str, limit: int = 200) -> list[dict]:
        return [json.loads(row[0]) for row in self.db.execute("SELECT payload FROM entities WHERE kind=? ORDER BY rowid DESC LIMIT ?", (kind, limit))]

    def get(self, kind: str, entity_id: str) -> dict:
        row = self.db.execute("SELECT payload FROM entities WHERE kind=? AND id=?", (kind, entity_id)).fetchone()
        if row is None:
            raise CoreError("NOT_FOUND")
        return json.loads(row[0])

    def put(self, kind: str, obj: dict, key: str | None = None):
        exists = self.db.execute("SELECT 1 FROM entities WHERE kind=? AND id=?", (kind, obj["id"])).fetchone()
        if not exists and self.db.execute("SELECT COUNT(*) FROM entities WHERE kind=?", (kind,)).fetchone()[0] >= 200:
            raise CoreError("LIMIT_EXCEEDED")
        self.db.execute("INSERT INTO entities(kind,id,payload,idempotency_key) VALUES(?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET payload=excluded.payload", (kind, obj["id"], json.dumps(obj, ensure_ascii=False), key))

    def delete(self, kind: str, entity_id: str):
        self.get(kind, entity_id)
        self.db.execute("DELETE FROM entities WHERE kind=? AND id=?", (kind, entity_id))

    def setting(self, key: str):
        return json.loads(self.db.execute("SELECT value FROM kv WHERE key=?", (key,)).fetchone()[0])

    def audit(self, action: str, resource: str | None, decision: str, error: str | None = None):
        # Only registered action names and opaque IDs, never arguments or exceptions.
        self.db.execute("INSERT INTO audit(created_at,action,resource_id,decision,error_code) VALUES(?,?,?,?,?)", (now(), action[:80], resource if resource and len(resource) <= 100 else None, decision, error))
        self.db.execute("DELETE FROM audit WHERE id NOT IN (SELECT id FROM audit ORDER BY id DESC LIMIT 1000)")

    def _validate(self, action: str, params: dict, table: dict) -> dict:
        schema = table.get(action)
        if schema is None:
            raise CoreError("FORBIDDEN")
        try:
            validated = schema.model_validate(params).model_dump(exclude_none=True)
        except ValidationError:
            raise CoreError("INVALID_PARAMS") from None
        if action in ("reminder.create", "reminder_create"):
            # Reject ambiguous/expired times before creating an approval proposal.
            # perform() repeats this check because approval may arrive later.
            normalized = timestamp(validated["notify_at"])
            if datetime.fromisoformat(normalized).timestamp() <= self.clock():
                raise CoreError("INVALID_PARAMS")
            validated["notify_at"] = normalized
        return validated

    def heartbeat(self):
        self.ui_seen = self.clock()
        self.ui_seen_mono = time.monotonic()

    def ui_online(self) -> bool:
        return self.ui_seen_mono > 0 and time.monotonic() - self.ui_seen_mono < 15

    def expire(self):
        self.db.execute("UPDATE approvals SET status='expired' WHERE status='pending' AND expires_at<=?", (self.clock(),))
        if not self.ui_online():
            self.db.execute("UPDATE approvals SET status='expired' WHERE status='pending'")
        for request_id in list(self._host_pending):
            row = self.db.execute('SELECT status FROM approvals WHERE id=?', (request_id,)).fetchone()
            if row is None or row['status'] != 'pending': self._host_pending.pop(request_id, None)

    def state(self) -> dict:
        with self.lock:
            if self.memory: self.memory.maintenance()
            self.expire()  # A disconnected UI cannot resurrect approvals by polling.
            self.heartbeat()
            result = {kind: self.all(kind) for kind in ("projects", "todos", "reminders", "memories", "memory_proposals", "study_sessions", "services", "apps")}
            result["projects"] = [{k: v for k, v in row.items() if k not in ("device", "inode")} for row in result["projects"]]
            result["approvals"] = [self.public_approval(dict(row)) for row in self.db.execute("SELECT * FROM approvals ORDER BY created_at DESC LIMIT 100")]
            result["settings"] = {k: self.setting(k) for k in DEFAULTS}
            result["focus"] = self.setting("focus")
            result["audit"] = [dict(row) for row in self.db.execute("SELECT * FROM audit ORDER BY id DESC LIMIT 100")]
            result['memory_revision'] = self.memory_status()['memory_revision']
            result['mt1_memory_enabled'] = self.memory_status()['feature_enabled']
            result['dialogue_style'] = self.learned_dialogue_style()
            result['host_access'] = self.host_access.status()
            if self.memory:
                result['memories'] = [self.memory.public(row) for row in result['memories']]
                result['memory_proposals'] = [self.memory.public(row, proposal=True) for row in result['memory_proposals']]
            return result

    def public_approval(self, row: dict) -> dict:
        row.pop("nonce", None)
        row["params"] = json.loads(row["params"]) if isinstance(row["params"], str) else row["params"]
        if row.get("result"):
            row["result"] = json.loads(row["result"])
        if row.get('action') in ('host.write', 'host.edit', 'host.exec'):
            if row['status'] == 'pending' and row['id'] in self._host_pending:
                row['params'] = dict(self._host_pending[row['id']])
            if row['id'] in self._host_results:
                row['result'] = self._host_results[row['id']]
        return row

    def call_ui(self, action: str, params: dict) -> dict:
        if action == 'web.search':
            return web_search.search(**self._validate(action, params, schemas.UI_SCHEMAS))
        if action.startswith('host.'):
            return self._call_host(action, params, ui=True)
        if action == 'approval.resolve':
            validated = self._validate(action, params, schemas.UI_SCHEMAS)
            with self.lock:
                row = self.db.execute('SELECT action FROM approvals WHERE id=?', (validated['request_id'],)).fetchone()
            if row and row['action'] in ('host.write', 'host.edit', 'host.exec'):
                return self._resolve_host(**validated)
        with self.lock:
            if self.memory: self.memory.maintenance()
            self.expire()
            validated = self._validate(action, params, schemas.UI_SCHEMAS)
            # An action is not a heartbeat; only regular state polling proves the UI remains connected.
            try:
                if action == "approval.resolve":
                    result = self.resolve(**validated)
                elif action == "app.launch":
                    result = self.request_approval(action, validated)
                else:
                    self.db.execute("BEGIN IMMEDIATE")
                    try:
                        result = self.perform(action, validated)
                        self.audit(action, result.get("id") if isinstance(result, dict) else None, "executed")
                        self.db.execute("COMMIT")
                    except Exception:
                        self.db.execute("ROLLBACK")
                        raise
                return result
            except CoreError as exc:
                self.audit(action, None, "denied", exc.code)
                raise

    def call_tool(self, name: str, arguments: dict) -> dict:
        if name == 'web_search':
            return web_search.search(**self._validate(name, arguments, schemas.TOOL_SCHEMAS))
        if name == 'web_fetch':
            return web_search.fetch_page(**self._validate(name, arguments, schemas.TOOL_SCHEMAS))
        if name.startswith('host_'):
            return self._call_host(name, arguments, ui=False)
        with self.lock:
            if self.memory: self.memory.maintenance()
            self.expire()
            params = self._validate(name, arguments, schemas.TOOL_SCHEMAS)
            try:
                if name in schemas.TOOL_R2:
                    if name == 'memory_delete' and self.memory:
                        self.memory.require_enabled()
                        params['expected_version'] = self.memory.current(params['memory_id'])['version']
                    return self.request_approval(schemas.TOOL_R2[name], params)
                if name == "system_snapshot":
                    return self.snapshot()
                if name.startswith("project_"):
                    return self.project(name, params)
                if name == "service_status":
                    return self.service(params["service_id"], False)
                if name == "service_logs":
                    return self.service(params["service_id"], True, params["lines"])
                if name == "todo_list":
                    rows = self.all("todos")
                    return {"todos": [row for row in rows if params["status"] == "all" or row["status"] == params["status"]]}
                if name == "memory_list":
                    if self.memory or self._mt1_flags is not None:
                        return {'memories': [], **self.memory_status(), 'note': 'Use trusted bounded memory bundle; full records belong to UI management only.'}
                    return {"memories": self.all("memories") if self.setting("enable_memory") else []}
                mapped = {"memory_propose": "memory.propose", "study_quiz": "study.create", "study_submit": "study.submit"}
                if name in mapped:
                    self.db.execute("BEGIN IMMEDIATE")
                    try:
                        result = self.memory.propose(params, actor='tool') if name == 'memory_propose' and self.memory else self.perform(mapped[name], params)
                        self.audit(name, result.get("id"), "executed")
                        self.db.execute("COMMIT")
                        return result
                    except Exception:
                        self.db.execute("ROLLBACK")
                        raise
                raise CoreError("FORBIDDEN")
            except CoreError as exc:
                self.audit(name, None, "denied", exc.code)
                raise

    def _call_host(self, name, arguments, *, ui):
        """Keep process and broker I/O outside the database/approval lock."""
        table = schemas.UI_SCHEMAS if ui else schemas.TOOL_SCHEMAS
        with self.lock:
            params = self._validate(name, arguments, table)
            self.expire()
            if name == 'host_access_status': return self.host_access.status()
            operation = name[5:] if not ui else name[5:]
            if operation in ('admin.stop', 'cancel'):
                pass  # Stop remains available even if the feature was disabled.
            else:
                status = self.host_access.require(params)
            if operation == 'last_result':
                row = self.db.execute("SELECT * FROM approvals WHERE action IN ('host.write','host.edit','host.exec') ORDER BY rowid DESC LIMIT 1").fetchone()
                if row is None: raise CoreError('NO_RESULT')
                stored = json.loads(row['result']) if row['result'] else {}
                complete = row['status'] == 'executed'
                cached = self._host_results.get(row['id']) if complete else None
                result = {'request_id': row['id'], 'action': row['action'], 'status': row['status'],
                    'params_hash': row['params_hash'],
                    'success': complete and (cached if cached is not None else stored).get('success') is True,
                    'output_unavailable': complete and cached is None}
                if complete or stored: result['result'] = dict(cached if cached is not None else stored)
                self.audit(name, row['id'], 'read')
                return result
            if operation in ('write', 'edit', 'exec'):
                action = 'host.' + operation
                if operation == 'write':
                    if len(params['content'].encode('utf-8')) > 131072: raise CoreError('LIMIT_EXCEEDED')
                    if not params.get('overwrite'):
                        if params['create'] and params.get('expected_sha256') or not params['create'] and not params.get('expected_sha256'):
                            raise CoreError('EXPECTED_HASH_REQUIRED')
                automatic = status['approval_mode'] in ('session_auto', 'auto')
                require_admin = status['approval_mode'] == 'session_auto' or bool(params.get('as_root'))
                prepared = self._host_prepare(action, params, automatic=automatic)
                if not automatic: return prepared
                request_id = prepared['request_id']
                lease = self.host_access.lease()
        if operation == 'admin.start':
            result = self.host_access.start()
        elif operation == 'admin.stop':
            result = self.host_access.stop()
        elif operation == 'cancel':
            result = self.host_access.cancel()
        elif operation in ('write', 'edit', 'exec'):
            return self._execute_host(request_id, 'host.' + operation, params, lease=lease, require_admin=require_admin)
        else:
            result = self.host_access.call(operation, params)
        with self.lock: self.audit(name, None, 'executed')
        return result

    def _host_prepare(self, action, params, *, automatic=False):
        if not automatic and not self.ui_online(): raise CoreError('NO_UI')
        if self.db.execute("SELECT COUNT(*) FROM approvals WHERE status='pending'").fetchone()[0] >= 20:
            raise CoreError('LIMIT_EXCEEDED')
        if not automatic and sum(len(json.dumps(value, ensure_ascii=False).encode()) for value in self._host_pending.values()) + len(json.dumps(params, ensure_ascii=False).encode()) > 131072:
            raise CoreError('LIMIT_EXCEEDED')
        request_id = uid(); digest = canonical_hash({'action': action, 'params': params})
        # The literal command/content is a volatile preview, never a persistent
        # approval or audit body. A restart expires pending host capabilities.
        metadata = {'private_parameters_in_memory': True, 'as_root': params.get('as_root', False),
                    'parameters_sha256': digest}
        state = 'executing' if automatic else 'pending'
        self.db.execute('INSERT INTO approvals(id,action,params,params_hash,nonce,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)',
            (request_id, action, json.dumps(metadata), digest, secrets.token_hex(24), state, now(), self.clock() + 90))
        self.db.execute("DELETE FROM approvals WHERE status!='pending' AND id NOT IN (SELECT id FROM approvals ORDER BY created_at DESC LIMIT 200)")
        if not automatic: self._host_pending[request_id] = dict(params)
        self.audit(action, request_id, 'session_auto' if automatic else 'pending')
        return {'id': request_id, 'request_id': request_id, 'status': state, 'params_hash': digest,
            'message': '管理员会话授权执行；以实际回执为准。' if automatic else '需要用户单次确认；尚未执行。'}

    def _resolve_host(self, request_id, approve, params_hash=None):
        with self.lock:
            self.expire()
            if not self.ui_online(): raise CoreError('NO_UI')
            row = self.db.execute('SELECT * FROM approvals WHERE id=?', (request_id,)).fetchone()
            if row is None: raise CoreError('NOT_FOUND')
            if row['status'] != 'pending': raise CoreError('EXPIRED' if row['status'] == 'expired' else 'ALREADY_RESOLVED')
            params = self._host_pending.get(request_id)
            if params is None: raise CoreError('HOST_PREVIEW_EXPIRED')
            digest = canonical_hash({'action': row['action'], 'params': params})
            if digest != row['params_hash'] or params_hash != digest: raise CoreError('PARAMS_CHANGED')
            if not approve:
                self.db.execute("UPDATE approvals SET status='denied' WHERE id=? AND status='pending'", (request_id,))
                self._host_pending.pop(request_id, None); self.audit(row['action'], request_id, 'denied')
                return {'id': request_id, 'status': 'denied'}
            self.host_access.require(params)
            changed = self.db.execute("UPDATE approvals SET status='executing' WHERE id=? AND status='pending' AND expires_at>?", (request_id, self.clock())).rowcount
            if changed != 1: raise CoreError('EXPIRED')
            self._host_pending.pop(request_id, None)
            # Bind this approved operation to the generation before releasing
            # the approval lock. A stop between approval and I/O must revoke it.
            lease = self.host_access.lease()
        return self._execute_host(request_id, row['action'], params, lease=lease)

    def _execute_host(self, request_id, action, params, *, lease=None, require_admin=False):
        try:
            result = self.host_access.call(action[5:], params, expected_epoch=lease, require_admin=require_admin)
        except CoreError as error:
            with self.lock:
                self.db.execute("UPDATE approvals SET status='failed',result=? WHERE id=?", (json.dumps({'error_code': error.code}), request_id))
                self.audit(action, request_id, 'failed', error.code)
            raise
        with self.lock:
            # Only receipts, counts and outcome metadata survive restart.
            stored = {key: value for key, value in result.items() if key in (
                'operation','as_root','authority','success','exit_code','timed_out','truncated','cancelled',
                'duration_seconds','bytes_written','sha256','previous_sha256','created','replacements','output_bytes')}
            self.db.execute("UPDATE approvals SET status='executed',result=? WHERE id=?", (json.dumps(stored), request_id))
            self._host_results[request_id] = result
            while len(self._host_results) > 20: self._host_results.pop(next(iter(self._host_results)))
            self.audit(action, request_id, 'executed')
        return {'id': request_id, 'request_id': request_id, 'status': 'executed',
                'success': result.get('success') is True, 'result': result}

    def request_approval(self, action: str, params: dict) -> dict:
        if not self.ui_online():
            raise CoreError("NO_UI")
        if self.db.execute("SELECT COUNT(*) FROM approvals WHERE status='pending'").fetchone()[0] >= 20:
            raise CoreError("LIMIT_EXCEEDED")
        if action == "app.launch":
            app = self.get("apps", params["app_id"])
            self.verify_app(app)
            params = dict(params, desktop_hash=app["hash"], executable=app["executable"], argv=app["argv"])
        request_id = uid()
        digest = canonical_hash({"action": action, "params": params})
        self.db.execute("INSERT INTO approvals(id,action,params,params_hash,nonce,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)", (request_id, action, json.dumps(params, ensure_ascii=False), digest, secrets.token_hex(24), "pending", now(), self.clock() + 90))
        self.db.execute("DELETE FROM approvals WHERE status!='pending' AND id NOT IN (SELECT id FROM approvals ORDER BY created_at DESC LIMIT 200)")
        self.audit(action, request_id, "pending")
        return {"id": request_id, "request_id": request_id, "status": "pending", "params_hash": digest, "message": "需要用户在权限中心单次确认；尚未执行。"}

    def resolve(self, request_id: str, approve: bool, params_hash: str | None = None) -> dict:
        if not self.ui_online():
            raise CoreError("NO_UI")
        row = self.db.execute("SELECT * FROM approvals WHERE id=?", (request_id,)).fetchone()
        if row is None:
            raise CoreError("NOT_FOUND")
        if row['action'] in ('host.write', 'host.edit', 'host.exec'):
            return self._resolve_host(request_id, approve, params_hash)
        if row["status"] != "pending":
            raise CoreError("EXPIRED" if row["status"] == "expired" else "ALREADY_RESOLVED")
        params = json.loads(row["params"])
        digest = canonical_hash({"action": row["action"], "params": params})
        if digest != row["params_hash"] or params_hash is not None and params_hash != digest:
            raise CoreError("PARAMS_CHANGED")
        if not approve:
            self.db.execute("UPDATE approvals SET status='denied' WHERE id=? AND status='pending'", (request_id,))
            self.audit(row["action"], request_id, "denied")
            return {"id": request_id, "status": "denied"}
        # Durable consuming precedes external effects; never replay an uncertain effect.
        self.db.execute("BEGIN IMMEDIATE")
        try:
            changed = self.db.execute("UPDATE approvals SET status='executing' WHERE id=? AND status='pending' AND expires_at>?", (request_id, self.clock())).rowcount
            if changed != 1:
                raise CoreError("EXPIRED")
            if row["action"] == "app.launch":
                self.db.execute("COMMIT")
                try:
                    result = self.launch_app(params)
                    self.db.execute("UPDATE approvals SET status='executed',result=? WHERE id=?", (json.dumps(result), request_id))
                except CoreError:
                    self.db.execute("UPDATE approvals SET status='failed' WHERE id=?", (request_id,))
                    raise
            else:
                result = self.perform(row["action"], params)
                self.db.execute("UPDATE approvals SET status='executed',result=? WHERE id=?", (json.dumps(result), request_id))
                self.db.execute("COMMIT")
        except Exception:
            if self.db.in_transaction:
                self.db.execute("ROLLBACK")
                self.db.execute("UPDATE approvals SET status='failed' WHERE id=? AND status='pending'", (request_id,))
            raise
        self.audit(row["action"], request_id, "executed")
        return {"id": request_id, "status": "executed", "result": result}

    def perform(self, action: str, p: dict) -> dict:
        if (self._mt1_flags is not None and not self.memory
                and action in ('memory.propose', 'memory.accept', 'memory.proposal.update')):
            raise CoreError('MEMORY_FEATURE_DISABLED')
        if action == "settings.update":
            previous_memory = self.setting('enable_memory')
            previous_auto = self.setting('auto_memory_enabled')
            for key, value in p.items():
                self.db.execute("UPDATE kv SET value=? WHERE key=?", (json.dumps(value), key))
            if p.get("enable_memory") is False:
                self.db.execute("DELETE FROM entities WHERE kind='memory_proposals'")
            memory_changed = 'enable_memory' in p and p['enable_memory'] != previous_memory
            auto_revoked = p.get('auto_memory_enabled') is False and previous_auto is True
            if self.memory and (memory_changed or auto_revoked):
                self.memory.bump()
            return {k: self.setting(k) for k in DEFAULTS}
        if action == "project.grant":
            raw = Path(p["path"]).expanduser()
            if not raw.is_absolute():
                raise CoreError("PATH_DENIED")
            try:
                path = raw.resolve(strict=True)
            except (OSError, RuntimeError):
                raise CoreError("PATH_DENIED") from None
            for part in path.parts[1:]:
                components(part)
            forbidden = [Path("/"), Path.home(), Path("/home"), Path("/etc"), Path("/proc"), Path("/sys"), Path("/dev"), Path("/root"), Path("/run"), Path("/var"), Path("/usr"), Path("/boot")]
            if any(path == item or (item != Path("/") and item != Path.home() and item != Path("/home") and item in path.parents) for item in forbidden):
                raise CoreError("PATH_DENIED")
            fd = open_absolute_dir(str(path))
            try:
                info = os.fstat(fd)
            finally:
                os.close(fd)
            for existing in self.all("projects"):
                if existing["device"] == info.st_dev and existing["inode"] == info.st_ino:
                    return {k: v for k, v in existing.items() if k not in ("device", "inode")}
            obj = {"id": uid(), "path": str(path), "label": p["label"], "device": info.st_dev, "inode": info.st_ino, "created_at": now()}
            self.put("projects", obj)
            return {k: v for k, v in obj.items() if k not in ("device", "inode")}
        if action == "project.revoke":
            self.delete("projects", p["root_id"])
            if self.memory: self.memory.bump()
            return {"revoked": p["root_id"]}
        if action in ("todo.create", "reminder.create"):
            kind = "todos" if action.startswith("todo") else "reminders"
            date_key = "due_at" if kind == "todos" else "notify_at"
            date = timestamp(p.get(date_key))
            key = p.get("idempotency_key")
            if key:
                found = self.db.execute("SELECT payload FROM entities WHERE kind=? AND idempotency_key=?", (kind, key)).fetchone()
                if found:
                    existing = json.loads(found[0])
                    if existing["title"] != p["title"] or existing.get(date_key) != date:
                        raise CoreError("IDEMPOTENCY_CONFLICT")
                    return existing
            if kind == "reminders" and datetime.fromisoformat(date).timestamp() <= self.clock():
                raise CoreError("INVALID_PARAMS")
            obj = {"id": uid(), "title": p["title"], date_key: date, "status": "pending", "created_at": now()}
            if kind == "reminders":
                obj.update(notified_at=None, notification_state="pending")
            self.put(kind, obj, key)
            return obj
        if action.startswith("todo."):
            row = self.get("todos", p["todo_id"])
            if action == "todo.delete":
                self.delete("todos", row["id"])
                return {"id": row["id"], "deleted": True}
            if action == "todo.complete":
                row["status"] = "completed"
            elif action == "todo.update":
                if "title" in p:
                    row["title"] = p["title"]
                if "due_at" in p:
                    row["due_at"] = timestamp(p["due_at"])
            row["updated_at"] = now()
            self.put("todos", row)
            return row
        if action == "reminder.cancel":
            row = self.get("reminders", p["reminder_id"])
            if row["status"] == "pending":
                row["status"] = "cancelled"
                self.put("reminders", row)
            return row
        if action == "focus.set":
            self.db.execute("UPDATE kv SET value=? WHERE key='focus'", (json.dumps(p["mode"]),))
            return {"focus": p["mode"]}
        if action.startswith('memory.') and self.memory:
            if action == 'memory.propose': return self.memory.propose(p)
            if action == 'memory.proposal.update': return self.memory.proposal_update(p)
            if action == 'memory.accept': return self.memory.accept(p)
            if action == 'memory.reject': return self.memory.reject(p)
            if action == 'memory.update': return self.memory.update(p)
            if action == 'memory.delete': return self.memory.delete(p)
            if action == 'memory.reset_auto': return self.memory.reset_auto()
            if action == 'memory.export':
                return {'format': 'astra-memory-v2', 'memory_revision': self.memory.revision(), 'exported_at': now(),
                        'memories': [self.memory.public(row) for row in self.all('memories')],
                        'warning': '未加密JSON；删除记忆不擦除可见历史、WAL、外部导出或备份。'}
        if action == "memory.propose":
            if not self.setting("enable_memory"):
                raise CoreError("MEMORY_DISABLED")
            if len(self.all("memory_proposals", 201)) >= 200:
                raise CoreError("LIMIT_EXCEEDED")
            obj = {"id": uid(), **p, "status": "pending", "created_at": now(), "allow_cloud": False}
            self.put("memory_proposals", obj)
            return obj
        if action == "memory.accept":
            if not self.setting("enable_memory"):
                raise CoreError("MEMORY_DISABLED")
            proposal = self.get("memory_proposals", p["proposal_id"])
            if proposal["status"] != "pending":
                raise CoreError("ALREADY_RESOLVED")
            obj = {k: v for k, v in proposal.items() if k != "status"}
            obj.update(id=uid(), updated_at=now(), consent_at=now())
            self.put("memories", obj)
            # A candidate is not a second hidden copy of accepted/deleted memory.
            self.delete("memory_proposals", proposal["id"])
            return obj
        if action == "memory.reject":
            self.delete("memory_proposals", p["proposal_id"])
            return {"id": p["proposal_id"], "status": "rejected"}
        if action == "memory.update":
            row = self.get("memories", p["memory_id"])
            row.update(content=p["content"], updated_at=now(), consent_at=now())
            self.put("memories", row)
            return row
        if action == "memory.delete":
            self.delete("memories", p["memory_id"])
            return {"id": p["memory_id"], "deleted": True}
        if action == "memory.reset_auto":
            self.db.execute("INSERT INTO kv(key,value) VALUES('learned_dialogue_style','{}') ON CONFLICT(key) DO UPDATE SET value='{}'")
            self.db.execute("DELETE FROM entities WHERE kind IN ('memories','memory_proposals')")
            return {"cleared": True}
        if action == "memory.export":
            return {"format": "astra-memory-v1", "exported_at": now(), "memories": self.all("memories", 1000), "warning": "未加密JSON；删除主库不清除外部导出/备份。"}
        if action == "study.create":
            obj = {"id": uid(), **p, "source": "local_reference_bank", "source_note": "本地编写的基础选择题库；难度选择已记录，当前题目均为基础练习。参考解析可复核。", "questions": study.create_questions(p["topic"], p["count"]), "answers": [], "result": None, "created_at": now()}
            self.put("study_sessions", obj)
            return obj
        if action == "study.submit":
            obj = self.get("study_sessions", p["session_id"])
            obj["result"] = study.grade(obj["questions"], p["answers"])
            obj.update(answers=p["answers"], submitted_at=now())
            self.put("study_sessions", obj)
            return obj
        if action == "service.allow":
            if p["enabled"]:
                obj = {"id": p["service_id"], "service_id": p["service_id"], "scope": "user"}
                self.put("services", obj)
                return obj
            self.delete("services", p["service_id"])
            return {"removed": p["service_id"]}
        if action == "app.allow":
            if p["enabled"]:
                obj = self.inspect_app(p["app_id"])
                self.put("apps", obj)
                return obj
            self.delete("apps", p["app_id"])
            return {"removed": p["app_id"]}
        if action == "system.snapshot":
            return self.snapshot()
        if action == "service.status":
            return self.service(p["service_id"], False)
        if action == "service.logs":
            return self.service(p["service_id"], True, p["lines"])
        raise CoreError("FORBIDDEN")

    def project(self, name: str, p: dict) -> dict:
        if name == "project_roots":
            return {"roots": [{"root_id": row["id"], "label": row["label"]} for row in self.all("projects")]}
        root = self.get("projects", p["root_id"])
        if name == "project_read":
            with safe_fd(root, p["rel_path"]) as fd:
                text = read_text(fd)
            lines = text.splitlines()
            selected = lines[p["line_start"] - 1:p["line_start"] - 1 + p["line_count"]]
            # Reserve context for history, schema and model answer (4k-token baseline).
            output, used = [], 0
            for i, line in enumerate(selected, p["line_start"]):
                if used + len(line) > 6000:
                    break
                output.append({"line": i, "text": line})
                used += len(line)
            return {"path": p["rel_path"], "lines": output, "total_lines": len(lines), "truncated": len(output) < len(selected), "untrusted_content": True, "cloud_allowed": False}
        if name == "project_list":
            with safe_fd(root, p["rel_path"], directory=True) as fd:
                result = []
                count = 0
                for entry in os.scandir(fd):
                    count += 1
                    if count > 5000:
                        break
                    try:
                        components(entry.name)
                        if entry.is_symlink():
                            continue
                        kind = "directory" if entry.is_dir(follow_symlinks=False) else "file" if entry.is_file(follow_symlinks=False) else None
                        if kind:
                            result.append({"name": entry.name, "type": kind})
                        if len(result) >= p["limit"]:
                            break
                    except (CoreError, OSError):
                        continue
                return {"entries": sorted(result, key=lambda x: x["name"]), "truncated": len(result) >= p["limit"] or count > 5000}
        if name == "project_search":
            if any(s in p["glob"] for s in ("/", "\\", "\x00", "..")):
                raise CoreError("INVALID_PARAMS")
            matches, total, visited, returned = [], 0, 0, 0
            deadline = time.monotonic() + 2
            def walk(fd, prefix="", depth=0):
                nonlocal total, visited, returned
                if depth > 16:
                    return
                for entry in os.scandir(fd):
                    visited += 1
                    if visited > 2000 or total >= 5 * MAX_FILE or len(matches) >= 100 or returned >= 6000 or time.monotonic() > deadline:
                        return
                    try:
                        components(entry.name)
                        if entry.is_symlink():
                            continue
                        rel = prefix + entry.name
                        child = os.open(entry.name, os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
                        try:
                            info = os.fstat(child)
                            if stat.S_ISDIR(info.st_mode):
                                walk(child, rel + "/", depth + 1)
                            elif stat.S_ISREG(info.st_mode) and fnmatch.fnmatch(entry.name, p["glob"]):
                                if info.st_size > MAX_FILE or total + info.st_size > 5 * MAX_FILE:
                                    continue
                                text = read_text(child)
                                total += len(text.encode())
                                for i, line in enumerate(text.splitlines(), 1):
                                    if p["pattern"].casefold() in line.casefold():
                                        matches.append({"path": rel, "line": i, "text": line[:300]})
                                        returned += min(len(line), 300)
                                        if len(matches) >= 100 or returned >= 6000:
                                            return
                        finally:
                            os.close(child)
                    except (CoreError, OSError):
                        continue
            with safe_fd(root, "", directory=True) as fd:
                walk(fd)
            return {"matches": matches, "truncated": len(matches) >= 100 or returned >= 6000 or visited > 2000 or total >= 5 * MAX_FILE or time.monotonic() > deadline, "untrusted_content": True, "cloud_allowed": False}
        raise CoreError("FORBIDDEN")

    def snapshot(self) -> dict:
        if self._snapshot_cache is not None and time.monotonic() - self._snapshot_time < 3:
            return self._snapshot_cache
        memory = psutil.virtual_memory()
        disk = psutil.disk_usage(str(self.data_dir))
        result = {"cpu": {"logical": psutil.cpu_count(), "physical": psutil.cpu_count(logical=False)}, "memory": {"total": memory.total, "available": memory.available, "percent": memory.percent}, "disk": {"total": disk.total, "free": disk.free}, "processes": [], "gpu": None}
        candidates = []
        for proc in psutil.process_iter(["pid", "name", "memory_info"]):
            try:
                info = proc.info
                candidates.append((proc, {"pid": info["pid"], "name": clean(info["name"] or "", 100), "rss": info["memory_info"].rss if info["memory_info"] else 0, "cpu_percent": None}))
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                pass
        candidates = sorted(candidates, key=lambda item: item[1]["rss"], reverse=True)[:15]
        observed = []
        for proc, row in candidates:
            try:
                proc.cpu_percent(interval=None)  # Establish a baseline; never report this first value.
                observed.append((proc, row))
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                pass
        interval = .1
        started = time.monotonic()
        result["cpu"].update(percent=psutil.cpu_percent(interval=interval),
                             sample_interval_seconds=interval,
                             sample_duration_seconds=round(time.monotonic() - started, 4))
        for proc, row in observed:
            try:
                row["cpu_percent"] = proc.cpu_percent(interval=None)
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                pass  # Disappeared/unavailable is unknown, not measured 0%.
        result["processes"] = [row for _, row in candidates]
        result["process_cpu_percent_scope"] = "per_process; one fully used core is 100%; same approximately 0.1s window"
        if Path("/usr/bin/nvidia-smi").exists():
            result["gpu"] = run_fixed(["/usr/bin/nvidia-smi", "--query-gpu=name,driver_version,memory.total,memory.used,utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits"], 4, 4096)
        self._snapshot_cache, self._snapshot_time = result, time.monotonic()
        return result

    def service(self, service_id: str, logs: bool, lines=30) -> dict:
        self.get("services", service_id)
        if logs:
            args = ["/usr/bin/journalctl", "--user", "--no-pager", "--output=short", "-n", str(lines), "--unit", service_id]
        else:
            args = ["/usr/bin/systemctl", "--user", "show", "--no-pager", "--property=Id,LoadState,ActiveState,SubState,UnitFileState", "--", service_id]
        return {"service_id": service_id, **run_fixed(args, 5, 16000)}

    def inspect_app(self, app_id: str) -> dict:
        directories = [Path(os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local/share"))) / "applications"] + [Path(p) / "applications" for p in os.environ.get("XDG_DATA_DIRS", "/usr/local/share:/usr/share").split(":") if p]
        for directory in directories:
            path = directory / app_id
            if not path.exists():
                continue
            try:
                fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
                try:
                    text = read_text(fd)
                finally:
                    os.close(fd)
                config = configparser.ConfigParser(interpolation=None, strict=False)
                config.read_string(text)
                entry = config["Desktop Entry"]
                if entry.get("Type") != "Application" or entry.get("Hidden", "false").lower() == "true":
                    raise CoreError("PATH_DENIED")
                args = shlex.split(entry["Exec"])
                executable = shutil.which(args[0], path="/usr/local/bin:/usr/bin:/bin") if not os.path.isabs(args[0]) else args[0]
                if not executable or Path(executable).name in {"sh", "bash", "zsh", "fish", "python", "python3", "perl", "node", "env", "sudo", "pkexec"}:
                    raise CoreError("PATH_DENIED")
                if clean(entry["Exec"]) != entry["Exec"]:
                    raise CoreError("PATH_DENIED")
                fixed = [executable]
                for arg in args[1:]:
                    if arg in ("%f", "%F", "%u", "%U"):
                        continue  # No file or URL input is accepted by this tool.
                    if arg == "%i":
                        if entry.get("Icon"):
                            fixed.extend(["--icon", entry["Icon"]])
                    elif arg == "%c":
                        fixed.append(entry.get("Name", app_id))
                    elif arg == "%k":
                        fixed.append(str(path))
                    elif "%" in arg.replace("%%", ""):
                        raise CoreError("PATH_DENIED")
                    else:
                        fixed.append(arg.replace("%%", "%"))
                if len(fixed) > 30 or sum(len(x) for x in fixed) > 4096:
                    raise CoreError("PATH_DENIED")
                return {"id": app_id, "app_id": app_id, "name": entry.get("Name", app_id), "path": str(path), "hash": canonical_hash({"text": text}), "exec": entry["Exec"], "executable": executable, "argv": fixed}
            except (OSError, KeyError, ValueError, configparser.Error):
                raise CoreError("PATH_DENIED") from None
        raise CoreError("NOT_FOUND")

    def verify_app(self, app: dict):
        current = self.inspect_app(app["app_id"])
        if current["hash"] != app["hash"] or current["path"] != app["path"]:
            raise CoreError("APP_CHANGED")

    def launch_app(self, params: dict) -> dict:
        app = self.get("apps", params["app_id"])
        self.verify_app(app)
        if app["hash"] != params["desktop_hash"] or app["executable"] != params["executable"] or app["argv"] != params["argv"]:
            raise CoreError("APP_CHANGED")
        # Execute the frozen, approved argv; never ask gtk-launch to resolve an ID
        # again after verification (which would introduce a second resolution race).
        env = {key: os.environ[key] for key in ("PATH", "HOME", "LANG", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "XDG_DATA_DIRS") if key in os.environ}
        try:
            process = subprocess.Popen(params["argv"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, shell=False, start_new_session=True, env=env)
        except OSError:
            raise CoreError("COMMAND_FAILED") from None
        time.sleep(.1)
        exit_code = process.poll()
        observed = exit_code is None
        if observed:
            # Reap eventually without holding the core's lock or blocking the UI.
            threading.Thread(target=process.wait, daemon=True).start()
        return {"app_id": app["app_id"], "pid": process.pid, "exit_code": exit_code, "process_observed": observed, "status": "process_observed" if observed else "exited_successfully" if exit_code == 0 else "failed"}

    def _notify(self, title: str) -> dict:
        return run_fixed(["/usr/bin/notify-send", "--app-name=Astra Companion", "--", "Astra 提醒", title], 3, 2048)

    def tick(self):
        with self.lock:
            if self.memory: self.memory.maintenance()
            self.expire()
            for row in self.all("reminders", 1000):
                if row["status"] != "pending":
                    continue
                lag = self.clock() - datetime.fromisoformat(row["notify_at"]).timestamp()
                if lag < 0:
                    continue
                if lag > 60:
                    row.update(status="missed", notification_state="missed_after_sleep")
                    self.put("reminders", row)
                    continue
                # Commit at-most-once claim before contacting the notification daemon.
                row.update(status="fired", notified_at=now(), notification_state="unknown")
                self.put("reminders", row)
                try:
                    if self.setting("focus") == "off":
                        row["notification_state"] = "in_app_only"
                    else:
                        result = self.notifier(row["title"])
                        row["notification_state"] = "delivered" if result.get("exit_code") == 0 else "failed"
                except Exception:
                    row["notification_state"] = "failed"
                self.put("reminders", row)
                self.audit("reminder.notify", row["id"], row["notification_state"])
