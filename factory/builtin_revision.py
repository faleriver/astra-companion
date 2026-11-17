"""Prepare a new built-in drawing selection and optional fixed-camera placements."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .builtin_assembly import (
    MASTER_A, _canvas_and_plan, _file, _finite, _find_drawings, _placement, _png,
    _read_json, _reference, _relative, _visible_bounds, _write_json,
)

NEAR_SHOE_ROI_A = (910, 2635, 993, 2700)


def _a_shoe(root: Path, canvas: dict) -> dict:
    path = root / MASTER_A
    image = _png(path)
    if image.size != (canvas["width"], canvas["height"]):
        raise ValueError("A placement reference dimensions differ from the canvas")
    left, top, right, bottom = NEAR_SHOE_ROI_A
    if right > image.width or bottom > image.height:
        raise ValueError("A near-shoe reference window is outside the image")
    mask = image.getchannel("A").crop(NEAR_SHOE_ROI_A).point([0] * 128 + [255] * 128)
    box = mask.getbbox()
    if not box:
        raise ValueError("A's reference near-shoe window has no alpha at the measurement threshold")
    y = box[3] - 1
    bottom_line = mask.crop((0, y, mask.width, y + 1)).getbbox()
    x = left + (bottom_line[0] + bottom_line[2] - 1) / 2
    return {"image": _file(root, path), "roi_xyxy": NEAR_SHOE_ROI_A,
            "alpha_threshold": 128, "visible_tip_xy": [x, top + y], "ground_verified": False}


def _source(root: Path, frame: str, folder: Path) -> dict:
    raw, prompt, metadata = (folder / name for name in ("raw.png", "prompt.txt", "metadata.json"))
    records = {path.stem: _file(root, path) for path in (raw, prompt, metadata)}
    receipt = _read_json(metadata)
    if not isinstance(receipt, dict) or receipt.get("frame_id", frame) != frame or not prompt.read_text(encoding="utf-8").strip():
        raise ValueError(f"invalid source record for {frame}")
    if any(receipt.get(f"{name}_sha256", records[name]["sha256"]) != records[name]["sha256"]
           for name in ("raw", "prompt")):
        raise ValueError(f"tool receipt hash mismatch for {frame}")
    return records


def _previous(root: Path, action: str, path: Path | None) -> dict:
    if path is None:
        return {}
    previous = _read_json(path)
    if previous["action_id"] != action:
        raise ValueError("previous draft belongs to another action")
    selected = {}
    for row in previous["frames"]:
        identifier = row["frame_id"]
        sources = row["source_files"]
        folder = (root / sources["raw"]["path"]).resolve(strict=True).parent
        actual = _source(root, identifier, folder)
        if any(actual[name]["sha256"] != sources[name]["sha256"] for name in ("raw", "prompt", "metadata")):
            raise ValueError(f"source no longer matches the prior draft for {identifier}")
        placement = row["placement"].get("placement_record")
        recorded_path = (root / placement["path"]).resolve(strict=True) if placement else None
        if recorded_path and _file(root, recorded_path)["sha256"] != placement["sha256"]:
            raise ValueError(f"placement no longer matches prior draft for {identifier}")
        selected[identifier] = {"folder": folder, "source": actual, "placement": recorded_path, "change": "retained"}
    return selected


def _manual(frame: str, measured: dict, source: dict, scale: float, anchor: dict) -> dict:
    if not isinstance(measured, dict) or measured.get("raw_sha256") != source["raw"]["sha256"]:
        raise ValueError(f"shoe note does not identify the selected source PNG for {frame}")
    points = {key: measured[key] for key in ("near", "far") if key in measured}
    near = points.get("near")
    if not isinstance(near, list) or len(near) != 2:
        raise ValueError(f"a manually measured near shoe tip is required for {frame}")
    x, y = (_finite(value, "near shoe tip") for value in near)
    target_x, target_y = anchor["visible_tip_xy"]
    return {
        "schema": 1, "frame_id": frame, "source_sha256": source["raw"]["sha256"],
        "scale": scale, "offset_x": target_x - x * scale, "offset_y": target_y - y * scale,
        "method": "Shared camera scale. Align a manually measured visible near shoe tip with the A reference ROI. Ground load remains unverified.",
        "shoe_points": points,
    }


def prepare_revision(root: Path, action: str, output: Path, *,
                     previous: Path | None = None, sources: list[Path] | None = None,
                     measurements: Path | None = None, scale: float | None = None) -> dict:
    root = root.resolve()
    canvas, _, plan = _canvas_and_plan(root, action)
    previous = (root / previous).resolve(strict=True) if previous is not None else None
    target = root / output
    if target.is_symlink() or target.exists():
        raise FileExistsError(f"revision output already exists: {target}")
    if not target.resolve().is_relative_to(root):
        raise ValueError("revision output must be inside the frame factory")
    selected = _previous(root, action, previous)
    pending = []
    for value in sources or []:
        source = (root / value).resolve(strict=True)
        _relative(root, source)
        if target.resolve().is_relative_to(source):
            raise ValueError("revision output must be outside the raw source directory")
        ready, incomplete = _find_drawings(source, None, plan, {})
        pending.extend({"directory": _relative(root, source), **item} for item in incomplete)
        # Source folders are applied in the explicitly supplied command order.
        for folder, placement, row in ready:
            frame = row["frame_id"]
            actual = _source(root, frame, folder)
            old = selected.get(frame)
            matches = bool(old and old["source"]["raw"]["sha256"] == actual["raw"]["sha256"])
            selected[frame] = {
                "folder": folder, "source": actual,
                "placement": placement or (old["placement"] if matches else None),
                "change": "retained" if matches else "replacement" if old else "added",
            }
    if not selected:
        raise ValueError("no complete selected drawings")
    if set(selected) - {row["frame_id"] for row in plan}:
        raise ValueError("previous draft contains an unknown frame ID")
    measurements = (root / measurements).resolve(strict=True) if measurements is not None else None
    points = _read_json(measurements) if measurements is not None else {}
    if not isinstance(points, dict) or set(points) - selected.keys():
        raise ValueError("manual shoe notes must be keyed by selected frame IDs")
    if measurements is not None and (scale is None or _finite(scale, "shared scale") <= 0):
        raise ValueError("manual shoe notes require an explicit positive shared scale")
    if measurements is None and scale is not None:
        raise ValueError("a supplied scale requires manually measured shoe points")
    anchor = _a_shoe(root, canvas) if points else None
    target_bounds, _ = _reference(root, canvas)
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".astra-revision-", dir=target.parent) as temp:
        stage = Path(temp) / "revision"
        (stage / "placements").mkdir(parents=True)
        records = {}
        for frame, entry in sorted(selected.items()):
            original = entry["placement"]
            sibling = entry["folder"] / "placement.json"
            if sibling.is_file() and original != sibling.resolve():
                raise ValueError(f"unexpected source-side placement for {frame}")
            writing = None
            if frame in points:
                if sibling.is_file():
                    raise ValueError(f"manual override conflicts with source-side placement for {frame}")
                writing = _manual(frame, points[frame], entry["source"], scale, anchor)
            elif original and original != sibling.resolve():
                writing = _read_json(original)
            if writing is not None:
                placement_path = stage / "placements" / f"{frame}.json"
                _write_json(placement_path, writing)
            else:
                placement_path = original
            raw = _png(entry["folder"] / "raw.png")
            bounds = _visible_bounds(raw)
            # A newly written sidecar lives under the factory until it is published.
            placement = _placement(root, placement_path, frame, entry["source"]["raw"], raw.size, bounds, target_bounds)
            x, y, factor = (placement[key] for key in ("offset_x", "offset_y", "scale"))
            left, top, right, bottom = bounds
            projected = [left * factor + x, top * factor + y, right * factor + x, bottom * factor + y]
            margins = [projected[0], projected[1], canvas["width"] - projected[2], canvas["height"] - projected[3]]
            records[frame] = {
                "source": entry["source"], "change": entry["change"], "placement_status": placement["status"],
                "projected_alpha128_bbox": [round(value, 3) for value in projected],
                "min_output_margin_px": round(min(margins), 3),
                "within_canvas": min(margins) >= 0,
                "within_safe_inset": min(margins) >= canvas.get("safe_inset_px", 0),
                "source_foreground_touches_edge": min(left, top, raw.width - right, raw.height - bottom) <= 2,
            }
        choices = {frame: _relative(root, entry["folder"]) for frame, entry in sorted(selected.items())}
        _write_json(stage / "selection.json", choices)
        evidence = {
            "action_id": action, "previous_manifest": _file(root, previous) if previous else None,
            "shoe_notes": _file(root, measurements) if measurements else None, "shared_scale": scale, "a_shoe_anchor": anchor,
            "pending": pending, "frames": records, "ground_verified": False,
        }
        _write_json(stage / "revision.json", evidence)
        if target.exists() or target.is_symlink():
            raise FileExistsError(f"revision output already exists: {target}")
        stage.rename(target)
    return evidence


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--action", required=True)
    parser.add_argument("--previous", type=Path)
    parser.add_argument("--source-dir", type=Path, action="append", help="New source folders, applied from left to right")
    parser.add_argument("--shoe-points", type=Path)
    parser.add_argument("--scale", type=float)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        report = prepare_revision(args.root, args.action, args.output, previous=args.previous, sources=args.source_dir,
                                  measurements=args.shoe_points, scale=args.scale)
    except (OSError, KeyError, TypeError, ValueError) as error:
        parser.exit(1, f"revision error: {error}\n")
    print(json.dumps({"selected": len(report["frames"]), "pending": len(report["pending"]),
                      "outside_safe_inset": [key for key, value in report["frames"].items()
                                             if not value["within_safe_inset"]]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    main()
