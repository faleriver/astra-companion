"""Inspect candidate pixels and sequence geometry. Art approvals are explicit review events."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageChops, ImageStat

UNKNOWN = "UNKNOWN"
REVIEW_CHECKS = {
    "Q1": ("face_identity", "hair", "horns", "body_proportions"),
    "Q2": ("fingers", "shoulders_and_arms", "armpits", "elbows", "legs_and_feet"),
    "Q3": ("costume", "wings_and_tail"),
    "Q4": ("coordinates", "temporal_continuity"),
}


def sha256(path: Path) -> str:
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def inside(root: Path, value: str) -> Path:
    path = (root / value).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError("File path is outside the factory")
    return path


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=path.parent, delete=False,
    ) as output:
        temporary = Path(output.name)
        try:
            json.dump(data, output, ensure_ascii=False, indent=2, sort_keys=True)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def load_plan(root: Path) -> list[dict]:
    plan = root / "generation/jobs/batch01.jsonl"
    with plan.open(encoding="utf-8") as source:
        return [json.loads(line) for line in source if line.strip()]


@dataclass
class Inspection:
    file_hash: str | None
    report: dict
    normalized_hash: str | None = None
    flipped_hash: str | None = None
    sample: Image.Image | None = None
    regions: dict[str, Image.Image] | None = None


def _pixel_hash(image: Image.Image) -> str:
    digest = hashlib.sha256(f"{image.width}x{image.height}:".encode())
    digest.update(image.tobytes())
    return digest.hexdigest()


def _scale_region(box: tuple, region: list[float]) -> tuple:
    left, top, right, bottom = box
    width = right - left
    height = bottom - top
    return (
        math.floor(left + region[0] * width),
        math.floor(top + region[1] * height),
        math.ceil(left + region[2] * width),
        math.ceil(top + region[3] * height),
    )


def _measure_file(
    path: Path, config: dict, expected_hash: str | None, *, enforce_canvas: bool = True,
) -> Inspection:
    report = {
        "size": None, "mode": None, "alpha_verified": False,
        "bbox": None, "crop_regions": {}, "foreground_fraction": None, "issues": [],
    }
    digest = None
    try:
        digest = sha256(path)
        with Image.open(path, formats=["PNG"]) as image:
            report["size"] = list(image.size)
            report["mode"] = image.mode
            expected_size = (config["canvas"]["width"], config["canvas"]["height"])
            if enforce_canvas and image.size != expected_size:
                report["issues"].append("canvas_dimensions")
                return Inspection(digest, report)
            if getattr(image, "n_frames", 1) != 1:
                report["issues"].append("animated_png")
                return Inspection(digest, report)
            image.load()
            if expected_hash is not None and digest != expected_hash:
                report["issues"].append("hash_mismatch")
            if enforce_canvas and not expected_hash:
                report["issues"].append("hash_missing")
            if image.mode != "RGBA":
                report["issues"].append("requires_rgba")
                return Inspection(digest, report)
            alpha = image.getchannel("A")
            histogram = alpha.histogram()
            alpha_box = alpha.getbbox()
            report["bbox"] = alpha_box
            report["alpha_verified"] = histogram[0] > 0 and histogram[255] > 0
            if enforce_canvas and not report["alpha_verified"]:
                report["issues"].append("alpha_missing_or_no_opaque_foreground")
            if alpha_box is None:
                return Inspection(digest, report)
            left, top, right, bottom = alpha_box
            foreground = sum(histogram[32:]) / (image.width * image.height)
            report["foreground_fraction"] = round(foreground, 6)
            if enforce_canvas:
                if min(left, top, image.width - right, image.height - bottom) < config[
                    "minimum_clear_border_px"
                ]:
                    report["issues"].append("foreground_near_or_crosses_canvas_edge")
                if not (
                    config["minimum_foreground_fraction"] <= foreground
                    <= config["maximum_foreground_fraction"]
                ):
                    report["issues"].append("foreground_coverage")
            regions = {
                name: _scale_region(alpha_box, region)
                for name, region in config["compare_regions"].items()
            }
            report["crop_regions"] = regions
            # Clear hidden RGB under zero alpha so file encoding and empty padding
            # cannot make copied, shifted, or mirrored pixels look independent.
            foreground_image = image.crop(alpha_box)
            clear_mask = foreground_image.getchannel("A").point([255] + [0] * 255)
            foreground_image.paste((0, 0, 0, 0), mask=clear_mask)
            small = foreground_image.resize((32, 48), Image.Resampling.BILINEAR).convert("RGBa")
            return Inspection(
                digest,
                report,
                _pixel_hash(foreground_image),
                _pixel_hash(foreground_image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)),
                small,
                {
                    name: image.crop(region).resize((48, 48), Image.Resampling.BILINEAR).convert("RGBa")
                    for name, region in regions.items()
                    if name in {"face", "hair_and_horns", "costume", "wings_and_tail"}
                },
            )
    except (OSError, SyntaxError, Image.DecompressionBombError, ValueError):
        report["issues"].append("png_unreadable")
        return Inspection(digest, report)


def _distance(a: Image.Image, b: Image.Image) -> float:
    return round(sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 4, 4)


def _neighbor_metrics(first: Inspection, second: Inspection, settings: dict) -> list[str]:
    left_a, top_a, right_a, bottom_a = first.report["bbox"]
    left_b, top_b, right_b, bottom_b = second.report["bbox"]
    dx = (left_a + right_a - left_b - right_b) / 2 / settings["canvas"]["width"]
    dy = (top_a + bottom_a - top_b - bottom_b) / 2 / settings["canvas"]["height"]
    width = (right_b - left_b) / (right_a - left_a)
    height = (bottom_b - top_b) / (bottom_a - top_a)
    checks = []
    if math.hypot(dx, dy) > settings["neighbor_center_shift_canvas_fraction"]:
        checks.append("silhouette_center_jump")
    if abs(height - 1) > settings["neighbor_height_change_fraction"]:
        checks.append("silhouette_height_jump")
    if abs(width - 1) > settings["neighbor_width_change_fraction"]:
        checks.append("silhouette_width_jump")
    if (
        first.sample and second.sample
        and _distance(first.sample, second.sample) <= settings["near_duplicate_sample_mae"]
    ):
        checks.append("near_duplicate_or_rescale")
    return checks


class Quality:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.settings = json.loads((self.root / "config/quality.json").read_text(encoding="utf-8"))
        source = json.loads(
            (self.root / "00_IDENTITY/IDENTITY_LOCK.json").read_text(encoding="utf-8")
        )["canonical_source"]
        self.source_path = inside(self.root, source["path"])
        self.source_hash = source["sha256"]
        self._source_fingerprint: tuple | None = None
        self.source = self.refresh_source()
        self._cache: dict[Path, tuple[tuple, Inspection]] = {}

    def refresh_source(self) -> Inspection:
        try:
            stat = self.source_path.stat()
            fingerprint = (stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
        except OSError:
            self.source = Inspection(None, {
                "size": None, "crop_regions": {}, "issues": ["source_missing_or_unreadable"],
            })
            self._source_fingerprint = None
            return self.source
        if fingerprint != self._source_fingerprint:
            self.source = _measure_file(
                self.source_path, self.settings, self.source_hash, enforce_canvas=False,
            )
            self._source_fingerprint = fingerprint
        return self.source

    def inspect(self, jobs: list[dict], frame_ids: set[str] | None = None) -> list[dict]:
        self.refresh_source()
        active_paths: set[Path] = set()
        measured: dict[str, Inspection] = {}
        sequence: dict[tuple, dict] = {
            (row["action_id"], row["frame_index"]): row for row in jobs
        }
        for row in jobs:
            if row.get("output_path"):
                try:
                    path = inside(self.root, row["output_path"])
                    metadata = path.stat()
                    key = (metadata.st_dev, metadata.st_ino, metadata.st_size, metadata.st_mtime_ns,
                           metadata.st_ctime_ns, row.get("output_hash"))
                    active_paths.add(path)
                    record = self._cache.get(path)
                    if record is None or record[0] != key:
                        record = key, _measure_file(path, self.settings, row.get("output_hash"))
                        self._cache[path] = record
                    measured[row["frame_id"]] = record[1]
                except (OSError, ValueError):
                    measured[row["frame_id"]] = Inspection(None, {
                        "issues": ["output_missing_or_invalid_path"],
                        "alpha_verified": False,
                    })
        for path in self._cache.keys() - active_paths:
            self._cache.pop(path, None)
        normalized_lookup: dict[str, list[str]] = {}
        for frame_id, record in measured.items():
            if record.normalized_hash is not None:
                normalized_lookup.setdefault(record.normalized_hash, []).append(frame_id)
        results = []
        for row in jobs:
            frame_id = row["frame_id"]
            if frame_ids is not None and frame_id not in frame_ids:
                continue
            record = measured.get(frame_id)
            results.append(self._result(row, record, sequence, measured, normalized_lookup))
        return results

    def _result(self, row, record, sequence, measured, normalized_lookup) -> dict:
        result = {
            "frame_id": row["frame_id"], "identity_status": UNKNOWN,
            "anatomy_status": UNKNOWN, "costume_status": UNKNOWN,
            "temporal_status": UNKNOWN, "visual_status": UNKNOWN,
            "runtime_status": UNKNOWN, "alpha_verified": False, "output_hash": None,
            "checks": {}, "similarity_crop_mae": {}, "duplicate_frames": [],
            "neighbor_warnings": [], "source_identity_issues": self.source.report["issues"],
        }
        if record is None:
            return result
        issues = list(record.report["issues"])
        duplicates = []
        if record.normalized_hash is not None:
            repeated = normalized_lookup.get(record.normalized_hash, [])
            mirrored = normalized_lookup.get(record.flipped_hash, [])
            for other in sorted((set(repeated) | set(mirrored)) - {row["frame_id"]}):
                if record.file_hash == measured[other].file_hash:
                    kind = "same_file_bytes"
                elif other in mirrored and other not in repeated:
                    kind = "mirrored_pixels"
                else:
                    kind = "same_foreground_pixels_including_shifted"
                duplicates.append({"frame_id": other, "kind": kind})
        if duplicates:
            issues.append("repeated_foreground_pixels")
        warnings = []
        for delta in (-1, 1):
            neighbor = sequence.get((row["action_id"], row["frame_index"] + delta))
            prior = measured.get(neighbor["frame_id"]) if neighbor else None
            if prior and prior.report.get("bbox") and record.report.get("bbox"):
                warnings.extend({
                    "neighbor": neighbor["frame_id"], "signal": warning,
                } for warning in _neighbor_metrics(prior, record, self.settings))
        similarity = {}
        if record.regions and self.source.regions and not self.source.report["issues"]:
            for name, sample in record.regions.items():
                similarity[name] = _distance(sample, self.source.regions[name])
        result.update(
            output_hash=record.file_hash,
            alpha_verified=record.report["alpha_verified"],
            runtime_status="REWORK" if issues else "PASS",
            checks=record.report | {"issues": issues},
            similarity_crop_mae=similarity,
            duplicate_frames=duplicates,
            neighbor_warnings=warnings,
        )
        return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    from .queue import Queue

    root = args.root.resolve()
    jobs = Queue(root).snapshot()["jobs"]
    inspected = Quality(root).inspect(jobs)
    report = {
        "production_frames": len(jobs),
        "frames_with_outputs": sum(bool(row.get("output_path")) for row in jobs),
        "runtime_pass": sum(row["runtime_status"] == "PASS" for row in inspected),
        "auto_approved_artwork": 0,
        "inspections": inspected,
    }
    write_json(args.output or root / "qa/automated/latest.json", report)


if __name__ == "__main__":
    main()
