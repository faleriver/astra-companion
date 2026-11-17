"""Register built-in image-generation key drawings and make an offline blocking preview."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw

from .local_master import refine_matte
from .quality import load_plan

MASTER_A = Path("00_IDENTITY/MASTER_01/candidates/A/registered.png")
MANUAL = "manual placement"
FRAME_HOLD = "key drawing held for preview"
IDENTITY_REFERENCE = "identity_reference"
REFERENCE_HOLD = "identity reference held for preview"


def _sha(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _write_json(path: Path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def _canvas_and_plan(root: Path, action_id: str) -> tuple[dict, dict, list[dict]]:
    production = _read_json(root / "config/production.json")
    motions = _read_json(root / "motion_design/actions.json")["actions"]
    action = next((row for row in motions if row["id"] == action_id), None)
    if action is None:
        raise ValueError(f"unknown action: {action_id}")
    plan = sorted((row for row in load_plan(root) if row["action_id"] == action_id),
                  key=lambda row: row["frame_index"])
    canvas = production["canvas"]
    if (len(plan) != action["frame_count"] or not plan
            or any(row["frame_index"] != i or row["fps"] != canvas["fps"] for i, row in enumerate(plan))
            or len({row["frame_id"] for row in plan}) != len(plan)):
        raise ValueError("action has no contiguous timeline for this canvas")
    return canvas, action, plan


def _relative(root: Path, path: Path) -> str:
    relative = path.resolve().relative_to(root)
    return relative.as_posix()


def _file(root: Path, path: Path) -> dict:
    return {"path": _relative(root, path), "sha256": _sha(path), "bytes": path.stat().st_size}


def _png(path: Path) -> Image.Image:
    with Image.open(path, formats=["PNG"]) as source:
        if getattr(source, "n_frames", 1) != 1 or source.width * source.height > 24_000_000:
            raise ValueError(f"expected a single still PNG of at most 24 megapixels: {path.name}")
        source.load()
        return source.convert("RGBA")


def _visible_bounds(image: Image.Image) -> tuple[int, int, int, int]:
    alpha = image.getchannel("A")
    bounds = alpha.point([0] * 128 + [255] * 128).getbbox()
    if bounds is None:
        raise ValueError("key drawing has no sufficiently visible subject pixels")
    return bounds


def _reference(root: Path, canvas: dict) -> tuple[tuple, dict]:
    reference = root / MASTER_A
    if reference.is_file():
        image = _png(reference)
        if image.size != (canvas["width"], canvas["height"]):
            raise ValueError("placement reference does not share the factory canvas")
        return _visible_bounds(image), _file(root, reference) | {"status": "candidate"}
    mapping = canvas["source_mapping"]
    left, top = mapping["offset_x"], mapping["offset_y"]
    right = round(left + mapping["scale"] * mapping["source_width"])
    bottom = round(top + mapping["scale"] * mapping["source_height"])
    return (left, top, right, bottom), {"status": "nominal canvas contract"}


def _finite(value, label: str) -> float:
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError(f"placement {label} must be a finite number")
    return float(value)


def _placement(root: Path, path: Path | None, frame_id: str, source_info: dict,
               size: tuple, bounds: tuple, target_bounds: tuple) -> dict:
    left, top, right, bottom = bounds
    xl, yt, xr, yb = target_bounds
    if path is None:
        scale = min((xr - xl) / (right - left), (yb - yt) / (bottom - top))
        return {
            "method": "whole-image silhouette fit and lower extent alignment",
            "status": "provisional", "ground_verified": False,
            "scale": scale, "offset_x": (xl + xr) / 2 - (left + right) * scale / 2,
            "offset_y": yb - bottom * scale,
            "source_shoe_points": {}, "projected_shoe_points": {},
        }
    raw = _read_json(path)
    if (not isinstance(raw, dict) or type(raw.get("schema")) is not int or raw["schema"] != 1
            or raw.get("frame_id") != frame_id or raw.get("source_sha256") != source_info["sha256"]):
        raise ValueError(f"placement does not match the actual raw image and frame: {frame_id}")
    scale = _finite(raw.get("scale"), "scale")
    if scale <= 0:
        raise ValueError("placement scale must be positive")
    x, y = _finite(raw.get("offset_x"), "offset_x"), _finite(raw.get("offset_y"), "offset_y")
    method = raw.get("method", MANUAL)
    if not isinstance(method, str) or not method.strip() or len(method) > 500:
        raise ValueError("manual placement must state its method")
    shoes = raw.get("shoe_points", {})
    if not isinstance(shoes, dict) or set(shoes) - {"near", "far"}:
        raise ValueError("shoe_points must contain hand-recorded near and/or far x/y points")
    for name, pair in shoes.items():
        if not isinstance(pair, list) or len(pair) != 2:
            raise ValueError(f"{name} shoe requires two source coordinates")
        if any(not 0 <= _finite(value, name) < edge for value, edge in zip(pair, size)):
            raise ValueError(f"{name} shoe point is outside the actual source PNG")
    return {
        "method": method, "status": "manually recorded", "ground_verified": False,
        "scale": scale, "offset_x": x, "offset_y": y, "source_shoe_points": shoes,
        "projected_shoe_points": {name: [px * scale + x, py * scale + y] for name, (px, py) in shoes.items()},
        "placement_record": _file(root, path),
    }


def _register(source: Image.Image, canvas: dict, placement: dict) -> Image.Image:
    x, y, scale = (placement[key] for key in ("offset_x", "offset_y", "scale"))
    return source.transform((canvas["width"], canvas["height"]), Image.Transform.AFFINE,
                            (1 / scale, 0, -x / scale, 0, 1 / scale, -y / scale), Image.Resampling.BICUBIC)


def _pixel_hash(image: Image.Image) -> str:
    # Bytes underneath zero alpha are irrelevant to a displayed drawing.
    pixels = image.copy()
    alpha = pixels.getchannel("A")
    hidden = alpha.point([255] + [0] * 255)
    pixels.paste((0, 0, 0, 0), mask=hidden)
    digest = hashlib.sha256(f"{pixels.width}x{pixels.height}:".encode())
    digest.update(pixels.tobytes())
    return digest.hexdigest()


def _plate(root: Path, stage: Path, folder: Path, placement_path: Path | None,
           plan: dict, canvas: dict, target_bounds: tuple, clean_alpha: bool) -> dict:
    frame = plan["frame_id"]
    raw, prompt, metadata = (folder / name for name in ("raw.png", "prompt.txt", "metadata.json"))
    records = {path.stem: _file(root, path) for path in (raw, prompt, metadata)}
    if not prompt.read_text(encoding="utf-8").strip():
        raise ValueError(f"missing recorded generation prompt for {frame}")
    provenance = _read_json(metadata)
    if not isinstance(provenance, dict) or provenance.get("frame_id", frame) != frame:
        raise ValueError(f"invalid generation metadata for {frame}")
    if (provenance.get("raw_sha256", records["raw"]["sha256"]) != records["raw"]["sha256"]
            or provenance.get("prompt_sha256", records["prompt"]["sha256"]) != records["prompt"]["sha256"]):
        raise ValueError(f"raw PNG or prompt differs from the tool receipt for {frame}")
    art = _png(raw)
    source_alpha = art.getchannel("A").getextrema()
    bounds = _visible_bounds(art)
    placement = _placement(root, placement_path, frame, records["raw"], art.size, bounds, target_bounds)
    plate = refine_matte(art) if clean_alpha else art
    if clean_alpha and _visible_bounds(plate) != bounds:
        raise ValueError(f"alpha cleanup moved the main silhouette for {frame}")
    registered = _register(plate, canvas, placement)
    canvas_bounds = _visible_bounds(registered)
    x, y, scale = (placement[key] for key in ("offset_x", "offset_y", "scale"))
    raw_bounds = [bounds[0] * scale + x, bounds[1] * scale + y, bounds[2] * scale + x, bounds[3] * scale + y]
    clipped = any(value < 0 or value > limit for value, limit in zip(raw_bounds, registered.size * 2))
    out = stage / "registered" / f"{frame}.png"
    registered.save(out, compress_level=3)
    if _sha(raw) != records["raw"]["sha256"]:
        raise ValueError(f"source PNG changed during assembly: {frame}")
    return {
        "frame_id": frame, "frame_index": plan["frame_index"], "fps": plan["fps"],
        "phase": plan["pose_phase"], "planned_role": plan["role"],
        "source_kind": "builtin_generated",
        "source_files": records, "source_rgba_sha256": _pixel_hash(art), "raw_image_size": list(art.size),
        "source_has_true_alpha": source_alpha[0] == 0 and source_alpha[1] > 0,
        "alpha_cleanup": {
            "enabled": clean_alpha,
            "source_native_rgb_preserved": True,
            "native_weak_alpha_pixels_before": sum(art.getchannel("A").histogram()[1:32]),
            "native_weak_alpha_pixels_after": sum(plate.getchannel("A").histogram()[1:32]),
        },
        "placement": placement, "registered_path": out.relative_to(stage).as_posix(),
        "registered_sha256": _sha(out), "registered_alpha_bounds_128": list(canvas_bounds),
        "foreground_may_be_clipped_by_placement": clipped,
        "identity_status": "UNKNOWN", "visual_status": "UNKNOWN", "counts_toward_batch01": False,
    }


def _timeline(plan: list[dict], drawings: list[dict], references: list[dict]) -> list[dict]:
    by_index = {row["frame_index"]: row for row in drawings}
    anchors = {row["frame_index"]: row for row in references}
    holds = []
    last = None
    for row in plan:
        index = row["frame_index"]
        if index in by_index:
            last = by_index[index]
            exposure = "actual key drawing"
        elif index in anchors:
            last = anchors[index]
            exposure = "identity reference anchor"
        elif last and last["source_kind"] == IDENTITY_REFERENCE:
            exposure = REFERENCE_HOLD
        else:
            exposure = FRAME_HOLD if last else "empty lead, no drawing"
        holds.append({
            "frame_index": index, "timeline_frame_id": row["frame_id"], "phase": row["pose_phase"],
            "time_seconds": index / row["fps"], "exposure": exposure,
            "source_kind": last["source_kind"] if last else None,
            "displayed_frame_id": last["frame_id"] if last else None,
            "displayed_file": last["registered_path"] if last else None,
            "provided_key_drawing": index in by_index,
            "independent_key_drawing": index in by_index and last["duplicate_source_of"] is None,
        })
    return holds


def _rest_references(root: Path, stage: Path, raw: Path, plan: list[dict], canvas: dict,
                     drawings: list[dict]) -> list[dict]:
    rests = {0, len(plan) - 1}
    if rests & {item["frame_index"] for item in drawings}:
        raise ValueError("rest reference would replace a provided first or last key drawing")
    record = _file(root, raw)
    image = _png(raw)
    if image.size != (canvas["width"], canvas["height"]) or image.getchannel("A").getextrema() != (0, 255):
        raise ValueError("rest reference must be a registered, transparent PNG on the production canvas")
    target = stage / "registered/reference-rest.png"
    shutil.copyfile(raw, target)
    if _sha(target) != record["sha256"]:
        raise ValueError("rest reference changed while copying")
    return [{
        "frame_id": plan[index]["frame_id"], "frame_index": index, "fps": plan[index]["fps"],
        "phase": plan[index]["pose_phase"], "source_kind": IDENTITY_REFERENCE, "source_file": record,
        "registered_path": target.relative_to(stage).as_posix(), "registered_sha256": record["sha256"],
        "visual_status": "UNKNOWN", "counts_toward_batch01": False,
    } for index in sorted(rests)]


def _contact(stage: Path, drawings: list[dict]) -> str:
    cell_w, cell_h, columns = 220, 335, min(len(drawings), 4)
    image = Image.new("RGB", (cell_w * columns, cell_h * math.ceil(len(drawings) / columns)), "#e9e3db")
    labels = ImageDraw.Draw(image)
    for i, drawing in enumerate(drawings):
        x, y = (i % columns) * cell_w, (i // columns) * cell_h
        with Image.open(stage / drawing["registered_path"], formats=["PNG"]) as plate:
            plate.thumbnail((cell_w, cell_h - 29), Image.Resampling.LANCZOS)
            image.paste(plate, (x + (cell_w - plate.width) // 2, y), plate)
        kind = "IDENTITY REF" if drawing["source_kind"] == IDENTITY_REFERENCE else drawing["phase"]
        labels.text((x + 8, y + cell_h - 22), f"F{drawing['frame_index']:03d}  {kind}", fill="#292338")
    out = stage / "contact-sheet.jpg"
    image.save(out, quality=93)
    return out.name


def _preview(stage: Path, action_id: str, canvas: dict, exposures: list[dict]) -> dict:
    width = 720
    height = round(width * canvas["height"] / canvas["width"] / 2) * 2
    fps = canvas["fps"]
    out = stage / f"{action_id}-builtin-blocking-24fps.mp4"
    with TemporaryDirectory(prefix="astra-blocking-") as directory:
        root = Path(directory)
        plates = {}
        for exposure in exposures:
            display = exposure["displayed_file"]
            if display not in plates:
                name = f"plate-{len(plates):03d}.png"
                back = Image.new("RGBA", (width, height), "#272b3b")
                if display:
                    with Image.open(stage / display, formats=["PNG"]) as frame:
                        back.alpha_composite(frame.resize(back.size, Image.Resampling.LANCZOS))
                back.convert("RGB").save(root / name)
                plates[display] = root / name
            (root / f"exposure-{exposure['frame_index']:04d}.png").symlink_to(plates[display])
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-threads", "2", "-framerate", str(fps),
            "-start_number", "0", "-i", str(root / "exposure-%04d.png"), "-frames:v", str(len(exposures)),
            "-c:v", "libx264", "-threads", "2", "-crf", "18", "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", str(out),
        ], check=True, timeout=120)
    inspect = subprocess.check_output([
        "ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
        "-show_entries", "stream=avg_frame_rate,nb_read_frames,duration", "-of", "json", str(out),
    ])
    stream, = json.loads(inspect)["streams"]
    if stream["avg_frame_rate"] != f"{fps}/1" or int(stream["nb_read_frames"]) != len(exposures):
        raise ValueError("encoded blocking preview differs from the recorded timeline")
    return {"file": out.name, "sha256": _sha(out), "ffprobe": stream, "style": "stepped key-drawing blocking"}


def _selected_folders(root: Path, selection: Path | None, plan: list[dict]) -> dict[str, Path]:
    if selection is None:
        return {}
    entries = _read_json(selection)
    allowed = {row["frame_id"] for row in plan}
    if not isinstance(entries, dict) or any(key not in allowed or not isinstance(value, str) or not value.strip()
                                           for key, value in entries.items()):
        raise ValueError("selection must map planned frame IDs to source directories")
    selected = {key: (root / value).resolve() for key, value in entries.items()}
    if any(not folder.is_relative_to(root) for folder in selected.values()):
        raise ValueError("selected source directory must be inside the frame factory")
    return selected


def _find_drawings(source: Path, placements: Path | None, plan: list[dict], selected: dict[str, Path]) -> tuple[list, list]:
    known = {row["frame_id"]: row for row in plan}
    ready, pending = [], []
    candidates = dict(selected)
    for folder in source.iterdir():
        if not folder.is_dir() or folder.name.startswith("."):
            continue
        if folder.name not in known:
            if (folder / "raw.png").is_file() and folder.resolve() not in selected.values():
                raise ValueError(f"raw image has no matching planned frame: {folder.name}")
            continue
        candidates.setdefault(folder.name, folder)
    for frame_id, folder in candidates.items():
        missing = [name for name in ("raw.png", "prompt.txt", "metadata.json") if not (folder / name).is_file()]
        if missing:
            if frame_id in selected:
                raise ValueError(f"selected source for {frame_id} is incomplete: {', '.join(missing)}")
            pending.append({"frame_id": frame_id, "missing": missing})
            continue
        placement = folder / "placement.json"
        extra = placements / f"{frame_id}.json" if placements else None
        if extra and extra.is_file() and placement.is_file():
            raise ValueError(f"two placement records exist for {frame_id}")
        record = placement if placement.is_file() else extra if extra and extra.is_file() else None
        ready.append((folder, record, known[frame_id]))
    return sorted(ready, key=lambda item: item[2]["frame_index"]), sorted(pending, key=lambda row: row["frame_id"])


def assemble(root: Path, action: str, source_dir: Path, output: Path,
             *, placements_dir: Path | None = None, selection_path: Path | None = None,
             rest_anchor: Path | None = None, render_video: bool = True, clean_alpha: bool = False) -> dict:
    """Assemble only the drawings present, with held and empty exposures labeled."""
    root = root.resolve()
    source = (root / source_dir).resolve(strict=True)
    placements = (root / placements_dir).resolve(strict=True) if placements_dir else None
    selection = (root / selection_path).resolve(strict=True) if selection_path else None
    fallback = (root / rest_anchor).resolve(strict=True) if rest_anchor else None
    target = root / output
    if target.is_symlink() or target.exists():
        raise FileExistsError(f"draft output already exists: {target}")
    if target.resolve().is_relative_to(source):
        raise ValueError("draft output must be outside the raw source directory")
    canvas, design, plan = _canvas_and_plan(root, action)
    bounds, reference = _reference(root, canvas)
    selected = _selected_folders(root, selection, plan)
    inputs, pending = _find_drawings(source, placements, plan, selected)
    if not inputs:
        raise ValueError("no raw PNG with a matching frame, recorded prompt and metadata is available")
    source_path = _relative(root, source)
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".astra-assembly-", dir=target.parent) as temporary:
        stage = Path(temporary) / "draft"
        (stage / "registered").mkdir(parents=True)
        drawings = [_plate(root, stage, folder, placement, item, canvas, bounds, clean_alpha)
                    for folder, placement, item in inputs]
        seen_source = {}
        for drawing in drawings:
            digest = drawing["source_rgba_sha256"]
            drawing["duplicate_source_of"] = seen_source.get(digest)
            seen_source.setdefault(digest, drawing["frame_id"])
        references = _rest_references(root, stage, fallback, plan, canvas, drawings) if fallback else []
        exposures = _timeline(plan, drawings, references)
        unique = len(seen_source)
        preview = _preview(stage, design["id"], canvas, exposures) if render_video else {}
        contact = _contact(stage, sorted(drawings + references, key=lambda row: row["frame_index"]))
        preview["contact_sheet"] = contact
        held = sum(row["exposure"] == FRAME_HOLD for row in exposures)
        reference_exposures = sum(row["source_kind"] == IDENTITY_REFERENCE for row in exposures)
        empty = sum(row["displayed_frame_id"] is None for row in exposures)
        report = {
            "version": 1, "action_id": action, "draft": "built-in image generation key-drawing blocking",
            "frame_count": len(plan), "fps": canvas["fps"], "duration_seconds": len(plan) / canvas["fps"],
            "exposure_count": len(exposures), "provided_key_drawings": len(drawings), "unique_rgba_frames": unique,
            "held_exposures": held, "reference_exposures": reference_exposures,
            "empty_lead_exposures": empty, "interpolated_frames": 0,
            "identity_status": "UNKNOWN", "visual_status": "UNKNOWN", "visual_pass_count": 0,
            "frames_contributed_to_batch01": 0,
            "production_queue_written": False, "separate_image_api_requests": 0,
            "clean_alpha_on_registered_outputs": clean_alpha,
            "ground_verified": False, "canvas": [canvas["width"], canvas["height"]], "source_directory": source_path,
            "reference": reference, "plan": _file(root, root / "generation/jobs/batch01.jsonl"),
            "selection_record": _file(root, selection) if selection else None,
            "frames": drawings, "reference_frames": references, "pending_source_folders": pending,
            "exposures": exposures, "preview": preview,
        }
        _write_json(stage / "manifest.json", report)
        _write_json(stage / "source-hashes.json", {
            "reference": reference, "plan": report["plan"],
            "selection_record": report["selection_record"], "reference_frames": references,
            "drawings": [{"frame_id": row["frame_id"], **row["source_files"],
                          "placement": row["placement"].get("placement_record")} for row in drawings],
        })
        (stage / "README_ZH.md").write_text(
            f"# {design['title']} · 新画关键帧试带\n\n"
            f"本次登记了 {len(drawings)} 张实存原始关键画，其中 {unique} 张像素互异。"
            f"时间轴 {len(exposures)} 个曝光、{canvas['fps']} FPS，含 {held} 个新画保持曝光、"
            f"{reference_exposures} 个身份参考曝光和 {empty} 个缺画的开头曝光。"
            "身份参考沿用已有原姿，联系表以 REF 标记，数量单独记录。"
            "保持曝光复用上一个关键画，所有中间时点仍有自己的计划记录。\n\n"
            "本地组装完成 PNG 读取、画布配准及视频时间采样。开启清边时，只处理配准稿的 Alpha。"
            "图像来源、原始提示及工具记录在 source-hashes.json 中，"
            "输入文件原样留存。未提供手工登记的信息时，从实测轮廓做整体临时放置，鞋点留空。"
            "已填的鞋点仅记录人工位置与其变换坐标，接地有待人工验收。"
            "清单列出原图 alpha 状态、边缘裁切风险与实际采用的时间点。\n\n"
            "视觉与角色身份审核为 UNKNOWN。计入正式 Batch01 的帧数为 0。\n",
            encoding="utf-8",
        )
        (stage / "SHA256SUMS").write_text("".join(
            f"{_sha(path)}  {path.relative_to(stage).as_posix()}\n"
            for path in sorted(stage.rglob("*")) if path.is_file()
        ), encoding="utf-8")
        if target.exists() or target.is_symlink():
            raise FileExistsError(f"draft output already exists: {target}")
        stage.rename(target)
    return report


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--action", required=True)
    parser.add_argument("--source-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--placements-dir", type=Path, help="Optional alternate directory of FRAME_ID.json files")
    parser.add_argument("--selection", type=Path, help="JSON mapping frame IDs to source directories")
    parser.add_argument("--rest-anchor", type=Path, help="Registered identity PNG to display at the opening and ending")
    parser.add_argument("--clean-alpha", action="store_true", help="Clean low-alpha specks on derivative PNGs")
    parser.add_argument("--no-video", action="store_true", help="Only assemble PNG, contact and manifests")
    args = parser.parse_args(argv)
    try:
        report = assemble(args.root, args.action, args.source_dir, args.output,
                          placements_dir=args.placements_dir, selection_path=args.selection,
                          rest_anchor=args.rest_anchor, render_video=not args.no_video, clean_alpha=args.clean_alpha)
    except (OSError, KeyError, TypeError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"assembly error: {error}\n")
    print(json.dumps({key: report[key] for key in ("action_id", "provided_key_drawings", "unique_rgba_frames",
                                                   "exposure_count", "held_exposures", "reference_exposures", "preview")},
                     ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
