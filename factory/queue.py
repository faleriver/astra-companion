"""Persist frame plans, review decisions and artwork attempts."""
from __future__ import annotations

from collections import Counter
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import time
from uuid import uuid4
from zoneinfo import ZoneInfo

from PIL import Image, UnidentifiedImageError

from .local_ingest import MAX_LOCAL_PNG, read_art
from .provider import ImageRequest, ImageResult, MAX_IMAGE_BYTES, ProviderFailure, Reference, _assert_options

PLAN = "generation/jobs/batch01.jsonl"
LEDGER = "generation/ledger.jsonl"
BASE_ROLES = ("SOURCE", "MASTER_00", "MASTER_01")
ROLES = {"key": 0, "breakdown": 1, "inbetween": 2}
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}\Z")
HASH = re.compile(r"[a-f0-9]{64}\Z")
NANODOLLARS = 10**9
QA_STATES = ("generated", "approved")
BILLING_TIMEZONE = ZoneInfo("Asia/Shanghai")
SCHEMA = """
CREATE TABLE IF NOT EXISTS dispatch_limit (
  id INTEGER PRIMARY KEY CHECK (id=1),
  next_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
  frame_id TEXT PRIMARY KEY,
  ordinal INTEGER UNIQUE NOT NULL,
  action_id TEXT NOT NULL,
  frame_index INTEGER NOT NULL,
  tier INTEGER NOT NULL,
  plan TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'held',
  output_path TEXT,
  output_hash TEXT,
  output_attempt INTEGER,
  next_at REAL NOT NULL DEFAULT 0,
  rework_note TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  UNIQUE(action_id, frame_index)
);
CREATE TABLE IF NOT EXISTS dependencies (
  frame TEXT NOT NULL REFERENCES jobs(frame_id),
  dependency TEXT NOT NULL REFERENCES jobs(frame_id),
  PRIMARY KEY (frame, dependency)
);
CREATE TABLE IF NOT EXISTS attempts (
  frame TEXT NOT NULL REFERENCES jobs(frame_id),
  number INTEGER NOT NULL,
  state TEXT NOT NULL,
  client_request_id TEXT UNIQUE NOT NULL,
  provider_request_id TEXT,
  started_at REAL NOT NULL,
  submitted_at REAL,
  finished_at REAL,
  settings TEXT NOT NULL,
  references_json TEXT,
  prompt TEXT,
  reserve INTEGER NOT NULL,
  charge INTEGER,
  usage TEXT,
  error TEXT,
  output_path TEXT,
  output_hash TEXT,
  PRIMARY KEY (frame, number)
);
CREATE INDEX IF NOT EXISTS attempts_billing_timestamp ON attempts(COALESCE(submitted_at,started_at));
CREATE TABLE IF NOT EXISTS events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL,
  frame TEXT NOT NULL,
  event TEXT NOT NULL,
  detail TEXT
);
"""


class QueueError(ValueError):
    pass


def _json(value) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False, separators=(",", ":"))


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _amount(value, name: str, multiplier: int = NANODOLLARS) -> int:
    try:
        parsed = Decimal(str(value)) * multiplier
        if not parsed.is_finite() or parsed < 0 or parsed > 10**15 or parsed % 1:
            raise InvalidOperation
    except (InvalidOperation, ValueError):
        raise QueueError(f"{name} must be a nonnegative finite decimal") from None
    return int(parsed)


def _integer(value, name, minimum, maximum) -> int:
    if type(value) is not int or not minimum <= value <= maximum:
        raise QueueError(f"{name} must be an integer from {minimum} through {maximum}")
    return value


def _billing_day(timestamp: float) -> tuple[str, tuple[float, float]]:
    midnight = datetime.fromtimestamp(timestamp, BILLING_TIMEZONE).replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight.date().isoformat(), (midnight.timestamp(), (midnight + timedelta(days=1)).timestamp())


def _atomic_write(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(content)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        Path(temporary).unlink(missing_ok=True)


def _read_json(path: Path):
    with path.open(encoding="utf-8") as file:
        return json.load(file)


def _spent(usage, settings) -> int | None:
    """Use complete positive image usage only. Missing details retain the reservation."""
    if not isinstance(usage, dict):
        return None
    details = usage.get("input_tokens_details")
    if not isinstance(details, dict):
        return None
    text_tokens, image_tokens = details.get("text_tokens"), details.get("image_tokens")
    output_tokens = usage.get("output_tokens")
    if (any(type(value) is not int or not 0 <= value <= 10**8
            for value in (text_tokens, image_tokens, output_tokens))
            or output_tokens == 0 or image_tokens == 0):
        return None
    if usage.get("input_tokens") != text_tokens + image_tokens:
        return None
    output = usage.get("output_tokens_details")
    if isinstance(output, dict) and output.get("image_tokens") != output_tokens:
        return None
    rates = settings["token_rates_nano"]
    return (text_tokens * rates["input_text"] + image_tokens * rates["input_image"]
            + output_tokens * rates["output_image"])


def _png_defect(content: bytes, size: str) -> tuple[bool, str | None]:
    """Return whether response bytes are a valid PNG and whether it can enter QA."""
    try:
        width, height = map(int, size.split("x"))
        with Image.open(io.BytesIO(content)) as image:
            if image.format != "PNG" or getattr(image, "n_frames", 1) != 1:
                return False, "response_not_single_png"
            if image.width * image.height > 8_294_400:
                return False, "response_png_exceeds_pixel_limit"
            image.verify()
        with Image.open(io.BytesIO(content)) as image:
            image.load()
            if image.size != (width, height):
                return True, "response_wrong_dimensions"
            alpha = image.convert("RGBA").getchannel("A")
            minimum, maximum = alpha.getextrema()
            if minimum != 0 or maximum == 0:
                return True, "response_missing_transparent_background"
            return True, None
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError, UnidentifiedImageError):
        return False, "response_invalid_png"


@dataclass(frozen=True)
class Claim:
    frame: str
    action: str
    number: int
    request_id: str
    plan: dict
    rework_note: str | None
    lock: int


class Queue:
    def __init__(self, root: str | Path, *, clock=time.time):
        self.root = Path(root).resolve()
        self.state_dir = self.root / "generation"
        self.db = self.state_dir / "queue.sqlite3"
        self.clock = clock

    @contextmanager
    def _tx(self):
        self.state_dir.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.db, timeout=30, isolation_level=None)
        connection.row_factory = sqlite3.Row
        try:
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA synchronous=FULL")
            connection.executescript(SCHEMA)
            connection.execute("BEGIN IMMEDIATE")
            yield connection
            connection.commit()
        except BaseException:
            connection.rollback()
            raise
        finally:
            connection.close()

    def _event(self, db, frame, event, detail=None):
        db.execute("INSERT INTO events(ts,frame,event,detail) VALUES (?,?,?,?)",
                   (self.clock(), frame, event, _json(detail) if detail is not None else None))

    def initialize(self, plan_path: str | Path = PLAN) -> int:
        path = self.root / plan_path
        rows = []
        with path.open(encoding="utf-8") as file:
            for lineno, line in enumerate(file, 1):
                if not line.strip():
                    continue
                try:
                    row = json.loads(line)
                    self._validate_plan_row(row)
                except (AttributeError, KeyError, TypeError, ValueError) as error:
                    raise QueueError(f"invalid frame plan at line {lineno}: {error}") from error
                rows.append(row)
        if not rows:
            raise QueueError("frame plan is empty")
        index = {row["frame_id"]: row for row in rows}
        positions = {(row["action_id"], row["frame_index"]) for row in rows}
        if len(index) != len(rows) or len(positions) != len(rows):
            raise QueueError("frame IDs and per-action frame indices must be unique")
        for row in rows:
            for dep in row["depends_on"]:
                target = index.get(dep)
                if (target is None or target["action_id"] != row["action_id"]
                        or ROLES[target["role"]] >= ROLES[row["role"]]):
                    raise QueueError(f"invalid dependency {dep} for {row['frame_id']}")
        with self._tx() as db:
            existing = [row["plan"] for row in db.execute("SELECT plan FROM jobs ORDER BY ordinal")]
            plans = [_json(row) for row in rows]
            if existing and existing != plans:
                raise QueueError("existing queue is bound to a different frame plan")
            if not existing:
                db.executemany(
                    "INSERT INTO jobs(frame_id,ordinal,action_id,frame_index,tier,plan) VALUES (?,?,?,?,?,?)",
                    [(row["frame_id"], position, row["action_id"], row["frame_index"], ROLES[row["role"]], plans[position])
                     for position, row in enumerate(rows)],
                )
                db.executemany("INSERT INTO dependencies VALUES (?,?)",
                               [(row["frame_id"], dep) for row in rows for dep in row["depends_on"]])
                self._event(db, "*", "initialized", {"count": len(rows), "plan_sha256": _sha(path.read_bytes())})
        return len(rows)

    @staticmethod
    def _validate_plan_row(row: dict) -> None:
        if not (ID.fullmatch(row["frame_id"]) and ID.fullmatch(row["action_id"])):
            raise QueueError("invalid frame or action ID")
        _integer(row["frame_index"], "frame_index", 0, 1_000_000)
        _integer(row["fps"], "fps", 1, 240)
        if row["role"] not in ROLES or not isinstance(row["pose_phase"], str) or not row["pose_phase"].strip():
            raise QueueError("invalid role or pose phase")
        if not isinstance(row["prompt"], str) or not 1 <= len(row["prompt"].strip()) <= 31_000:
            raise QueueError("invalid prompt length")
        refs, deps = row["references"], row.get("depends_on", [])
        if (not isinstance(refs, list) or not isinstance(deps, list) or any(not isinstance(x, str) for x in refs + deps)
                or not 3 <= len(refs) <= 16 or len(set(refs)) != len(refs) or len(set(deps)) != len(deps)
                or not set(BASE_ROLES).issubset(refs) or set(refs) - set(BASE_ROLES) != set(deps)):
            raise QueueError("references must specify SOURCE, both masters and exactly the dependency IDs")
        if bool(deps) != (row["role"] != "key"):
            raise QueueError("only non-key frames must contain dependency IDs")
        row["depends_on"] = deps

    def _settings(self) -> dict:
        config = _read_json(self.root / "config/generation.json")
        _assert_options(config["model"], config["size"], config["quality"], config["complexity"])
        production = self.root / "config/production.json"
        if production.is_file():
            canvas = _read_json(production)["canvas"]
            if config["size"] != f"{canvas['width']}x{canvas['height']}":
                raise QueueError("provider dimensions differ from the production canvas")
        rates = {name: _amount(config["pricing_usd_per_million"][name], name, 1000)
                 for name in ("input_text", "input_image", "output_image")}
        if not all(rates.values()):
            raise QueueError("token prices must be positive")
        budget = config["budget_usd"]
        daily_budget = config.get("daily_budget_usd")
        reserve = _amount(config["reserve_per_attempt_usd"], "reserve_per_attempt_usd")
        if reserve <= 0:
            raise QueueError("reserve_per_attempt_usd must be positive")
        return {
            "model": config["model"], "size": config["size"], "quality": config["quality"], "complexity": config["complexity"],
            "budget": None if budget is None else _amount(budget, "budget_usd"), "reserve": reserve, "token_rates_nano": rates,
            "daily_budget": None if daily_budget is None else _amount(daily_budget, "daily_budget_usd"),
            "max_concurrency": _integer(config["max_concurrency"], "max_concurrency", 1, 16),
            "timeout_seconds": _integer(config["timeout_seconds"], "timeout_seconds", 1, 1800),
            "max_submissions_per_frame": _integer(config["max_submissions_per_frame"], "max_submissions_per_frame", 1, 100),
            "base_retry_seconds": _integer(config["base_retry_seconds"], "base_retry_seconds", 1, 600),
        }

    def require_live(self) -> None:
        if self._local_only():
            raise QueueError("remote image generation is disabled in local-only mode")

    def _local_only(self) -> bool:
        return _read_json(self.root / "config/generation.json").get("local_only", False) is not False

    def _read_reference(self, role: str, record: dict, *, allow_external=False, max_bytes=MAX_IMAGE_BYTES) -> Reference:
        raw_path, digest = record["path"], record["sha256"]
        path = (self.root / raw_path).resolve()
        if not allow_external and not path.is_relative_to(self.root):
            raise QueueError(f"reference escapes factory: {role}")
        if not HASH.fullmatch(digest) or not path.is_file():
            raise QueueError(f"reference file or digest missing: {role}")
        with path.open("rb") as file:
            content = file.read(max_bytes + 1)
        if len(content) > max_bytes or _sha(content) != digest:
            raise QueueError(f"reference hash or size limit failed: {role}")
        try:
            with Image.open(io.BytesIO(content)) as image:
                mime = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}.get(image.format)
                image.verify()
        except (OSError, SyntaxError, ValueError, Image.DecompressionBombError):
            raise QueueError(f"invalid reference file: {role}") from None
        if not mime:
            raise QueueError(f"unsupported reference type: {role}")
        return Reference(role, str(raw_path), digest, mime, content)

    def _base_references(self, *, max_bytes=MAX_IMAGE_BYTES) -> dict[str, Reference]:
        try:
            approval = _read_json(self.root / "00_IDENTITY/APPROVAL.json")
            if approval.get("approved") is not True:
                raise QueueError("identity masters are held for explicit approval")
            masters = {record["role"]: record for record in approval["masters"]}
            if len(approval["masters"]) != 2 or set(masters) != {"MASTER_00", "MASTER_01"}:
                raise QueueError("both MASTER_00 and MASTER_01 must be approved")
            lock = _read_json(self.root / "00_IDENTITY/IDENTITY_LOCK.json")
            references = {"SOURCE": self._read_reference("SOURCE", lock["canonical_source"],
                                                         allow_external=True, max_bytes=max_bytes)}
            references.update({role: self._read_reference(role, record, max_bytes=max_bytes) for role, record in masters.items()})
            if len({record.sha256 for record in references.values()}) != 3:
                raise QueueError("canonical source and approved masters must be distinct")
            return references
        except (AttributeError, KeyError, TypeError, OSError, ValueError) as error:
            if isinstance(error, QueueError):
                raise
            raise QueueError("identity approval and immutable reference files are required") from error

    def _paths(self, frame, action, attempt):
        directory = self.root / "frames" / action / frame
        return (directory / f"attempt-{attempt:04d}.png",
                directory / f"attempt-{attempt:04d}.receipt.json")

    def _lock_attempt(self, frame, attempt):
        directory = self.state_dir / "locks"
        directory.mkdir(exist_ok=True)
        lock = os.open(directory / f"{frame}-{attempt:04d}.lock", os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(lock)
            return None
        return lock

    @staticmethod
    def _balance(db, *, window=None, omit=None):
        query = """
            SELECT COALESCE(SUM(CASE WHEN charge IS NOT NULL THEN charge
                WHEN state IN ('claimed','submitted','uncertain','complete_unpriced') THEN reserve ELSE 0 END),0)
            FROM attempts WHERE 1=1
        """
        params = []
        if window is not None:
            query += " AND COALESCE(submitted_at,started_at)>=? AND COALESCE(submitted_at,started_at)<?"
            params.extend(window)
        if omit is not None:
            query += " AND (frame,number) != (?,?)"
            params.extend(omit)
        return db.execute(query, params).fetchone()[0]

    def _budget_block(self, db, settings, timestamp, *, omit=None):
        if self._balance(db, omit=omit) + settings["reserve"] > settings["budget"]:
            return "total budget cannot cover the next request reservation"
        day, window = _billing_day(timestamp)
        if self._balance(db, window=window, omit=omit) + settings["reserve"] > settings["daily_budget"]:
            return f"daily budget for {day} (Asia/Shanghai) cannot cover the next request reservation"
        return None

    @staticmethod
    def _available_parents(db, frame):
        return list(db.execute("""SELECT j.frame_id, j.state, j.output_path, j.output_hash FROM dependencies d
            JOIN jobs j ON j.frame_id=d.dependency WHERE d.frame=? ORDER BY d.dependency""", (frame,)))

    def _ordered_references(self, plan, base, parents, *, max_bytes=MAX_IMAGE_BYTES):
        refs = dict(base)
        for parent in parents:
            role = parent["frame_id"]
            refs[role] = self._read_reference(role, {"path": parent["output_path"], "sha256": parent["output_hash"]},
                                              max_bytes=max_bytes)
        return tuple(refs[key] for key in plan["references"])

    @staticmethod
    def _reference_audit(ordered):
        return [{"role": ref.role, "path": ref.path, "sha256": ref.sha256} for ref in ordered]

    def _record_claim(self, db, row, attempt, settings, now, *, local_refs=None):
        frame, request_id = row["frame_id"], uuid4().hex
        lock = self._lock_attempt(frame, attempt)
        if lock is None:
            raise QueueError("inconsistent attempt ownership")
        plan = json.loads(row["plan"])
        try:
            db.execute("UPDATE jobs SET state='processing' WHERE frame_id=?", (frame,))
            db.execute("""INSERT INTO attempts(frame,number,state,client_request_id,started_at,settings,reserve,
                references_json,prompt) VALUES (?,?,?,?,?,?,?,?,?)""",
                       (frame, attempt, "staging_local" if local_refs is not None else "claimed", request_id, now,
                        _json(settings), settings["reserve"],
                        None if local_refs is None else _json(local_refs), None if local_refs is None else plan["prompt"]))
            self._event(db, frame, "local_import_staged" if local_refs is not None else "claimed",
                        {"attempt": attempt, "client_request_id": request_id})
            db.commit()
        except BaseException:
            os.close(lock)
            raise
        return Claim(frame, row["action_id"], attempt, request_id, plan, row["rework_note"], lock)

    def _claim(self, settings, frame_id, action_id):
        with self._tx() as db:
            now = self.clock()
            cooldown = db.execute("SELECT next_at FROM dispatch_limit WHERE id=1").fetchone()
            if cooldown and cooldown["next_at"] > now:
                return None
            if db.execute("SELECT COUNT(*) FROM jobs WHERE state='processing'").fetchone()[0] >= settings["max_concurrency"]:
                return None
            row = db.execute("""
                SELECT j.* FROM jobs j WHERE state IN ('held','queued','waiting') AND next_at<=?
                AND (? IS NULL OR frame_id=?) AND (? IS NULL OR action_id=?)
                AND NOT EXISTS (
                    SELECT 1 FROM dependencies d JOIN jobs p ON p.frame_id=d.dependency
                    WHERE d.frame=j.frame_id AND p.state!='approved')
                ORDER BY tier,ordinal LIMIT 1
            """, (now, frame_id, frame_id, action_id, action_id)).fetchone()
            if row is None:
                return None
            blocked = self._budget_block(db, settings, now)
            if blocked:
                raise QueueError(blocked)
            frame = row["frame_id"]
            last, submissions = db.execute(
                "SELECT COALESCE(MAX(number),0), COUNT(submitted_at) FROM attempts WHERE frame=?", (frame,)).fetchone()
            if submissions >= settings["max_submissions_per_frame"]:
                db.execute("UPDATE jobs SET state='failed' WHERE frame_id=?", (frame,))
                self._event(db, frame, "submission_limit")
                return None
            return self._record_claim(db, row, last + 1, settings, now)

    def _submit(self, claim, base, settings):
        with self._tx() as db:
            parents = self._available_parents(db, claim.frame)
            job = db.execute("SELECT cancel_requested FROM jobs WHERE frame_id=?", (claim.frame,)).fetchone()
            cooldown = db.execute("SELECT next_at FROM dispatch_limit WHERE id=1").fetchone()
            if job["cancel_requested"] or any(parent["state"] != "approved" for parent in parents):
                self._complete(db, claim.frame, claim.number,
                               {"state": "cancelled" if job["cancel_requested"] else "waiting", "attempt_state": "unsubmitted",
                                "error": "cancelled_before_send" if job["cancel_requested"] else "dependency_changed_before_send",
                                "charge": 0})
                return None
            if cooldown and cooldown["next_at"] > self.clock():
                self._complete(db, claim.frame, claim.number,
                               {"state": "queued", "attempt_state": "unsubmitted", "charge": 0,
                                "error": "rate_limit_before_send", "next_at": cooldown["next_at"]})
                return None
            ordered = self._ordered_references(claim.plan, base, parents)
            audit = self._reference_audit(ordered)
            prompt = claim.plan["prompt"]
            if claim.rework_note:
                prompt += "\n\nCorrection for this frame: " + claim.rework_note
            now = self.clock()
            # A claim may cross midnight or finish preparing after a concurrent charge posts.
            blocked = self._budget_block(db, settings, now, omit=(claim.frame, claim.number))
            if blocked:
                self._complete(db, claim.frame, claim.number,
                               {"state": "queued", "attempt_state": "unsubmitted", "charge": 0, "error": blocked})
                return None
            db.execute("""UPDATE attempts SET state='submitted', submitted_at=?, references_json=?, prompt=?
                WHERE frame=? AND number=?""", (now, _json(audit), prompt, claim.frame, claim.number))
            self._event(db, claim.frame, "submitted", {"attempt": claim.number})
            return prompt, ordered

    def _complete(self, db, frame, attempt, result):
        job = db.execute("SELECT cancel_requested FROM jobs WHERE frame_id=?", (frame,)).fetchone()
        new_state = result["state"]
        if job["cancel_requested"] and new_state != "uncertain":
            new_state = "cancelled"
        usage = result.get("usage")
        output_path, output_hash = result.get("output_path"), result.get("output_hash")
        db.execute("""UPDATE attempts SET state=?, finished_at=?, provider_request_id=?, charge=?,
            usage=?, error=?, output_path=?, output_hash=? WHERE frame=? AND number=?""",
                   (result["attempt_state"], self.clock(), result.get("provider_request_id"), result.get("charge"),
                    _json(usage) if usage is not None else None, result.get("error"),
                    output_path, output_hash, frame, attempt))
        if new_state == "generated":
            db.execute("""UPDATE jobs SET output_path=?, output_hash=?, output_attempt=?
                WHERE frame_id=?""", (output_path, output_hash, attempt, frame))
        db.execute("UPDATE jobs SET state=?, next_at=? WHERE frame_id=?",
                   (new_state, result.get("next_at", 0), frame))
        self._event(db, frame, new_state, {"attempt": attempt, "code": result.get("error")})
        return new_state

    def _persist_result(self, claim: Claim, response: ImageResult, settings: dict) -> dict:
        charge = _spent(response.usage, settings)
        valid_png, defect = _png_defect(response.content, settings["size"])
        values = {
            "state": "failed" if defect else "generated",
            "attempt_state": "complete_unpriced" if charge is None else "complete",
            "usage": response.usage,
            "provider_request_id": response.request_id,
            "charge": charge,
            "error": defect,
        }
        return self._write_attempt(claim, values, response.content if valid_png else None)

    def _write_attempt(self, claim: Claim, values: dict, content: bytes | None) -> dict:
        png, receipt = self._paths(claim.frame, claim.action, claim.number)
        if png.exists() or receipt.exists():
            raise QueueError("attempt output or receipt already exists")
        if content is not None:
            _atomic_write(png, content)
            values.update(output_path=str(png.relative_to(self.root)), output_hash=_sha(content))
        self._write_receipt(receipt, claim.request_id, values)
        return values

    @staticmethod
    def _write_receipt(path: Path, request_id: str, values: dict) -> None:
        _atomic_write(path, _json({"client_request_id": request_id, **values}).encode())

    def _record_failure(self, claim, failure, settings):
        with self._tx() as db:
            count = db.execute(
                "SELECT COUNT(submitted_at) FROM attempts WHERE frame=?", (claim.frame,)).fetchone()[0]
            state, attempt_state, charge, next_at = "failed", "rejected", 0, 0
            if failure.uncertain:
                state = attempt_state = "uncertain"
                charge = _spent(failure.usage, settings)
            elif failure.retry_after is not None:
                state = "queued" if count < settings["max_submissions_per_frame"] else "failed"
                attempt_state = "rate_limited"
                wait = min(600, settings["base_retry_seconds"] * 2**(count - 1))
                next_at = self.clock() + max(wait, failure.retry_after)
                # Apply the server delay across all workers and frames sharing the credential.
                db.execute("""INSERT INTO dispatch_limit VALUES (1,?) ON CONFLICT(id)
                    DO UPDATE SET next_at=MAX(dispatch_limit.next_at,excluded.next_at)""", (next_at,))
            return self._complete(db, claim.frame, claim.number, {
                "state": state, "attempt_state": attempt_state, "charge": charge, "next_at": next_at,
                "error": failure.code, "usage": failure.usage, "provider_request_id": failure.request_id,
            })

    def process_one(self, provider, *, frame_id: str | None = None, action_id: str | None = None) -> str | None:
        """Dispatch at most one edit and return its frame ID, including terminal attempts."""
        self.require_live()
        settings = self._settings()
        if settings["budget"] is None or settings["daily_budget"] is None:
            raise QueueError("both total and daily live budgets must be configured before dispatch")
        base = self._base_references()
        self.recover()
        claim = self._claim(settings, frame_id, action_id)
        if claim is None:
            return None
        try:
            try:
                payload = self._submit(claim, base, settings)
            except (OSError, ValueError) as error:
                with self._tx() as db:
                    self._complete(db, claim.frame, claim.number, {
                        "state": "failed", "attempt_state": "unsubmitted", "charge": 0, "error": str(error),
                    })
                return claim.frame
            if payload is None:
                return claim.frame
            prompt, references = payload
            request = ImageRequest(claim.request_id, prompt, references, settings["model"], settings["size"],
                                   settings["quality"], settings["complexity"], settings["timeout_seconds"])
            try:
                result = provider.generate(request)
            except ProviderFailure as error:
                self._record_failure(claim, error, settings)
            else:
                values = self._persist_result(claim, result, settings)
                with self._tx() as db:
                    self._complete(db, claim.frame, claim.number, values)
            return claim.frame
        finally:
            os.close(claim.lock)

    def _local_references(self, db, job):
        parents = self._available_parents(db, job["frame_id"])
        if any(parent["state"] != "approved" for parent in parents):
            raise QueueError("approve all anchor frames before importing this drawing")
        base = self._base_references(max_bytes=MAX_LOCAL_PNG)
        return self._reference_audit(self._ordered_references(
            json.loads(job["plan"]), base, parents, max_bytes=MAX_LOCAL_PNG,
        ))

    def local_references(self, frame_id: str) -> list[dict]:
        """Report the exact approved references to use when drawing a frame."""
        with self._tx() as db:
            job = db.execute("SELECT * FROM jobs WHERE frame_id=?", (frame_id,)).fetchone()
            if job is None:
                raise QueueError(f"unknown frame: {frame_id}")
            return self._local_references(db, job)

    def _local_size(self) -> str:
        canvas = _read_json(self.root / "config/production.json")["canvas"]
        width = _integer(canvas["width"], "canvas.width", 1, 3840)
        height = _integer(canvas["height"], "canvas.height", 1, 3840)
        return f"{width}x{height}"

    @staticmethod
    def _local_result(provenance):
        return {"state": "generated", "attempt_state": "complete", "origin": "local",
                "charge": 0, "local_provenance": provenance}

    def import_local(self, frame_id: str, png: Path, provenance_path: Path) -> dict:
        """Append a byte-identical local artwork attempt for formal visual review."""
        # Reject an unfrozen identity before staging any formal attempt or output.
        self._base_references(max_bytes=MAX_LOCAL_PNG)
        art = read_art(self.root, frame_id, png, provenance_path)
        size = self._local_size()
        _, defect = _png_defect(art.content, size)
        if defect:
            raise QueueError(f"local artwork failed canvas or alpha validation: {defect}")
        provenance = art.provenance
        digest = provenance["input_sha256"]
        settings = {"origin": "local", "size": size, "reserve": 0, "local_provenance": provenance}
        self.recover()
        with self._tx() as db:
            job = db.execute("SELECT * FROM jobs WHERE frame_id=?", (frame_id,)).fetchone()
            if job is None:
                raise QueueError(f"unknown frame: {frame_id}")
            references = self._local_references(db, job)
            if provenance["reference_sha256"] != {ref["role"]: ref["sha256"] for ref in references}:
                raise QueueError("local artwork provenance does not match the approved reference versions")
            if job["state"] in QA_STATES and job["output_hash"] == digest:
                current = db.execute("SELECT settings FROM attempts WHERE frame=? AND number=?",
                                     (frame_id, job["output_attempt"])).fetchone()
                if current and json.loads(current["settings"]).get("local_provenance") == provenance:
                    self._read_reference(frame_id, {"path": job["output_path"], "sha256": digest}, max_bytes=MAX_LOCAL_PNG)
                    return {"frame_id": frame_id, "attempt": job["output_attempt"], "state": job["state"],
                            "output_hash": digest, "output_path": job["output_path"]}
            if job["state"] not in {"held", "queued", "waiting"} or job["cancel_requested"]:
                raise QueueError("frame is unavailable for local import; use the existing rework or retry flow if needed")
            if db.execute("SELECT 1 FROM attempts WHERE frame=? AND output_hash=?", (frame_id, digest)).fetchone():
                raise QueueError("these bytes were already archived; revised artwork needs a new digest")
            next_attempt = db.execute("SELECT COALESCE(MAX(number),0)+1 FROM attempts WHERE frame=?",
                                      (frame_id,)).fetchone()[0]
            claim = self._record_claim(db, job, next_attempt, settings, self.clock(), local_refs=references)
        try:
            values = self._write_attempt(claim, self._local_result(provenance), art.content)
            with self._tx() as db:
                state = self._complete(db, claim.frame, claim.number, values)
            return {"frame_id": frame_id, "attempt": claim.number, "state": state,
                    "output_hash": digest, "output_path": values["output_path"]}
        finally:
            os.close(claim.lock)

    def recover(self) -> int:
        """Reconcile interrupted workers without replaying a submitted edit."""
        count = 0
        with self._tx() as db:
            active = list(db.execute("""SELECT j.action_id, a.* FROM attempts a JOIN jobs j ON j.frame_id=a.frame
                WHERE a.state IN ('claimed','submitted','staging_local')"""))
            for row in active:
                frame, attempt = row["frame"], row["number"]
                lock = self._lock_attempt(frame, attempt)
                if lock is None:
                    continue
                try:
                    if row["state"] == "claimed":
                        result = {"state": "queued", "attempt_state": "unsubmitted", "charge": 0,
                                  "error": "worker_interrupted_before_submission"}
                    elif row["state"] == "staging_local":
                        result = self._recover_local(row)
                    else:
                        result = self._read_receipt(row)
                        if result is None:
                            result = {"state": "uncertain", "attempt_state": "uncertain",
                                      "error": "worker_interrupted_after_submission"}
                    self._complete(db, frame, attempt, result)
                    count += 1
                finally:
                    os.close(lock)
        return count

    def _recover_local(self, row):
        png, receipt = self._paths(row["frame"], row["action_id"], row["number"])
        settings = json.loads(row["settings"])
        provenance = settings["local_provenance"]
        if png.is_file():
            with png.open("rb") as file:
                content = file.read(MAX_LOCAL_PNG + 1)
            digest = _sha(content)
            if (len(content) <= MAX_LOCAL_PNG and digest == provenance["input_sha256"]
                    and _png_defect(content, settings["size"])[1] is None):
                values = self._local_result(provenance)
                values.update(output_path=str(png.relative_to(self.root)), output_hash=digest)
                if not receipt.exists():
                    self._write_receipt(receipt, row["client_request_id"], values)
                    return values
                if self._read_receipt(row) == {"client_request_id": row["client_request_id"], **values}:
                    return values
        return {"state": "queued", "attempt_state": "unsubmitted", "charge": 0,
                "error": "local_import_interrupted_before_verified_archive"}

    def _read_receipt(self, row):
        png, receipt = self._paths(row["frame"], row["action_id"], row["number"])
        try:
            result = _read_json(receipt)
            if result["client_request_id"] != row["client_request_id"]:
                return None
            if result["state"] not in {"generated", "failed"} or result["attempt_state"] not in {"complete", "complete_unpriced"}:
                return None
            if result["state"] == "generated" and not result.get("output_path"):
                return None
            if result.get("output_path"):
                if result["output_path"] != str(png.relative_to(self.root)) or _sha(png.read_bytes()) != result["output_hash"]:
                    return None
        except (OSError, ValueError, KeyError, TypeError):
            return None
        return result

    def cancel(self, frame_id: str | None = None) -> int:
        """Stop dispatch for selected unfinished frames and preserve submitted attempts."""
        with self._tx() as db:
            if frame_id is not None and not db.execute("SELECT 1 FROM jobs WHERE frame_id=?", (frame_id,)).fetchone():
                raise QueueError(f"unknown frame: {frame_id}")
            candidates = list(db.execute("""SELECT frame_id,state FROM jobs
                WHERE state IN ('held','queued','waiting','rework','processing','uncertain')
                AND cancel_requested=0 AND (? IS NULL OR frame_id=?)""", (frame_id, frame_id)))
            for row in candidates:
                frame, state = row["frame_id"], row["state"]
                target = state if state in {"processing", "uncertain"} else "cancelled"
                db.execute("UPDATE jobs SET state=?, cancel_requested=1 WHERE frame_id=?", (target, frame))
                self._event(db, frame, "cancel_requested", {"previous": state})
        return len(candidates)

    def resolve(self, frame_id: str, charged_usd: str, note: str, *, retry=False) -> dict:
        """Record externally reconciled billing and optionally make another request possible."""
        charge = _amount(charged_usd, "verified charge")
        if not note.strip():
            raise QueueError("billing evidence note is required")
        settings = self._settings()
        with self._tx() as db:
            last = db.execute("""SELECT a.state,a.number,j.cancel_requested,j.state AS job_state
                FROM attempts a JOIN jobs j ON j.frame_id=a.frame
                WHERE a.frame=? AND a.state IN ('uncertain','complete_unpriced') ORDER BY number DESC LIMIT 1""",
                              (frame_id,)).fetchone()
            if last is None:
                raise QueueError("no unresolved billing for this frame")
            if retry and (last["state"] != "uncertain" or last["job_state"] != "uncertain" or last["cancel_requested"]):
                raise QueueError("only a non-cancelled uncertain job can be explicitly retried")
            submissions = db.execute(
                "SELECT COUNT(submitted_at) FROM attempts WHERE frame=?", (frame_id,)).fetchone()[0]
            if retry and submissions >= settings["max_submissions_per_frame"]:
                raise QueueError("submission limit reached")
            db.execute("UPDATE attempts SET state='reconciled',charge=? WHERE frame=? AND number=?",
                       (charge, frame_id, last["number"]))
            if last["job_state"] == "uncertain":
                target = "queued" if retry else "cancelled" if last["cancel_requested"] else "failed"
                db.execute("UPDATE jobs SET state=?, next_at=0 WHERE frame_id=?", (target, frame_id))
            self._event(db, frame_id, "billing_reconciled",
                        {"attempt": last["number"], "charge_nano_usd": charge, "note": note, "retry": retry})
        return self.snapshot()

    def retry(self, frame_id: str, reason: str) -> dict:
        """Explicitly restart a cancelled or failed frame with reconciled billing."""
        if not reason.strip() or len(reason) > 900:
            raise QueueError("retry requires a short reason")
        limit = None if self._local_only() else self._settings()["max_submissions_per_frame"]
        with self._tx() as db:
            row = db.execute("SELECT state FROM jobs WHERE frame_id=?", (frame_id,)).fetchone()
            if not row or row["state"] not in {"failed", "cancelled"}:
                raise QueueError("only a failed or cancelled job may be restarted")
            if db.execute("SELECT 1 FROM attempts WHERE frame=? AND state IN ('uncertain','complete_unpriced')",
                          (frame_id,)).fetchone():
                raise QueueError("reconcile billing before restarting this frame")
            submissions = db.execute(
                "SELECT COUNT(submitted_at) FROM attempts WHERE frame=?", (frame_id,)).fetchone()[0]
            if limit is not None and submissions >= limit:
                raise QueueError("submission limit reached")
            db.execute("UPDATE jobs SET state='queued', cancel_requested=0 WHERE frame_id=?", (frame_id,))
            self._event(db, frame_id, "retry_queued", {"note": reason, "previous": row["state"]})
        return self.snapshot()

    def _verify_output(self, db, frame_id, expected, states, idempotent=()):
        row = db.execute("SELECT * FROM jobs WHERE frame_id=?", (frame_id,)).fetchone()
        if not row or row["state"] not in (*states, *idempotent) or not expected or row["output_hash"] != expected:
            raise QueueError("frame state or output digest changed")
        record = self._read_reference(frame_id, {"path": row["output_path"], "sha256": expected}, max_bytes=MAX_LOCAL_PNG)
        authenticity = db.execute("SELECT references_json FROM attempts WHERE frame=? AND number=?",
                                  (frame_id, row["output_attempt"])).fetchone()
        return row, record, json.loads(authenticity["references_json"])

    def _invalidate_dependents(self, db, frame_id) -> None:
        descendants = db.execute("""WITH RECURSIVE descendants(id) AS (
            SELECT frame FROM dependencies WHERE dependency=?
            UNION SELECT d.frame FROM dependencies d JOIN descendants s ON d.dependency=s.id
        ) SELECT j.frame_id FROM jobs j JOIN descendants d ON d.id=j.frame_id WHERE j.state='approved'""",
                                 (frame_id,))
        for row in list(descendants):
            db.execute("UPDATE jobs SET state='generated' WHERE frame_id=?", (row["frame_id"],))
            self._event(db, row["frame_id"], "approval_invalidated", {"ancestor": frame_id})

    def review(self, frame_id: str, decision: str, note: str, *, expected_output_sha256: str) -> dict:
        targets = {"approve": "approved", "rework": "rework", "reject": "rejected"}
        if decision not in targets or not note.strip() or len(note) > 900:
            raise QueueError("review requires a valid decision and a short note")
        target = targets[decision]
        with self._tx() as db:
            row, _, provenance = self._verify_output(db, frame_id, expected_output_sha256, QA_STATES, (target,))
            if row["state"] != target:
                if decision == "approve":
                    source = {role: ref.sha256 for role, ref in self._base_references(max_bytes=MAX_LOCAL_PNG).items()}
                    parents = self._available_parents(db, frame_id)
                    source.update({item["frame_id"]: item["output_hash"] for item in parents if item["state"] == "approved"})
                    if any(source.get(ref["role"]) != ref["sha256"] for ref in provenance):
                        raise QueueError("reviewed output used an outdated or unapproved reference")
                else:
                    self._invalidate_dependents(db, frame_id)
                db.execute("UPDATE jobs SET state=?, rework_note=? WHERE frame_id=?",
                           (target, note if decision == "rework" else None, frame_id))
                self._event(db, frame_id, f"review_{decision}", {"note": note, "output_hash": expected_output_sha256})
        return self.snapshot()

    def rework(self, frame_id: str, defect: str, *, expected_output_sha256: str) -> dict:
        if not defect.strip() or len(defect) > 900:
            raise QueueError("rework requires a short defect description")
        limit = None if self._local_only() else self._settings()["max_submissions_per_frame"]
        with self._tx() as db:
            row, _, _ = self._verify_output(db, frame_id, expected_output_sha256, (*QA_STATES, "rework"), ("queued",))
            if row["state"] == "queued":
                if row["rework_note"] != defect:
                    raise QueueError("another rework is already queued for this frame")
                return self._snapshot(db)
            submissions = db.execute(
                "SELECT COUNT(submitted_at) FROM attempts WHERE frame=?", (frame_id,)).fetchone()[0]
            if limit is not None and submissions >= limit:
                raise QueueError("submission limit reached")
            self._invalidate_dependents(db, frame_id)
            db.execute("UPDATE jobs SET state='queued', next_at=0, rework_note=? WHERE frame_id=?", (defect, frame_id))
            self._event(db, frame_id, "rework_queued", {"note": defect, "output_hash": expected_output_sha256})
        return self.snapshot()

    def _snapshot(self, db):
        jobs, attempts, events = [], [], []
        day, window = _billing_day(self.clock())
        for row in db.execute("SELECT * FROM jobs ORDER BY ordinal"):
            job = json.loads(row["plan"])
            job.update({key: row[key] for key in ("state", "output_path", "output_hash", "output_attempt", "next_at", "rework_note")})
            job["cancel_requested"] = bool(row["cancel_requested"])
            jobs.append(job)
        for row in db.execute("SELECT * FROM attempts ORDER BY started_at, frame, number"):
            attempt = dict(row)
            attempt["frame_id"] = attempt.pop("frame")
            attempt["references"] = json.loads(attempt.pop("references_json") or "null")
            for field in ("settings", "usage"):
                attempt[field] = json.loads(attempt[field] or "null")
            attempt["reserve_nano_usd"] = attempt.pop("reserve")
            attempt["charge_nano_usd"] = attempt.pop("charge")
            attempt["origin"] = attempt["settings"].get("origin", "api")
            dispatch_ts = attempt["submitted_at"] if attempt["submitted_at"] is not None else attempt["started_at"]
            attempt["billing_day"] = None if attempt["origin"] == "local" else _billing_day(dispatch_ts)[0]
            attempts.append(attempt)
        for row in db.execute("SELECT * FROM events ORDER BY sequence"):
            event = dict(row)
            event["frame_id"] = event.pop("frame")
            event["detail"] = json.loads(event["detail"] or "null")
            events.append(event)
        return {"version": 1, "jobs": jobs, "attempts": attempts, "events": events,
                "counts": dict(Counter(job["state"] for job in jobs)),
                "local_completed_attempts": sum(attempt["origin"] == "local" and attempt["state"] == "complete"
                                                for attempt in attempts),
                "billing": {
                    "api_submissions": sum(attempt["submitted_at"] is not None for attempt in attempts),
                    "reported_cost_nano_usd": sum(attempt["charge_nano_usd"] or 0 for attempt in attempts),
                    "budget_committed_nano_usd": self._balance(db),
                    "daily_budget_day": day,
                    "daily_budget_timezone": BILLING_TIMEZONE.key,
                    "daily_budget_committed_nano_usd": self._balance(db, window=window),
                }}

    def snapshot(self) -> dict:
        with self._tx() as db:
            return self._snapshot(db)

    def frame_state(self, frame_id: str) -> str:
        with self._tx() as db:
            row = db.execute("SELECT state FROM jobs WHERE frame_id=?", (frame_id,)).fetchone()
            if row is None:
                raise QueueError(f"unknown frame: {frame_id}")
            return row["state"]

    def export(self) -> Path:
        with self._tx() as db:
            state = self._snapshot(db)
            rows = [{"record": "summary", **{key: state[key] for key in ("version", "counts", "billing", "local_completed_attempts")}}]
            for key, kind in (("jobs", "job"), ("attempts", "attempt"), ("events", "event")):
                rows.extend({"record": kind, **item} for item in state[key])
            path = self.root / LEDGER
            _atomic_write(path, ("\n".join(map(_json, rows)) + "\n").encode())
        return path
