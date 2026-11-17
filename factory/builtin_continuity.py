"""Audit actual drawing cadence and adjacent appearance in two registered blocking drafts."""
from __future__ import annotations

import argparse
from collections import Counter
from itertools import groupby, pairwise
import json
import math
from pathlib import Path
from statistics import median

from PIL import Image, ImageChops

from .builtin_assembly import IDENTITY_REFERENCE, MASTER_A, _pixel_hash, _sha

GENERATED = "builtin_generated"
CROPS = ("face", "hands", "costume")
DIFFERENCE_THRESHOLD = 24
ALPHA_THRESHOLD = 32


def _json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _checked_file(root: Path, record: dict, path_key="path", hash_key="sha256") -> Path:
    path = (root / record[path_key]).resolve(strict=True)
    if not path.is_relative_to(root) or _sha(path) != record[hash_key]:
        raise ValueError(f"file does not match the recorded evidence: {record[path_key]}")
    return path


def _rgba(path: Path) -> Image.Image:
    with Image.open(path, formats=["PNG"]) as image:
        return image.convert("RGBA")


def _regions(root: Path, canvas: tuple) -> tuple[dict, dict]:
    reference = root / MASTER_A
    master = _rgba(reference)
    if master.size != canvas:
        raise ValueError("A reference does not match the draft canvas")
    reference_bbox = master.getchannel("A").point([0] * 128 + [255] * 128).getbbox()
    if not reference_bbox:
        raise ValueError("A reference has no usable alpha silhouette")
    left, top, right, bottom = reference_bbox
    width, height = right - left, bottom - top
    regions = _json(root / "config/quality.json")["compare_regions"]
    fixed = {}
    for name in CROPS:
        x1, y1, x2, y2 = regions[name]
        if not (0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1):
            raise ValueError(f"invalid normalized comparison region: {name}")
        fixed[name] = (left + math.floor(x1 * width), top + math.floor(y1 * height),
                       left + math.ceil(x2 * width), top + math.ceil(y2 * height))
    return fixed, {"path": MASTER_A.as_posix(), "sha256": _sha(reference), "alpha128_bbox": reference_bbox}


def _load_rasters(manifest: Path, draft: dict, root: Path, regions: dict) -> tuple[dict, dict]:
    originals, rasters = {}, {}
    canvas = tuple(draft["canvas"])
    for frame in draft["frames"] + draft.get("reference_frames", []):
        kind = frame["source_kind"]
        if kind == GENERATED:
            raw = _checked_file(root, frame["source_files"]["raw"])
            if _pixel_hash(_rgba(raw)) != frame["source_rgba_sha256"]:
                raise ValueError(f"raw pixel digest does not match: {frame['frame_id']}")
        elif kind == IDENTITY_REFERENCE:
            _checked_file(root, frame["source_file"])
            if frame["registered_sha256"] != frame["source_file"]["sha256"]:
                raise ValueError("identity reference differs from its original registered image")
        else:
            raise ValueError(f"unknown displayed source kind: {kind}")
        relative = frame["registered_path"]
        if relative not in rasters:
            raster = _rgba(_checked_file(manifest.parent, frame, "registered_path", "registered_sha256"))
            if raster.size != canvas:
                raise ValueError(f"registered raster does not match canvas: {relative}")
            rasters[relative] = {
                "pixel_hash": _pixel_hash(raster),
                "sha256": frame["registered_sha256"],
                "crops": {name: raster.crop(box).convert("RGBa") for name, box in regions.items()},
            }
        if frame["registered_sha256"] != rasters[relative]["sha256"]:
            raise ValueError(f"conflicting registered SHA-256 for {relative}")
        if frame["frame_id"] in originals:
            raise ValueError(f"duplicated declared drawing: {frame['frame_id']}")
        originals[frame["frame_id"]] = frame
    return originals, rasters


def _verified_timeline(draft: dict, originals: dict, rasters: dict) -> list[dict]:
    exposures = draft["exposures"]
    if (len(exposures) != draft["exposure_count"] or len(exposures) != draft["frame_count"]
            or not exposures or draft["interpolated_frames"] != 0):
        raise ValueError("expected one stepped exposure for every planned frame")
    expected = {row["frame_index"]: row for row in originals.values()}
    if len(expected) != len(originals) or any(index not in range(len(exposures)) for index in expected):
        raise ValueError("drawing anchors collide or are outside the planned timeline")
    current = None
    timeline = []
    for index, row in enumerate(exposures):
        if row["frame_index"] != index or abs(row["time_seconds"] - index / draft["fps"]) > 1e-8:
            raise ValueError("exposures are not in the declared frame clock")
        planned = expected.get(index)
        if planned:
            if planned["frame_id"] != row["timeline_frame_id"] or planned["phase"] != row["phase"]:
                raise ValueError(f"plate is attached to the wrong planned location: {index}")
            current = planned
        kind = current["source_kind"] if current else None
        path = current["registered_path"] if current else None
        identifier = current["frame_id"] if current else None
        provided = planned is not None and kind == GENERATED
        if (row["displayed_file"], row["displayed_frame_id"], row["source_kind"], row["provided_key_drawing"]) != (
            path, identifier, kind, provided,
        ):
            raise ValueError(f"exposure has an undeclared image or timing: {index}")
        timeline.append({
            "frame": index, "phase": row["phase"], "kind": kind, "file": path,
            "frame_id": identifier, "provided": provided,
            "pixel_hash": rasters[path]["pixel_hash"] if path else None,
        })
    return timeline


def _overlap_and_delta(first: Image.Image, second: Image.Image) -> dict:
    maxima = ImageChops.difference(first, second).split()
    delta = ImageChops.lighter(ImageChops.lighter(maxima[0], maxima[1]), ImageChops.lighter(maxima[2], maxima[3]))
    threshold = [0] * ALPHA_THRESHOLD + [255] * (256 - ALPHA_THRESHOLD)
    alpha_a = first.getchannel("a").point(threshold)
    alpha_b = second.getchannel("a").point(threshold)
    union = ImageChops.lighter(alpha_a, alpha_b)
    intersection = ImageChops.darker(alpha_a, alpha_b)
    hist = delta.histogram(mask=union)
    total = sum(hist)
    return {
        "foreground_union_pixels": total,
        "appearance_delta_mean_8bit": round(sum(value * count for value, count in enumerate(hist)) / total, 6) if total else None,
        "fraction_union_delta_ge_24": round(sum(hist[DIFFERENCE_THRESHOLD:]) / total, 6) if total else None,
        "alpha_overlap_iou": round(intersection.histogram()[255] / total, 6) if total else None,
    }


def _longest_display(timeline: list[dict], fps: int, *, generated=False) -> dict | None:
    longest = None
    for pixel, rows in groupby(timeline, key=lambda row: row["pixel_hash"] if not generated or row["kind"] == GENERATED else None):
        group = list(rows)
        if pixel is None or longest is not None and len(group) <= longest["exposures"]:
            continue
        longest = {
            "from_frame": group[0]["frame"], "through_frame": group[-1]["frame"],
            "exposures": len(group), "seconds": round(len(group) / fps, 6),
            "additional_unchanged_exposures": len(group) - 1,
            "source_kinds": sorted({row["kind"] for row in group}),
            "displayed_frame_ids": list(dict.fromkeys(row["frame_id"] for row in group)),
        }
    return longest


def _distribution(intervals: list[dict], fps: int) -> dict:
    deltas = [item["gap_frames"] for item in intervals]
    return {
        "count": len(deltas),
        "min_frames": min(deltas) if deltas else None,
        "median_frames": median(deltas) if deltas else None,
        "max_frames": max(deltas) if deltas else None,
        "max_seconds": round(max(deltas) / fps, 6) if deltas else None,
        "intervals": intervals,
    }


def _interval(a: dict, b: dict, fps: int) -> dict:
    gap = b["frame"] - a["frame"]
    return {
        "from_frame": a["frame"], "to_frame": b["frame"], "gap_frames": gap,
        "gap_seconds": round(gap / fps, 6), "from_phase": a["phase"], "to_phase": b["phase"],
        "from_source_kind": a["kind"], "to_source_kind": b["kind"],
        "from_frame_id": a["frame_id"], "to_frame_id": b["frame_id"],
    }


def _transitions(timeline: list[dict], rasters: dict, fps: int) -> list[dict]:
    changes = [timeline[i] for i in range(len(timeline))
               if timeline[i]["file"] and (i == 0 or timeline[i - 1]["pixel_hash"] != timeline[i]["pixel_hash"])]
    result = []
    for a, b in pairwise(changes):
        first, second = rasters[a["file"]]["crops"], rasters[b["file"]]["crops"]
        result.append(_interval(a, b, fps) | {
            "adjacent_display_exposures": [b["frame"] - 1, b["frame"]],
            "regions": {name: _overlap_and_delta(first[name], second[name]) for name in CROPS},
        })
    return result


def _peaks(transitions: list[dict]) -> dict:
    summary = {}
    for name in CROPS:
        candidates = [row for row in transitions if row["regions"][name]["fraction_union_delta_ge_24"] is not None]
        if candidates:
            top = max(candidates, key=lambda row: row["regions"][name]["fraction_union_delta_ge_24"])
            summary[name] = {key: value for key, value in top.items() if key != "regions"} | top["regions"][name]
        else:
            summary[name] = None
    return summary


def _draft(manifest: Path, metadata: dict, root: Path, regions: dict) -> dict:
    fps = metadata["fps"]
    originals, rasters = _load_rasters(manifest, metadata, root, regions)
    timeline = _verified_timeline(metadata, originals, rasters)
    totals = Counter(
        "provided_drawings" if row["provided"] else "reference_exposures" if row["kind"] == IDENTITY_REFERENCE
        else "held_generated_exposures" if row["kind"] == GENERATED else "empty_exposures"
        for row in timeline
    )
    unique = len({row["source_rgba_sha256"] for row in metadata["frames"]})
    expected = {
        "provided_key_drawings": totals["provided_drawings"], "reference_exposures": totals["reference_exposures"],
        "held_exposures": totals["held_generated_exposures"], "empty_lead_exposures": totals["empty_exposures"],
        "unique_rgba_frames": unique,
    }
    if any(metadata.get(key) != value for key, value in expected.items()):
        raise ValueError("stored summary counts do not agree with the actual drawing exposures")
    frames = [row for row in timeline if row["provided"]]
    key_intervals = [_interval(a, b, fps) for a, b in pairwise(frames)]
    transitions = _transitions(timeline, rasters, fps)
    phases = dict.fromkeys(row["phase"] for row in timeline)
    return {
        "manifest": str(manifest.relative_to(root)), "manifest_sha256": _sha(manifest),
        "exposure_count": len(timeline), "provided_distinct_source_drawings": unique,
        "exposures_by_kind": {
            kind: {"count": totals[kind], "share": round(totals[kind] / len(timeline), 6)}
            for kind in ("provided_drawings", "held_generated_exposures", "reference_exposures", "empty_exposures")
        },
        "actual_drawing_frame_indices": [row["frame"] for row in frames],
        "drawing_intervals": _distribution(key_intervals, fps),
        "longest_same_display": _longest_display(timeline, fps),
        "longest_same_generated_display": _longest_display(timeline, fps, generated=True),
        "display_changes": transitions,
        "peaks_all_display_changes": _peaks(transitions),
        "peaks_between_new_drawings": _peaks([
            row for row in transitions if row["from_source_kind"] == row["to_source_kind"] == GENERATED
        ]),
        "peaks_by_phase_on_arrival": {phase: _peaks([row for row in transitions if row["to_phase"] == phase])
                                      for phase in phases},
    }


def compare(root: Path, before: Path, after: Path) -> dict:
    root = root.resolve()
    before, after = (root / before).resolve(strict=True), (root / after).resolve(strict=True)
    for path in (before, after):
        if not path.is_relative_to(root):
            raise ValueError("comparison manifests must be inside the frame factory")
    first, second = _json(before), _json(after)
    pinned = ("action_id", "canvas", "fps", "frame_count")
    if any(first[key] != second[key] for key in pinned):
        raise ValueError("drafts describe different action timelines or registration canvases")
    if (first.get("plan", {}).get("sha256") != second.get("plan", {}).get("sha256")
            or [(row["timeline_frame_id"], row["phase"]) for row in first["exposures"]]
            != [(row["timeline_frame_id"], row["phase"]) for row in second["exposures"]]):
        raise ValueError("drafts do not share the same frozen motion plan")
    regions, reference = _regions(root, tuple(first["canvas"]))
    earlier, later = _draft(before, first, root, regions), _draft(after, second, root, regions)
    old, new = set(earlier["actual_drawing_frame_indices"]), set(later["actual_drawing_frame_indices"])
    return {
        **{key: first[key] for key in pinned},
        "reference": reference, "fixed_regions_xyxy": regions,
        "method": {
            "timing": "Count real supplied artwork separately from repeated and reference exposures.",
            "hold": "Consecutive exposures with identical registered RGBA, ignoring invisible RGB bytes.",
            "appearance": "Compare adjacent displayed changes in fixed crops. Use the strongest premultiplied RGBA channel at each pixel over the union with alpha at least 32.",
            "peak_ranking": "Highest foreground fraction whose strongest-channel delta reaches 24/255. Phase is the destination exposure phase.",
            "scope": "Pixel differences may reflect posing, registration or drawing changes. They do not measure anatomy, facial identity or human approval.",
        },
        "added_drawing_indices": sorted(new - old), "removed_drawing_indices": sorted(old - new),
        "before": earlier, "after": later,
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--output", type=Path)
    args = parser.parse_args(argv)
    try:
        result = compare(args.root, args.before, args.after)
        serialized = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
        if args.output:
            output = args.root / args.output
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_text(serialized, encoding="utf-8")
            print(output)
        else:
            print(serialized, end="")
    except (OSError, KeyError, TypeError, ValueError) as error:
        parser.exit(1, f"continuity error: {error}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
