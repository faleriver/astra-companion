"""Serve the factory review workbench on the local machine."""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from PIL import Image

from .quality import REVIEW_CHECKS, UNKNOWN, Quality, inside, load_plan, sha256

DECISIONS = ("PASS", "REWORK", "REJECT")
EXPECTED_CHECKS = {check for group in REVIEW_CHECKS.values() for check in group}
SYNCHRONIZED_STATES = {
    "PASS": {"approved"},
    "REWORK": {"rework"},
    "REJECT": {"rejected"},
    "REQUEUE": {"waiting", "queued", "processing"},
}


DRAFT_IDS = (
    "HEART_001", "ARMS_CROSSED_001", "WALK_001", "JUMP_LAND_001", "DANCE_001", "WINGS_001",
)
DRAFT_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,71}$")
BYTE_RANGE = re.compile(r"bytes=([0-9]{0,18})-([0-9]{0,18})\Z")


def draft_sequence(version: Path, manifest: dict) -> tuple[list[dict], dict]:
    """Resolve the declared exposures of a local preview to its registered PNGs."""
    exposures = manifest.get("exposures")
    frames = manifest.get("frames")
    anchors = manifest.get("reference_frames", [])
    if not isinstance(exposures, list) or not isinstance(frames, list) or not isinstance(anchors, list):
        return [], {}
    records = {}
    for row in frames + anchors:
        if not isinstance(row, dict):
            return [], {}
        name, digest = row.get("registered_path"), row.get("registered_sha256")
        if not isinstance(name, str) or not re.fullmatch(r"registered/[A-Za-z0-9_-]+\.png", name):
            return [], {}
        if not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest):
            return [], {}
        try:
            target = inside(version, name)
        except ValueError:
            return [], {}
        if not target.is_file():
            return [], {}
        records[name] = target, digest
    timeline, media = [], {}
    for index, row in enumerate(exposures):
        if not isinstance(row, dict) or row.get("frame_index") != index:
            return [], {}
        displayed = row.get("displayed_file")
        if displayed is not None:
            if not isinstance(displayed, str) or displayed not in records:
                return [], {}
            media[str(index)] = records[displayed]
        timeline.append({
            "index": index,
            "frame_id": row.get("timeline_frame_id"),
            "phase": row.get("phase"),
            "displayed_frame_id": row.get("displayed_frame_id"),
            "source_kind": row.get("source_kind"),
            "drawing": row.get("independent_key_drawing") is True,
            "has_png": displayed is not None,
        })
    return timeline, media


def collect_drafts(root: Path) -> dict:
    drafts_dir = root / "drafts"
    if drafts_dir.is_symlink():
        return {}
    found = {}
    for action_id in DRAFT_IDS:
        action_dir = drafts_dir / action_id
        if not action_dir.is_dir() or action_dir.is_symlink():
            continue
        versions = sorted((
            item for item in action_dir.iterdir()
            if item.is_dir() and not item.is_symlink() and DRAFT_NAME.fullmatch(item.name)
        ), key=lambda item: (item.name.startswith("builtin-"), item.name), reverse=True) + [action_dir]
        for version in versions:
            manifest = version / "manifest.json"
            try:
                if manifest.is_symlink() or not 0 < manifest.stat().st_size <= 6 * 1024 * 1024:
                    continue
                source = json.loads(manifest.read_text(encoding="utf-8"))
                if not isinstance(source, dict) or source.get("action_id") != action_id:
                    continue
                preview = source.get("preview") or source.get("video") or {}
                if not isinstance(preview, dict):
                    continue
                media = preview.get("file") or preview.get("path")
                if not isinstance(media, str):
                    continue
                movie = inside(version, media)
                if movie.suffix.lower() != ".mp4" or not movie.is_file():
                    continue
                contact_name = preview.get("contact_sheet")
                sheet_names = [contact_name] if isinstance(contact_name, str) else []
                sheet_names += ["contact-sheet.png", "contact-sheet.jpg", "contact-sheet.jpeg"]
                sheet = next(
                    (item for name in sheet_names if (item := inside(version, name)).is_file()
                     and item.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}),
                    None,
                )
                if sheet is None:
                    continue
                slug = action_id if version == action_dir else f"{action_id}--{version.name}"
                frames = source.get("frames")
                exposures = source.get("exposure_count") or source.get("frame_count")
                if type(exposures) is not int:
                    raw_exposures = source.get("exposures")
                    exposures = len(raw_exposures) if isinstance(raw_exposures, list) else raw_exposures
                unique = source.get("unique_rgba_frames") or source.get("distinct_full_rgba_drawings")
                if type(exposures) is not int and isinstance(frames, list):
                    exposures = len(frames)
                fps = source.get("fps")
                timeline, frame_media = draft_sequence(version, source)
                found[slug] = {
                    "info": {
                        "id": slug, "action_id": action_id,
                        "version": version.name if version != action_dir else None,
                        "exposure_count": exposures if type(exposures) is int and exposures > 0 else None,
                        "unique_rgba_frames": unique if type(unique) is int and unique > 0 else None,
                        "fps": fps if type(fps) is int and fps > 0 else None,
                        "has_timeline": bool(timeline),
                    },
                    "media": {"video": movie, "contact": sheet, "manifest": manifest},
                    "timeline": timeline,
                    "frame_media": frame_media,
                }
            except (OSError, ValueError, TypeError):
                continue
    return found


class ReviewError(Exception):
    pass


class Review:
    def __init__(self, root: Path, queue=None):
        self.root = root.resolve()
        self.plan = {row["frame_id"]: row for row in load_plan(self.root)}
        if queue is None:
            from .queue import Queue

            queue = Queue(self.root)
            queue.initialize()
        self.queue = queue
        self.quality = Quality(root)
        self.db_path = self.root / "qa/reviews.sqlite3"
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self._jobs_cache: tuple[float, dict] = (0, {})
        self._pending_previews: dict[str, threading.Lock] = {}
        self._drafts_cache: tuple[float, dict] = (0, {})
        with self._db() as db:
            db.execute("PRAGMA journal_mode = WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    frame_id TEXT NOT NULL,
                    output_hash TEXT NOT NULL,
                    output_path TEXT NOT NULL,
                    decision TEXT NOT NULL,
                    note TEXT NOT NULL,
                    checks TEXT NOT NULL,
                    quality TEXT NOT NULL,
                    recorded_at TEXT NOT NULL,
                    sync_state TEXT NOT NULL,
                    sync_error TEXT
                );
                CREATE INDEX IF NOT EXISTS review_frames ON events(frame_id, id);
                CREATE UNIQUE INDEX IF NOT EXISTS pending_review
                    ON events(frame_id, output_hash) WHERE sync_state = 'PENDING';
            """)

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.db_path, timeout=8)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def _jobs(self, *, cached=False) -> dict:
        with self.lock:
            now = time.monotonic()
            if cached and now - self._jobs_cache[0] < 1.0:
                return self._jobs_cache[1]
            ledger = {row["frame_id"]: row for row in self.queue.snapshot()["jobs"]}
            result = {key: plan | ledger.get(key, {"state": "held"}) for key, plan in self.plan.items()}
            self._jobs_cache = now, result
            return result

    @staticmethod
    def _to_event(row) -> dict:
        value = dict(row)
        value["checks"] = json.loads(value["checks"])
        value["quality"] = json.loads(value["quality"])
        return value

    def _reconcile(self, jobs: dict) -> None:
        with self._db() as db:
            for row in db.execute("SELECT * FROM events WHERE sync_state = 'PENDING'").fetchall():
                current = jobs.get(row["frame_id"], {})
                if current.get("output_hash") != row["output_hash"]:
                    continue
                if current.get("state") in SYNCHRONIZED_STATES[row["decision"]]:
                    db.execute("UPDATE events SET sync_state = 'SYNCED' WHERE id = ?", (row["id"],))

    def _review_index(self, jobs: dict) -> dict:
        self._reconcile(jobs)
        results = {}
        with self._db() as db:
            current = db.execute("""
                SELECT frame_id, output_hash, decision, id FROM events
                WHERE sync_state = 'SYNCED' AND decision IN ('PASS','REWORK','REJECT')
                ORDER BY id
            """)
            for row in current:
                job = jobs.get(row["frame_id"], {})
                if (
                    job.get("output_hash") == row["output_hash"]
                    and (row["decision"] != "PASS" or job["state"] == "approved")
                ):
                    results[row["frame_id"]] = dict(row)
        return results

    def overview(self) -> dict:
        with self.lock:
            jobs = self._jobs()
            reviews = self._review_index(jobs)
            self.quality.refresh_source()
            actions: dict = {}
            for row in jobs.values():
                frame_id = row["frame_id"]
                event = reviews.get(frame_id, {})
                action = actions.setdefault(row["action_id"], {
                    "action_id": row["action_id"], "fps": row["fps"], "frames": [],
                })
                action["frames"].append({
                    "frame_id": frame_id, "index": row["frame_index"], "role": row["role"],
                    "phase": row["pose_phase"], "queue_state": row["state"],
                    "visual_status": event.get("decision", UNKNOWN),
                    "output_hash": row.get("output_hash"),
                    "available": bool(row.get("output_path") and row.get("output_hash")),
                })
            for action in actions.values():
                action["frames"].sort(key=lambda frame: frame["index"])
            return {
                "actions": list(actions.values()),
                "frame_count": len(jobs),
                "canvas": self.quality.settings["canvas"],
                "review_groups": REVIEW_CHECKS,
                "source_size": self.quality.source.report["size"],
                "source_crop_regions": self.quality.source.report["crop_regions"],
                "source_issues": self.quality.source.report["issues"],
                "has_master_review": (self.root / "00_IDENTITY/MASTER_REVIEW.html").is_file(),
            }

    def detail(self, frame_id: str) -> dict:
        with self.lock:
            jobs = self._jobs()
            if frame_id not in jobs:
                raise ReviewError("未知帧编号")
            self._reconcile(jobs)
            row = jobs[frame_id]
            quality, = self.quality.inspect(list(jobs.values()), {frame_id})
            with self._db() as db:
                events = [
                    self._to_event(event)
                    for event in db.execute(
                        "SELECT * FROM events WHERE frame_id = ? ORDER BY id DESC", (frame_id,)
                    )
                ]
            return {"job": row, "quality": quality, "events": events}

    def _apply(self, event: dict) -> None:
        frame_id = event["frame_id"]
        decision = event["decision"]
        note = event["note"]
        digest = event["output_hash"]
        try:
            if decision == "REQUEUE":
                self.queue.rework(frame_id, note, expected_output_sha256=digest)
            else:
                queue_decision = {"PASS": "approve", "REWORK": "rework", "REJECT": "reject"}
                self.queue.review(
                    frame_id, queue_decision[decision], note, expected_output_sha256=digest,
                )
        except (RuntimeError, ValueError, KeyError) as error:
            with self._db() as db:
                db.execute(
                    "UPDATE events SET sync_state = 'FAILED', sync_error = ? WHERE id = ?",
                    (str(error), event["id"]),
                )
            raise ReviewError(f"队列拒绝操作。{error}") from error
        with self._db() as db:
            db.execute("UPDATE events SET sync_state = 'SYNCED' WHERE id = ?", (event["id"],))
        self._jobs_cache = 0, {}

    def submit(self, request: dict, *, requeue=False) -> dict:
        frame_id = request.get("frame_id")
        digest = request.get("output_hash")
        if not isinstance(frame_id, str) or not isinstance(digest, str) or len(digest) != 64:
            raise ReviewError("帧编号或图像哈希无效")
        decision = "REQUEUE" if requeue else request.get("decision")
        if not isinstance(decision, str) or decision not in (*DECISIONS, "REQUEUE"):
            raise ReviewError("请选择审核状态")
        if decision == "REQUEUE" and not requeue:
            raise ReviewError("请通过返修入口提交")
        note = request.get("note", "")
        if not isinstance(note, str) or len(note) > 900:
            raise ReviewError("缺陷说明最多 900 字")
        note = note.strip()
        checks = request.get("checks", [])
        if not isinstance(checks, list) or any(
            not isinstance(item, str) or item not in EXPECTED_CHECKS for item in checks
        ):
            raise ReviewError("审核检查项无效")
        if decision == "PASS" and set(checks) != EXPECTED_CHECKS:
            raise ReviewError("通过前请逐项确认美术和时序检查")
        if decision in {"REWORK", "REJECT"} and not note:
            raise ReviewError("请写明可定位的缺陷")
        if decision == "PASS" and not note:
            note = "已逐项确认身份、结构、服饰及相邻帧连续性。"
        with self.lock:
            detail = self.detail(frame_id)
            row = detail["job"]
            quality = detail["quality"]
            if row.get("output_hash") != digest or not row.get("output_path"):
                raise ReviewError("输出已更新或尚未生成，请刷新")
            relevant = [event for event in detail["events"] if event["output_hash"] == digest]
            latest = next((event for event in relevant if event["sync_state"] == "SYNCED"), None)
            latest_id = latest["id"] if latest else None
            if request.get("last_event_id") != latest_id:
                raise ReviewError("已有更新的审核记录，请刷新")
            allowed = {"rework"} if requeue else {"generated", "approved"}
            if row["state"] not in allowed:
                raise ReviewError("此帧当前状态暂不能提交这一操作")
            pending_event = next(
                (event for event in relevant if event["sync_state"] == "PENDING"), None
            )
            if pending_event:
                if pending_event["decision"] != decision:
                    raise ReviewError("有一条审核等待同步，请先提交同样的决定")
                self._apply(pending_event)
                return self.detail(frame_id)
            if latest and latest["decision"] == "REJECT":
                raise ReviewError("该版本已拒收并归档")
            if requeue:
                if not latest or latest["decision"] != "REWORK" or row["state"] != "rework":
                    raise ReviewError("请先保存返修审核")
                note = latest["note"]
                checks = latest["checks"]
            if decision == "PASS":
                if quality["runtime_status"] != "PASS" or quality["source_identity_issues"]:
                    raise ReviewError("原画完整性和 Q5 技术检查通过后才能签署 PASS")
                if quality["output_hash"] != digest:
                    raise ReviewError("磁盘文件已改变，请重新核验")
            with self._db() as db:
                try:
                    cursor = db.execute("""
                        INSERT INTO events(
                            frame_id, output_hash, output_path, decision, note, checks,
                            quality, recorded_at, sync_state
                        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
                    """, (
                        frame_id, digest, row["output_path"], decision, note,
                        json.dumps(sorted(set(checks)), ensure_ascii=False),
                        json.dumps(quality, ensure_ascii=False),
                        datetime.now(timezone.utc).isoformat(),
                    ))
                except sqlite3.IntegrityError as error:
                    raise ReviewError("该帧已有审核在处理，请刷新") from error
                event = self._to_event(
                    db.execute("SELECT * FROM events WHERE id = ?", (cursor.lastrowid,)).fetchone()
                )
            self._apply(event)
            return self.detail(frame_id)

    def export(self) -> dict:
        with self.lock:
            jobs = self._jobs()
            reviews = self._review_index(jobs)
            inspections = self.quality.inspect(list(jobs.values()))
            status_counts = {state: 0 for state in (*DECISIONS, UNKNOWN)}
            all_rows = []
            for quality in inspections:
                frame_id = quality["frame_id"]
                job = jobs[frame_id]
                current_review = reviews.get(frame_id, {}).get("decision", UNKNOWN)
                if current_review == "PASS" and (
                    quality["runtime_status"] != "PASS" or quality["source_identity_issues"]
                    or job["state"] != "approved"
                ):
                    current_review = UNKNOWN
                status_counts[current_review] += 1
                manual = "PASS" if current_review == "PASS" else UNKNOWN
                all_rows.append({
                    "frame_id": frame_id, "action_id": job["action_id"],
                    "frame_index": job["frame_index"], "fps": job["fps"], "phase": job["pose_phase"],
                    "output_path": job.get("output_path"), "queue_state": job["state"],
                    "quality": quality, "visual_status": current_review,
                    "manual_assessment": {
                        "identity_status": manual, "anatomy_status": manual,
                        "costume_status": manual, "temporal_status": manual,
                        "approval_record_id": reviews.get(frame_id, {}).get("id") if manual == "PASS" else None,
                    },
                })
            with self._db() as db:
                events = [
                    self._to_event(event) for event in db.execute("SELECT * FROM events ORDER BY id")
                ]
            return {
                "recorded_at": datetime.now(timezone.utc).isoformat(),
                "planned_frames": len(jobs),
                "frames_with_outputs": sum(bool(row["output_path"]) for row in all_rows),
                "review_status_counts": status_counts,
                "frames": all_rows,
                "review_events": events,
            }

    def media(self, frame_id: str, digest: str, *, history=False) -> Path:
        if len(digest) != 64 or any(character not in "0123456789abcdef" for character in digest):
            raise ReviewError("哈希无效")
        if history:
            with self._db() as db:
                row = db.execute(
                    "SELECT output_path FROM events WHERE frame_id = ? AND output_hash = ? LIMIT 1",
                    (frame_id, digest),
                ).fetchone()
            value = row[0] if row else None
        else:
            row = self._jobs(cached=True).get(frame_id, {})
            value = row.get("output_path") if row.get("output_hash") == digest else None
        if not value:
            raise ReviewError("图像尚未生成")
        try:
            path = inside(self.root, value)
            if path.suffix.lower() != ".png" or not path.is_file():
                raise ReviewError("图像文件不可读")
            return path
        except (OSError, ValueError) as error:
            raise ReviewError("图像文件不可读") from error

    def preview(self, frame_id: str, digest: str) -> Path:
        source = self.media(frame_id, digest)
        target = self.root / "qa/preview-cache" / f"{digest}.webp"
        if target.is_file():
            return target
        with self.lock:
            lock = self._pending_previews.setdefault(digest, threading.Lock())
        with lock:
            if target.is_file():
                return target
            if sha256(source) != digest:
                raise ReviewError("图像文件哈希不符")
            target.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=target.parent, suffix=".webp", delete=False) as file:
                temporary = Path(file.name)
            try:
                with Image.open(source, formats=["PNG"]) as image:
                    canvas = self.quality.settings["canvas"]
                    if image.size != (canvas["width"], canvas["height"]) or image.mode != "RGBA":
                        raise ReviewError("画布或像素格式不合规")
                    image.thumbnail((720, 1080), Image.Resampling.BILINEAR)
                    image.save(temporary, "WEBP", quality=85, method=0)
                os.replace(temporary, target)
            finally:
                temporary.unlink(missing_ok=True)
        return target


    def drafts(self) -> dict:
        with self.lock:
            now = time.monotonic()
            if now - self._drafts_cache[0] < 2.0:
                return self._drafts_cache[1]
            result = collect_drafts(self.root)
            self._drafts_cache = now, result
            return result

    def prepare_previews(self) -> int:
        count = 0
        for row in self._jobs().values():
            if row.get("output_hash") and row.get("output_path"):
                try:
                    self.preview(row["frame_id"], row["output_hash"])
                except (ReviewError, OSError, ValueError):
                    continue
                count += 1
        return count


class Handler(BaseHTTPRequestHandler):
    server_version = "AstraReview"
    protocol_version = "HTTP/1.1"

    @property
    def review(self) -> Review:
        return self.server.review

    def _response(self, code: int, size: int, mime: str, *,
                  cache=False, filename=None, master_page=False, ranges=None) -> None:
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "private, max-age=86400, immutable" if cache else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if ranges is not None:
            self.send_header("Accept-Ranges", "bytes")
            if ranges:
                self.send_header("Content-Range", ranges)
        style_sources = "'self' 'unsafe-inline'" if master_page else "'self'"
        self.send_header(
            "Content-Security-Policy",
            f"default-src 'self'; script-src 'self'; style-src {style_sources}; img-src 'self'; "
            "object-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
        )
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.end_headers()

    def _json(self, result: dict, *, code=200, filename=None) -> None:
        data = json.dumps(result, ensure_ascii=False).encode()
        self._response(code, len(data), "application/json; charset=utf-8", filename=filename)
        self.wfile.write(data)

    def _file(self, path: Path, *, cache=False, master_page=False) -> None:
        with path.open("rb") as stream:
            self._response(
                200, os.fstat(stream.fileno()).st_size,
                mimetypes.guess_type(path.name)[0] or "application/octet-stream",
                cache=cache, master_page=master_page,
            )
            shutil.copyfileobj(stream, self.wfile)


    def _video(self, path: Path) -> None:
        with path.open("rb") as stream:
            total = os.fstat(stream.fileno()).st_size
            header = self.headers.get("Range")
            if header is None:
                self._response(200, total, "video/mp4", ranges="")
                shutil.copyfileobj(stream, self.wfile)
                return
            requested = BYTE_RANGE.fullmatch(header)
            start, end = requested.groups() if requested else ("", "")
            if start:
                first, last = int(start), min(total - 1, int(end) if end else total - 1)
            elif end:
                first, last = max(0, total - int(end)), total - 1
            else:
                first, last = total, total - 1
            if first > last:
                self._response(416, 0, "video/mp4", ranges=f"bytes */{total}")
                return
            length = last - first + 1
            self._response(206, length, "video/mp4", ranges=f"bytes {first}-{last}/{total}")
            stream.seek(first)
            while length:
                data = stream.read(min(length, 64 * 1024))
                if not data:
                    break
                self.wfile.write(data)
                length -= len(data)

    def _host_allowed(self) -> bool:
        return self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"

    def do_GET(self):  # noqa: N802
        if not self._host_allowed():
            self._json({"error": "无效本地地址"}, code=403)
            return
        path = unquote(urlsplit(self.path).path)
        route = path.strip("/").split("/")
        try:
            static = {
                "/": "index.html", "/review.js": "review.js", "/review.css": "review.css",
                "/drafts/": "drafts.html", "/drafts.js": "drafts.js",
            }
            if path in static:
                self._file(self.review.root / "web" / static[path])
            elif path == "/api/drafts":
                self._json({"drafts": [item["info"] for item in self.review.drafts().values()]})
            elif len(route) == 3 and route[:2] == ["api", "drafts"]:
                draft = self.review.drafts().get(route[2])
                if not draft or not draft["timeline"]:
                    raise ReviewError("没有该离线逐帧时间轴")
                self._json({"timeline": draft["timeline"]})
            elif len(route) == 4 and route[:2] == ["drafts", "frame"]:
                frame = self.review.drafts().get(route[2], {}).get("frame_media", {}).get(route[3])
                if frame is None or sha256(frame[0]) != frame[1]:
                    raise ReviewError("没有该离线帧，或文件哈希已变化")
                self._file(frame[0])
            elif len(route) == 4 and route[:2] == ["drafts", "media"]:
                resource = self.review.drafts().get(route[2], {}).get("media", {}).get(route[3])
                if resource is None:
                    raise ReviewError("没有该离线试片资源")
                if route[3] == "video":
                    self._video(resource)
                else:
                    self._file(resource)
            elif path == "/api/overview":
                self._json(self.review.overview())
            elif len(route) == 3 and route[:2] == ["api", "frame"]:
                self._json(self.review.detail(route[2]))
            elif path == "/api/export":
                self._json(self.review.export(), filename="astra-frame-qa.json")
            elif path.startswith("/masters/"):
                name = path.removeprefix("/masters/") or "MASTER_REVIEW.html"
                identity_dir = self.review.root / "00_IDENTITY"
                resource = inside(identity_dir, name)
                master_page = name == "MASTER_REVIEW.html"
                if not master_page and resource.suffix.lower() not in {
                    ".png", ".jpg", ".jpeg", ".webp", ".css", ".json", ".md", ".txt",
                }:
                    raise ReviewError("没有该母版审核资源")
                self._file(resource, master_page=master_page)
            elif path == "/media/source":
                self._file(self.review.quality.source_path)
            elif len(route) == 4 and route[0] == "media":
                scope, frame_id, digest = route[1:]
                if scope == "preview":
                    self._file(self.review.preview(frame_id, digest), cache=True)
                elif scope in {"frame", "history"}:
                    self._file(self.review.media(frame_id, digest, history=scope == "history"), cache=True)
                else:
                    raise ReviewError("没有该入口")
            else:
                raise ReviewError("没有该入口")
        except (ReviewError, OSError, ValueError) as error:
            if isinstance(error, (BrokenPipeError, ConnectionResetError)):
                return
            self._json({"error": str(error)}, code=404)

    def do_POST(self):  # noqa: N802
        allowed_origin = f"http://127.0.0.1:{self.server.server_port}"
        if (
            not self._host_allowed() or self.headers.get("Origin") != allowed_origin
            or self.headers.get("Content-Type") != "application/json"
        ):
            self.close_connection = True
            self._json({"error": "仅允许审核工作台提交本地操作"}, code=403)
            return
        path = urlsplit(self.path).path
        try:
            if path not in {"/api/review", "/api/requeue"}:
                raise ReviewError("没有该入口")
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 24_000:
                self.close_connection = True
                raise ReviewError("请求长度无效")
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ReviewError("请求必须是 JSON 对象")
            self._json(self.review.submit(data, requeue=path == "/api/requeue"))
        except (ReviewError, ValueError, UnicodeError) as error:
            self._json({"error": str(error)}, code=409)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--prepare-previews", action="store_true")
    args = parser.parse_args()
    review = Review(args.root)
    if args.prepare_previews:
        print(f"预览缓存可用帧 {review.prepare_previews()}")
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.review = review
        print(f"Astra 帧审核 http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            return


if __name__ == "__main__":
    main()
