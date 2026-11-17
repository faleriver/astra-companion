"""Assemble an auditable delivery using only verified outputs from the frame factory."""
from __future__ import annotations

import argparse
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

from PIL import Image, ImageDraw

from .quality import load_plan
from .review import Review

PACKAGE = "ASTRA_EXTREME_BATCH01"
REPORT = "FINAL_REPORT.md"
CHECKSUMS = Path("12_HASHES/SHA256SUMS.txt")
SOURCE_AUDIT = Path("00_IDENTITY/SOURCE_AUDIT.json")
ATTEMPT_FILE = re.compile(r"attempt-[0-9]{4,}\.png\Z")
SAFE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}\Z")
DIRECTORIES = (
    "00_IDENTITY", "01_MOTION_DESIGN", "08_EDITABLE_SOURCE", "09_CONTACT_SHEETS",
    "10_QA", "11_MANIFEST", "12_HASHES", "13_RUNTIME_PREVIEW",
)


class ExportError(ValueError):
    pass


def _json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def _read(path: Path):
    with path.open(encoding="utf-8") as file:
        return json.load(file)


def _lines(path: Path, data) -> None:
    with path.open("w", encoding="utf-8") as file:
        for item in data:
            file.write(json.dumps(item, ensure_ascii=False, allow_nan=False) + "\n")


def _hash(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _within(root: Path, relative: str) -> Path:
    alias = Path(relative)
    path = (root / alias).resolve(strict=True)
    if alias.is_absolute() or ".." in alias.parts or not path.is_relative_to(root) or not path.is_file():
        raise ExportError(f"invalid source path: {relative}")
    return path


def _copy_verified(src: Path, dest: Path, expected: str) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    try:
        with src.open("rb") as source, dest.open("xb") as target:
            while block := source.read(1024 * 1024):
                digest.update(block)
                target.write(block)
        if digest.hexdigest() != expected:
            raise ExportError(f"digest does not match verified version: {src.name}")
    except BaseException:
        dest.unlink(missing_ok=True)
        raise


def _capture_identity(root: Path, stage: Path) -> dict:
    identity = root / "00_IDENTITY"
    for file in sorted(identity.rglob("*")):
        if file.is_symlink():
            raise ExportError(f"unexpected symlink in identity files: {file.relative_to(root)}")
        if file.is_file() and not file.is_relative_to(identity / "source"):
            _copy_candidate(file, stage / file.relative_to(root))
    audit = _read(stage / SOURCE_AUDIT)
    lock = _read(stage / "00_IDENTITY/IDENTITY_LOCK.json")
    approval = _read(stage / "00_IDENTITY/APPROVAL.json")
    canonical = lock["canonical_source"]
    files = {record["path"]: record for record in audit["files"].values()}
    if canonical["path"] not in files or files[canonical["path"]]["sha256"] != canonical["sha256"]:
        raise ExportError("source audit differs from canonical identity lock")
    records = []
    for relative, record in files.items():
        src = _within(root, relative)
        if not src.is_relative_to(identity / "source"):
            raise ExportError(f"audited identity source must be inside source/: {relative}")
        dest = stage / "08_EDITABLE_SOURCE" / src.name if src.suffix in {".ora", ".psd"} else stage / relative
        _copy_verified(src, dest, record["sha256"])
        records.append({
            "source": relative, "sha256": record["sha256"], "package_path": str(dest.relative_to(stage)),
            "scope": "provided_editable_identity_source" if src.suffix in {".ora", ".psd"} else "canonical_artwork",
        })
    if approval["approved"]:
        masters = approval["masters"]
        if len(masters) != 2 or {master["role"] for master in masters} != {"MASTER_00", "MASTER_01"}:
            raise ExportError("identity approval must identify both masters")
        for master in masters:
            candidate = (stage / master["path"]).resolve()
            if not candidate.is_relative_to(stage / "00_IDENTITY") or _hash(candidate) != master["sha256"]:
                raise ExportError(f"approved identity master did not copy with its recorded hash: {master['role']}")
    _json(stage / "08_EDITABLE_SOURCE/SOURCES.json", {
        "originals": records, "completed_action_source_projects": 0,
        "说明": "这里是用户提供的原画分层源。动作绘制工程归档待制作和验收。另见 00_IDENTITY 内的母版候选工程。",
    })
    source_readme = stage / "00_IDENTITY/source/README.md"
    source_readme.write_text("# 身份原画\n\nPSD 与 ORA 原件及哈希见 [分层源清单](../../08_EDITABLE_SOURCE/SOURCES.json)。\n",
                             encoding="utf-8")
    return {
        "canonical_sha256": canonical["sha256"],
        "masters_approved": approval["approved"],
        "visual_direction_confirmed": approval.get("visual_direction_confirmed", False),
    }


def _copy_candidate(source: Path, target: Path):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)


def _validate_layout(root: Path, planned: list[dict]) -> list[tuple[dict, list[dict]]]:
    actions = _read(root / "motion_design/actions.json")["actions"]
    identifiers = {action["id"] for action in actions}
    if (len(identifiers) != len(actions) or {frame["action_id"] for frame in planned} != identifiers
            or len({frame["frame_id"] for frame in planned}) != len(planned)):
        raise ExportError("motion design and frame plan disagree")
    groups = []
    used = set(DIRECTORIES)
    for action in actions:
        identifier, directory = action["id"], action["delivery_dir"]
        if not SAFE_ID.fullmatch(identifier) or not SAFE_ID.fullmatch(directory) or directory in used:
            raise ExportError(f"invalid action delivery directory: {directory}")
        used.add(directory)
        designs = sorted([frame for frame in planned if frame["action_id"] == identifier],
                         key=lambda frame: frame["frame_index"])
        if (list(range(action["frame_count"])) != [d["frame_index"] for d in designs]
                or any(frame["fps"] != 24 or frame["role"] not in {"key", "breakdown", "inbetween"}
                       or not SAFE_ID.fullmatch(frame["frame_id"]) for frame in designs)):
            raise ExportError(f"action {identifier} lacks a complete contiguous 24 FPS plan")
        groups.append((action, designs))
    return groups


def _latest_review(quality: dict) -> dict:
    latest = {}
    for event in sorted(quality["review_events"], key=lambda event: event["id"]):
        if event["sync_state"] == "SYNCED" and event["decision"] in {"PASS", "REJECT", "REWORK"}:
            latest[event["frame_id"], event["output_hash"]] = event
    return latest


def _frame_source(root: Path, frame: dict, review: dict, queue: dict, evidence: dict, attempt: dict) -> Path:
    checks = review["quality"]
    if (review["visual_status"] != "PASS" or review["queue_state"] != "approved"
            or queue.get("state") != "approved" or checks["runtime_status"] != "PASS"
            or checks["alpha_verified"] is not True or checks["source_identity_issues"]):
        raise ExportError("frame lacks current visual approval and technical clearance")
    path, digest = queue.get("output_path"), queue.get("output_hash")
    attempt_number = queue.get("output_attempt")
    if (not path or not digest or path != review["output_path"] or digest != checks["output_hash"]
            or type(attempt_number) is not int or attempt_number < 1
            or evidence.get("decision") != "PASS" or evidence.get("output_hash") != digest
            or evidence.get("output_path") != path or attempt.get("output_hash") != digest
            or attempt.get("output_path") != path or attempt.get("state") not in {"complete", "complete_unpriced", "reconciled"}):
        raise ExportError("review, queue and recorded attempt do not match")
    relative = Path(path)
    if (relative.parent != Path("frames") / frame["action_id"] / frame["frame_id"]
            or relative.name != f"attempt-{attempt_number:04d}.png"
            or not ATTEMPT_FILE.fullmatch(relative.name)):
        raise ExportError("approved frame points to an invalid attempt filename")
    return _within(root, path)


def _contact_sheet(stage: Path, action: str, frames: list[dict]) -> str:
    """Make a compact proof sheet sampled only from approved frame PNGs."""
    count = min(12, len(frames))
    selected = [frames[round(i * (len(frames) - 1) / (count - 1))] for i in range(count)] if count > 1 else frames
    sheet = Image.new("RGB", (220 * 4, 270 * ((count + 3) // 4)), "#dedbd6")
    draw = ImageDraw.Draw(sheet)
    for cell, frame in enumerate(selected):
        x, y = (cell % 4) * 220, (cell // 4) * 270
        draw.rectangle((x + 8, y + 8, x + 211, y + 243), fill="#eef0f1")
        with Image.open(stage / frame["package_path"]) as source:
            image = source.convert("RGBA")
            image.thumbnail((196, 228), Image.Resampling.LANCZOS)
            sheet.paste(image, (x + 8 + (204 - image.width) // 2, y + 8 + (236 - image.height) // 2), image)
        draw.text((x + 12, y + 250), f"{frame['frame_id']} | {frame['role']}", fill="#34343d")
    dest = stage / "09_CONTACT_SHEETS" / f"{action}.png"
    sheet.save(dest)
    return str(dest.relative_to(stage))


def _preview(stage: Path, action: str, frames: list[dict]) -> str:
    ffmpeg, ffprobe = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        raise ExportError("video rendering requires ffmpeg and ffprobe")
    dest = stage / "13_RUNTIME_PREVIEW" / f"{action}.webm"
    with tempfile.TemporaryDirectory(prefix="astra-preview-") as temp:
        source = Path(temp)
        for frame in frames:
            os.symlink(stage / frame["package_path"], source / f"{frame['frame_index']:04d}.png")
        try:
            subprocess.run([
                ffmpeg, "-nostdin", "-v", "error", "-framerate", "24", "-start_number", "0",
                "-i", str(source / "%04d.png"), "-an", "-vf", "scale=-2:1080", "-frames:v", str(len(frames)),
                "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", "-deadline", "good",
                "-cpu-used", "4", "-crf", "32", "-b:v", "0", str(dest),
            ], check=True, capture_output=True, text=True, timeout=600)
            details = subprocess.run([
                ffprobe, "-v", "error", "-count_frames", "-select_streams", "v:0",
                "-show_entries", "stream=nb_read_frames,avg_frame_rate:stream_tags=alpha_mode", "-of", "json", str(dest),
            ], check=True, capture_output=True, text=True, timeout=120)
        except (OSError, subprocess.SubprocessError) as error:
            raise ExportError(f"video preview failed for {action}: {getattr(error, 'stderr', None) or error}") from error
    stream, = json.loads(details.stdout)["streams"]
    if (int(stream["nb_read_frames"]) != len(frames) or stream["avg_frame_rate"] != "24/1"
            or stream.get("tags", {}).get("alpha_mode") != "1"):
        raise ExportError(f"video preview frame count, rate or alpha did not verify: {action}")
    return str(dest.relative_to(stage))


def _attempt_evidence(root: Path, stage: Path, attempts: list[dict], jobs: dict) -> list[dict]:
    records = []
    for attempt in attempts:
        frame = attempt["frame_id"]
        action = jobs[frame]["action_id"]
        name = f"attempt-{attempt['number']:04d}.receipt.json"
        receipt = Path("frames") / action / frame / name
        record = dict(attempt)
        if (root / receipt).is_file():
            try:
                source = _within(root, str(receipt))
                if _read(source).get("client_request_id") != attempt["client_request_id"]:
                    raise ExportError("receipt client request ID mismatch")
                dest = stage / "10_QA" / "attempt_receipts" / action / frame / name
                _copy_candidate(source, dest)
                record["package_receipt"] = str(dest.relative_to(stage))
            except (AttributeError, OSError, ValueError) as error:
                record["receipt_error"] = str(error)
        records.append(record)
    return records


def _write_manifest(root: Path, stage: Path, video: bool, quality: dict, ledger: dict) -> dict:
    planned = load_plan(root)
    groups = _validate_layout(root, planned)
    frames_by_id = {item["frame_id"]: item for item in quality["frames"]}
    jobs_by_id = {item["frame_id"]: item for item in ledger["jobs"]}
    expected = {frame["frame_id"] for frame in planned}
    if (set(frames_by_id) != expected or len(quality["frames"]) != len(expected)
            or set(jobs_by_id) != expected or quality["planned_frames"] != len(expected)):
        raise ExportError("QA, plan and queue refer to different frame lists")
    attempts_by_id = {(item["frame_id"], item["number"]): item for item in ledger["attempts"]}
    reviews_by_id = _latest_review(quality)
    identity = _capture_identity(root, stage)

    for source in sorted((root / "motion_design").rglob("*")):
        if source.is_symlink():
            raise ExportError(f"unexpected motion design symlink: {source.name}")
        if source.is_file():
            relative = source.relative_to(root / "motion_design")
            _copy_candidate(source, stage / "01_MOTION_DESIGN" / relative)
    _copy_candidate(root / "generation/jobs/batch01.jsonl", stage / "11_MANIFEST/batch01.jobs.jsonl")
    _copy_candidate(root / "config/production.json", stage / "11_MANIFEST/production.json")
    _copy_candidate(root / "config/generation.json", stage / "11_MANIFEST/generation.json")
    _json(stage / "10_QA/frame_reviews.json", quality)
    _lines(stage / "10_QA/attempts.jsonl", _attempt_evidence(root, stage, ledger["attempts"], jobs_by_id))
    _lines(stage / "10_QA/queue_events.jsonl", ledger["events"])
    contact = root / "00_IDENTITY/candidate-contact-sheet.png"
    if contact.is_file():
        _copy_candidate(_within(root, str(contact.relative_to(root))),
                        stage / "09_CONTACT_SHEETS/IDENTITY_CANDIDATES.png")

    outcomes, rejected, playback = [], [], []
    for action, designs in groups:
        action_id, directory = action["id"], action["delivery_dir"]
        output = stage / directory
        for subdir in ("KEYFRAMES", "INBETWEENS"):
            (output / subdir).mkdir(parents=True)
        frames, accepted = [], []
        for design in designs:
            frame_id = design["frame_id"]
            current, reviewed = jobs_by_id[frame_id], frames_by_id[frame_id]
            details = ("action_id", "frame_index", "fps")
            if any(current[key] != design[key] or reviewed[key] != design[key] for key in details):
                raise ExportError(f"inconsistent frame position: {frame_id}")
            row = {
                "frame_id": frame_id, "frame_index": design["frame_index"], "role": design["role"],
                "phase": design["pose_phase"], "fps": design["fps"],
                "depends_on": design["depends_on"],
                "queue_state": current["state"], "visual_status": reviewed["visual_status"],
                "package_path": None, "sha256": None,
            }
            frames.append(row)
            if reviewed["visual_status"] != "PASS":
                continue
            group = "KEYFRAMES" if row["role"] == "key" else "INBETWEENS"
            target = output / group / f"{frame_id}.png"
            digest = current.get("output_hash")
            try:
                if not identity["masters_approved"]:
                    raise ExportError("identity masters are not approved")
                source = _frame_source(
                    root, design, reviewed, current, reviews_by_id.get((frame_id, digest), {}),
                    attempts_by_id.get((frame_id, current.get("output_attempt")), {}),
                )
                _copy_verified(source, target, digest)
            except (ExportError, OSError) as error:
                row["export_issue"] = str(error)
                rejected.append({"frame_id": frame_id, "reason": str(error)})
                continue
            row.update(package_path=str(target.relative_to(stage)), sha256=digest)
            accepted.append(row)
        counts = Counter(frame["role"] for frame in accepted)
        complete = len(accepted) == len(designs)
        state = "complete" if complete else "partial" if accepted else "empty"
        overview = {
            "action_id": action_id, "title": action["title"], "package_dir": directory,
            "fps": 24, "expected_frames": len(designs), "eligible_frames": len(accepted),
            "published_keyframes": counts["key"], "published_intermediate_frames": counts["breakdown"] + counts["inbetween"],
            "state": state, "contact_sheet": _contact_sheet(stage, action_id, accepted) if accepted else None,
            "video": _preview(stage, action_id, accepted) if complete and video else None,
        }
        _json(output / "TIMELINE.json", {**overview, "frames": frames})
        (output / "STATUS.md").write_text(
            f"# {action['title']}\n\n"
            f"24 FPS。计划 {len(designs)} 帧，当前出包 {len(accepted)} 帧。\n\n"
            + {"complete": "逐帧审核与文件核验完成。\n", "partial": "部分帧已验收，连贯播放待全序列验收。\n",
               "empty": "本动作待生成及逐帧验收，关键帧和中间帧目录当前为空。\n"}[state],
            encoding="utf-8",
        )
        outcomes.append(overview)
        if complete:
            playback.append({
                "action_id": action_id, "fps": 24, "video": overview["video"],
                "frames": [frame["package_path"] for frame in accepted],
            })
    _json(stage / "10_QA/export_exclusions.json", {"count": len(rejected), "frames": rejected})
    _json(stage / "13_RUNTIME_PREVIEW/PLAYBACK.json", {"complete_sequences": playback})
    (stage / "13_RUNTIME_PREVIEW/README.md").write_text(
        "# 播放预览\n\n"
        f"本次出包有 {len(playback)} 套逐帧通过的完整序列。每套完整序列的实际文件顺序及帧率可查看 PLAYBACK.json。\n\n"
        "在帧工厂根目录运行 `python3 -m factory.review --port 8765` 并打开 `http://127.0.0.1:8765/`，"
        "即可检查实际图像、角色母版候选、帧的时间线和审核记录。"
        "这份交付依赖原工厂的本机审核台，正式桌宠仍从其原入口启动。\n\n"
        "视频通过 `python3 -m factory.export --video` 从完整序列的 PNG 渲染并核对 24 FPS。\n",
        encoding="utf-8",
    )
    summary = {
        "package": PACKAGE, "created_at": datetime.now(timezone.utc).isoformat(),
        "identity": identity, "planned_frames": len(planned), "queue_frames_with_outputs": quality["frames_with_outputs"],
        "review_status_counts": quality["review_status_counts"], "eligible_frames": sum(item["eligible_frames"] for item in outcomes),
        "complete_actions": len(playback), "actions": outcomes, "billing": ledger["billing"],
        "checksum_exclusions": [str(CHECKSUMS)],
    }
    _json(stage / "11_MANIFEST/SUMMARY.json", summary)
    return summary


def _write_hashes(stage: Path) -> None:
    check = stage / CHECKSUMS
    files = sorted(path for path in stage.rglob("*") if path.is_file() and path != check)
    check.write_text("".join(f"{_hash(path)}  {path.relative_to(stage).as_posix()}\n" for path in files), encoding="utf-8")


@contextmanager
def _export_lock(root: Path):
    directory = root / "generation"
    directory.mkdir(exist_ok=True)
    with (directory / "export.lock").open("a+b") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def _publish(target: Path, stage: Path, backup: Path) -> None:
    if target.exists():
        target.rename(backup)
    try:
        stage.rename(target)
    except BaseException:
        if backup.exists():
            backup.rename(target)
        raise
    if backup.exists():
        shutil.rmtree(backup)


def export_package(root: Path, *, video: bool = False) -> dict:
    """Publish a point-in-time batch export while leaving the factory files intact."""
    root = Path(root).resolve()
    target = root / PACKAGE
    backup = root / f".{PACKAGE}.previous"
    if target.is_symlink() or backup.is_symlink():
        raise ExportError("unexpected symlink at the package destination")
    with _export_lock(root):
        if backup.exists():
            if target.exists():
                shutil.rmtree(backup)
            else:
                backup.rename(target)
        control = Review(root)
        ledger = control.queue.snapshot()
        quality = control.export()
        if control.queue.snapshot() != ledger:
            raise ExportError("queue changed while gathering evidence; re-run export")
        with tempfile.TemporaryDirectory(prefix=".astra-package-", dir=root) as tmp:
            stage = Path(tmp) / PACKAGE
            stage.mkdir()
            for directory in DIRECTORIES:
                (stage / directory).mkdir()
            summary = _write_manifest(root, stage, video, quality, ledger)
            if control.queue.snapshot() != ledger:
                raise ExportError("queue changed during packaging; re-run export")
            final_report = target / REPORT
            if final_report.is_file():
                if final_report.is_symlink():
                    raise ExportError("unexpected symlink at the final report")
                _copy_candidate(final_report, stage / REPORT)
            elif (root / "reports/BATCH01_STATUS.md").is_file():
                _copy_candidate(root / "reports/BATCH01_STATUS.md", stage / REPORT)
            _write_hashes(stage)
            _publish(target, stage, backup)
    return summary


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--video", action="store_true", help="Render videos for complete, approved actions")
    args = parser.parse_args(argv)
    try:
        summary = export_package(args.root, video=args.video)
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"export error: {error}\n")
    print(json.dumps({key: summary[key] for key in ("package", "planned_frames", "eligible_frames", "complete_actions")},
                     ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
