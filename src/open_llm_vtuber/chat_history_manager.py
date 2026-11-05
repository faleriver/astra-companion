"""Bounded local chat history, with a private SQLite store for the AC1 launcher."""
from contextlib import closing, contextmanager
from copy import deepcopy
from datetime import datetime
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
from uuid import uuid4

MAX_HISTORIES = 20
MAX_MESSAGES = 100
MAX_CONTENT = 12000
_history_id = re.compile(r"[A-Za-z0-9_-]{1,128}")
_histories = {}
_tails = {}


class HistoryStorageError(RuntimeError):
    def __init__(self):
        super().__init__("HISTORY_STORAGE_ERROR")


def persistence_enabled():
    return bool(os.environ.get("AC1_CHAT_HISTORY_PATH"))


@contextmanager
def _transaction(*, write=False):
    filename = os.environ.get("AC1_CHAT_HISTORY_PATH")
    if not filename:
        yield None
        return
    path = Path(filename)
    try:
        if not path.is_absolute():
            raise HistoryStorageError()
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        directory = path.parent.lstat()
        if (not stat.S_ISDIR(directory.st_mode) or directory.st_uid != os.getuid()
                or stat.S_IMODE(directory.st_mode) != 0o700):
            raise HistoryStorageError()
        fd = os.open(path, os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
        try:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                    or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) != 0o600):
                raise HistoryStorageError()
        finally:
            os.close(fd)
        with closing(sqlite3.connect(path, timeout=1.0)) as db, db:
            db.execute("PRAGMA secure_delete = ON")
            db.execute("""CREATE TABLE IF NOT EXISTS chat_history (
                conf_uid TEXT NOT NULL, uid TEXT NOT NULL, messages TEXT NOT NULL,
                PRIMARY KEY (conf_uid, uid)
            )""")
            if write:
                db.execute("BEGIN IMMEDIATE")
            yield db
    except (OSError, sqlite3.Error, json.JSONDecodeError, UnicodeError) as exc:
        # Never surface a path or any transcript content through WS errors.
        raise HistoryStorageError() from exc


def check_storage():
    """Fail before admitting chats if a configured persistent store is unusable."""
    with _transaction() as db:
        if db is not None:
            for _, messages in _all(db):
                if (not isinstance(messages, list) or not messages or len(messages) > MAX_MESSAGES + 1
                        or not all(isinstance(row, dict) for row in messages)
                        or messages[0].get("role") != "metadata"):
                    raise HistoryStorageError()


def _read(db, key):
    if db is None:
        return _histories.get(key)
    row = db.execute("SELECT messages FROM chat_history WHERE conf_uid = ? AND uid = ?", key).fetchone()
    return json.loads(row[0]) if row else None


def _all(db):
    if db is None:
        return list(_histories.items())
    return [((conf, uid), json.loads(messages))
            for conf, uid, messages in db.execute("SELECT conf_uid, uid, messages FROM chat_history")]


def _write(db, key, messages):
    if db is None:
        _histories[key] = messages
        return
    db.execute("""INSERT INTO chat_history (conf_uid, uid, messages) VALUES (?, ?, ?)
        ON CONFLICT(conf_uid, uid) DO UPDATE SET messages = excluded.messages""",
        (*key, json.dumps(messages, ensure_ascii=False, separators=(",", ":"))))


def _delete(db, key):
    if db is None:
        return _histories.pop(key, None) is not None
    return bool(db.execute("DELETE FROM chat_history WHERE conf_uid = ? AND uid = ?", key).rowcount)


def _now():
    return datetime.now().astimezone().isoformat()


def _time(message):
    try:
        return datetime.fromisoformat(message["timestamp"]).timestamp()
    except (KeyError, TypeError, ValueError, OverflowError):
        return 0.0


def create_new_history(conf_uid):
    key = (conf_uid, uuid4().hex)
    evicted = None
    with _transaction(write=True) as db:
        sessions = _all(db)
        if len(sessions) >= MAX_HISTORIES:
            # Drop an empty draft first, otherwise retain the most recently used chats.
            evicted = min(sessions, key=lambda row: (len(row[1]) > 1, _time(row[1][-1])))[0]
            _delete(db, evicted)
        _write(db, key, [{"role": "metadata", "timestamp": _now()}])
    if evicted:
        _tails.pop(evicted, None)
    return key[1]


def store_message(conf_uid, history_uid, role, content, name=None, avatar=None, *, replay=None):
    key = (conf_uid, history_uid)
    with _transaction(write=True) as db:
        history = _read(db, key)
        if history is None:
            return None
        message = {"role": role, "content": str(content)[:MAX_CONTENT], "timestamp": _now()}
        if name:
            message["name"] = name
        if avatar:
            message["avatar"] = avatar
        message["replay"] = role == "human" if replay is None else replay is True
        _write(db, key, [history[0], *history[1:][-(MAX_MESSAGES - 1):], message])
    _tails[key] = message
    return message


def is_current_history_tail(conf_uid, history_uid, message):
    key = (conf_uid, history_uid)
    if _tails.get(key) is not message or message is None:
        return False
    with _transaction() as db:
        history = _read(db, key)
        return bool(history and history[-1] == message)


def get_metadata(conf_uid, history_uid):
    with _transaction() as db:
        history = _read(db, (conf_uid, history_uid))
        return deepcopy(history[0]) if history else {}


def update_metadate(conf_uid, history_uid, metadata):
    key = (conf_uid, history_uid)
    with _transaction(write=True) as db:
        history = _read(db, key)
        if not history:
            return False
        _write(db, key, [{**history[0], **metadata}, *history[1:]])
    return True


def get_history(conf_uid, history_uid):
    with _transaction() as db:
        history = _read(db, (conf_uid, history_uid)) or []
        return deepcopy(history[1:])


def get_history_list(conf_uid):
    with _transaction() as db:
        rows = [(uid, messages[-1]) for (conf, uid), messages in _all(db)
                if conf == conf_uid and len(messages) > 1]
    rows.sort(key=lambda row: _time(row[1]), reverse=True)
    return [{"uid": uid, "latest_message": deepcopy(message), "timestamp": message["timestamp"]}
            for uid, message in rows]


def delete_history(conf_uid, history_uid):
    if not isinstance(history_uid, str) or not _history_id.fullmatch(history_uid):
        return False
    key = (conf_uid, history_uid)
    with _transaction(write=True) as db:
        deleted = _delete(db, key)
    _tails.pop(key, None)
    return deleted


def modify_latest_message(conf_uid, history_uid, role, new_content):
    key = (conf_uid, history_uid)
    with _transaction(write=True) as db:
        history = _read(db, key)
        if not history or len(history) < 2 or history[-1]["role"] != role:
            return False
        _write(db, key, [*history[:-1], {**history[-1], "content": str(new_content)[:MAX_CONTENT]}])
    _tails.pop(key, None)
    return True


def rename_history_file(conf_uid, old_history_uid, new_history_uid):
    # IDs are opaque capabilities; changing a display title never changes an ID.
    return False


def import_histories(records):
    """Import a checked local legacy snapshot, keeping opaque IDs and timestamps."""
    if not persistence_enabled():
        raise HistoryStorageError()
    if not isinstance(records, list) or len(records) > MAX_HISTORIES:
        raise ValueError("INVALID_HISTORY_SNAPSHOT")
    inserted = 0
    with _transaction(write=True) as db:
        existing = dict(_all(db))
        for record in records:
            if not isinstance(record, dict):
                raise ValueError("INVALID_HISTORY_SNAPSHOT")
            conf = record.get("conf_uid")
            uid = record.get("uid")
            messages = record.get("messages")
            if (not isinstance(conf, str) or not 1 <= len(conf) <= 128
                    or not isinstance(uid, str) or not _history_id.fullmatch(uid)
                    or not isinstance(messages, list) or not 1 <= len(messages) <= MAX_MESSAGES):
                raise ValueError("INVALID_HISTORY_SNAPSHOT")
            for row in messages:
                if (not isinstance(row, dict) or row.get("role") not in ("human", "ai", "system")
                        or not isinstance(row.get("content"), str) or len(row["content"]) > MAX_CONTENT
                        or not _time(row) or set(row) - {"role", "content", "timestamp", "name", "avatar", "replay"}
                        or any(not isinstance(row[k], str) for k in ("name", "avatar") if k in row)
                        or ("replay" in row and type(row["replay"]) is not bool)):
                    raise ValueError("INVALID_HISTORY_SNAPSHOT")
            # The legacy protocol cannot establish provenance for assistant
            # replies or tell us which long-term memory toggles were disabled.
            messages = [{**row, "replay": row["role"] == "human" and row.get("replay", True)}
                        for row in messages]
            key = (conf, uid)
            if key in existing:
                if existing[key][1:] != messages:
                    raise ValueError("HISTORY_SNAPSHOT_CONFLICT")
                continue
            if len(existing) >= MAX_HISTORIES:
                raise ValueError("HISTORY_SNAPSHOT_LIMIT")
            history = [{"role": "metadata", "timestamp": messages[0]["timestamp"],
                        "memory_settings": {"use_memory": False, "allow_proposals": False}}, *messages]
            _write(db, key, history)
            existing[key] = history
            inserted += 1
    return inserted
