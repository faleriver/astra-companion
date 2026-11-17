"""Bake offline walk and jump draft sequences from the registered Closeout art."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
HISTORY = ROOT.parent / "astra-batch04-closeout"
HISTORICAL_SOURCE = HISTORY / "SOURCE"
ACTIONS = {"WALK_001": "walk", "JUMP_LAND_001": "leap"}
REVIEW_NOTES = {
    "WALK_001": {
        "history": "沿用 Closeout 的原画底图、腿鞋与礼服归属、投影骨长和原视角摆臂图块。旧动作短程踏回出发点。",
        "new_controls": "依据新时间轴解算向画面右前进的两次步态循环。镜头只跟随 X，F012、F052 为近跟，F032、F072 为远跟，F092 为近侧制动。",
        "visible_rework": "抽看 F042、F062、F082、F092 时，鞋底和裙衩有可见拉伸或重叠，步幅变大后原有狭窄衣料遮挡范围不足。近鞋跟真实结构在正面原画中被遮住，沿用二维轮廓代理。",
    },
    "JUMP_LAND_001": {
        "history": "沿用 Closeout 的原画底图、腿鞋和裙摆归属、投影骨长。旧雀跃双鞋同时着地，创作相位和新跳跃不同。",
        "new_controls": "依据新时间轴逐帧求解膝和鞋，远鞋 F043 脱离支撑，近鞋 F048 脱离，近跟 F096、远跟 F100 依次接触。",
        "visible_rework": "抽看 F036、F060、F072、F084 时，裙摆下方可见碎边或独立纸片，落地过渡需要重画下摆与足部遮挡。上半身保持低幅参考形变，翅膀和尾巴缺独立惯性。",
    },
}
MAP_SCALE = 1.75
MAP_X = 231
MAP_Y = 329.75
CANVAS = (2048, 3072)
FPS = 24

# The historical package is only imported in memory and is excluded from Python's
# bytecode cache. Historical authoring entry points write their own output and
# are intentionally separate from this draft renderer.
sys.dont_write_bytecode = True
sys.path.insert(0, str(HISTORICAL_SOURCE))
import lower_motion as lower


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def interpolate_at(rows: list[dict], progress: float) -> tuple[dict, dict, dict, dict]:
    index = min((len(rows) - 1) * max(0., min(1., progress)), len(rows) - 1)
    frame = min(math.floor(index), len(rows) - 2)
    weight = index - frame
    before, after = rows[frame:frame + 2]

    def blend(a, b):
        if isinstance(a, list):
            return [blend(x, y) for x, y in zip(a, b, strict=True)]
        return a + weight * (b - a)

    design = {key: blend(value, after["design_pose"][key])
              for key, value in before["design_pose"].items()}
    contacts = {side: {"mode": (before if weight < .5 else after)["foot_contacts"][side]["mode"],
                       "world_xy": blend(before["foot_contacts"][side]["world_xy"],
                                         after["foot_contacts"][side]["world_xy"])}
                for side in ("sl", "sr")}
    return design, contacts, before, after


def bind_locomotion(action_id: str, rows: list[dict], rest: dict):
    def sample(progress):
        design, contacts, before, after = interpolate_at(rows, progress)
        ground = {}
        for plan_side, history_side, direction in (("sl", "left", 1), ("sr", "right", -1)):
            target = contacts[plan_side]
            mode = target["mode"]
            rest_x, rest_y = rest[f"{plan_side}_shoe_xy"]
            x, y = target["world_xy"]
            angle = math.radians(direction * design[f"{plan_side}_shoe_roll_deg"] * .28)
            # The screenshot-side near heel is visually occluded in the exact
            # source. Use the inherited projected pivot for this 2D draft.
            if mode == "heel":
                heel_share = 1.
            elif mode in {"air", "swing"}:
                heel_share = max(0., min(1., -direction * angle / math.radians(4)))
            else:
                heel_share = 0.
            ground[history_side] = lower.FootTarget(
                (x - rest_x) / MAP_SCALE,
                (rest_y - y) / MAP_SCALE,
                angle,
                mode not in {"air", "swing"},
                heel_share,
                mode,
            )
        pelvis_x, pelvis_y = design["pelvis_xy"]
        rest_pelvis_x, rest_pelvis_y = rest["pelvis_xy"]
        travel = ((pelvis_x - rest_pelvis_x + design["camera_x"]) / MAP_SCALE,
                  (pelvis_y - rest_pelvis_y) / MAP_SCALE)
        # Keep the bend projected near the original viewpoint. The plan's yaw
        # is a design cue and does not imply hidden three-dimensional anatomy.
        rotation = math.radians(.32 * design["chest_roll_deg"] + .08 * design["body_yaw_deg"])
        phase = before["pose_phase"] if progress < 1. else after["pose_phase"]
        return travel, rotation, ground, phase

    lower.ACTIONS[ACTIONS[action_id]] = sample


def shape_upper(frame: Image.Image, design: dict, rest: dict, local_root: tuple[float, float]):
    """Weight projected head, chest and wrist targets in the original artwork coordinates."""
    height = 760
    region = frame.crop((0, 0, frame.width, height))
    x, y = np.meshgrid(np.arange(frame.width, dtype=np.float32), np.arange(height, dtype=np.float32))
    delta_x, delta_y = np.zeros_like(x), np.zeros_like(y)
    targets = (
        ("head_xy", 412., 211., 150., 107., .70),
        ("chest_xy", 405., 385., 186., 132., .60),
        ("sl_wrist_xy", 290., 362., 102., 68., .30),
        ("sr_wrist_xy", 640., 580., 106., 78., .32),
    )
    for key, px, py, sx, sy, follow in targets:
        dx = (design[key][0] - rest[key][0]) / MAP_SCALE - local_root[0]
        dy = (design[key][1] - rest[key][1]) / MAP_SCALE - local_root[1]
        influence = np.exp(-.5 * (((x - px) / sx) ** 2 + ((y - py) / sy) ** 2))
        influence *= lower.softness((height - y) / 170.) * follow
        delta_x += dx * influence
        delta_y += dy * influence
    if not np.any(delta_x) and not np.any(delta_y):
        return frame
    pixels = lower.remap(lower.premultiply(np.asarray(region)), x - delta_x, y - delta_y)
    frame.paste(Image.fromarray(pixels), (0, 0))
    return frame


def arm_overlay(frame: Image.Image, overlays: dict, pose: dict, cache: dict):
    left, right = pose["legs"]["left"], pose["legs"]["right"]
    swing = (right["clearancePx"] - left["clearancePx"]) / 90.
    mark = min(overlays["steps"], key=lambda item: abs(item["swing"] - swing))
    for side in ("left", "right"):
        relative = mark[side]
        if relative is None:
            continue
        if relative not in cache:
            with Image.open(HISTORY / "FINAL_ATLAS" / relative) as image:
                cache[relative] = image.convert("RGBA")
        rect = overlays[side]
        frame.paste(cache[relative], (rect["left"], rect["top"]))


def place_art(frame: Image.Image, root_xy: tuple[float, float]) -> Image.Image:
    art = frame.resize((round(frame.width * MAP_SCALE), round(frame.height * MAP_SCALE)),
                       Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", CANVAS)
    canvas.paste(art, (round(MAP_X + MAP_SCALE * root_xy[0]), round(MAP_Y + MAP_SCALE * root_xy[1])))
    return canvas


def validate_and_save(image: Image.Image, path: Path, pixels: set, shapes: set):
    alpha = image.getchannel("A")
    box = alpha.getbbox()
    if not box or alpha.getextrema() != (0, 255) or min(box[0], box[1], CANVAS[0]-box[2], CANVAS[1]-box[3]) < 4:
        raise ValueError(f"{path.name} lacks an intact transparent border")
    pixel_hash = hashlib.sha256(image.tobytes()).hexdigest()
    shape_hash = hashlib.sha256(image.crop(box).tobytes()).hexdigest()
    if pixel_hash in pixels or shape_hash in shapes:
        raise ValueError(f"{path.name} duplicates a frame, including translation")
    pixels.add(pixel_hash)
    shapes.add(shape_hash)
    image.save(path, compress_level=2)
    return box, pixel_hash, shape_hash


def play_video(folder: Path, frames: int) -> dict:
    path = folder / "preview-24fps.mp4"
    args = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-filter_complex_threads", "1",
            "-f", "lavfi", "-i", "color=c=0x212331:s=720x1080:r=24",
            "-framerate", str(FPS), "-i", str(folder / "png/F%04d.png"),
            "-filter_complex", "[1:v]scale=720:1080:flags=lanczos[art];[0:v][art]overlay=shortest=1,format=yuv420p",
            "-c:v", "libx264", "-crf", "20", "-preset", "veryfast", "-threads", "3", "-frames:v", str(frames), str(path)]
    subprocess.run(args, check=True)
    probe = ["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries",
             "stream=width,height,avg_frame_rate,nb_read_frames,duration", "-of", "json", str(path)]
    stream = json.loads(subprocess.check_output(probe))["streams"][0]
    if (int(stream["nb_read_frames"]), stream["avg_frame_rate"]) != (frames, "24/1"):
        raise ValueError("Preview was not encoded as a complete 24 FPS sequence")
    return stream | {"path": path.name, "sha256": digest(path), "background": "#212331"}


def write_delivery(folder: Path, report: dict) -> None:
    phase_frames = {row["phase"]: row["frame_index"] for row in reversed(report["frames"])}
    selected = sorted({0, int(report["frame_count"])-1, *phase_frames.values()})
    columns, width, height = 6, 180, 302
    lines = math.ceil(len(selected) / columns)
    page = Image.new("RGBA", (columns * width, lines * height), "#171a26")
    draw = ImageDraw.Draw(page)
    for index, tick in enumerate(selected):
        row = report["frames"][tick]
        x, y = index % columns * width, index // columns * height
        with Image.open(folder / row["file"]) as frame:
            frame.thumbnail((width, height - 34), Image.Resampling.LANCZOS)
            page.alpha_composite(frame, (x + (width-frame.width)//2, y + 32))
        draw.text((x + 5, y + 5), f"F{tick:04d}  {row['time_s']:.2f}s", fill="#ecebf6")
        draw.text((x + 5, y + 18), row["phase"], fill="#c6c0e2")
    sheet = folder / "contact-sheet.png"
    page.convert("RGB").save(sheet)
    report["contact_sheet"] = {"path": sheet.name, "sha256": digest(sheet), "frames": selected}
    report["visual_review"] = {"source": "selected contact sheet", "official_pass_count": 0,
                               **REVIEW_NOTES[report["action_id"]]}
    manifest = folder / "manifest.json"
    manifest.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    review = folder / "REVIEW_ZH.md"
    notes = report["visual_review"]
    review.write_text(f"# {report['action_id']} 本地试带\n\n"
                      "## 历史绘画与材料\n\n" + notes["history"] + "\n\n"
                      "## 新时间轴\n\n" + notes["new_controls"] + "\n\n"
                      "契约使用 2048×3072 RGBA 与 24 FPS。脚底记录来自二维关节解算，代表投影接触点。"
                      "[逐帧记录](manifest.json) · [动作预览](preview-24fps.mp4)\n\n"
                      "## 目检结果\n\n" + notes["visible_rework"] + " "
                      "全部 PNG 保持候选状态，待进一步修整和连续视觉验收。"
                      "[接触表](contact-sheet.png)\n", encoding="utf-8")
    paths = sorted((*(folder / row["file"] for row in report["frames"]),
                    folder / report["preview"]["path"], sheet, manifest, review))
    (folder / "SHA256SUMS").write_text("".join(f"{digest(path)}  {path.relative_to(folder)}\n" for path in paths))


def make_sequence(action_id: str, folder: Path):
    cv.setNumThreads(1)
    plan = ROOT / "generation/jobs/batch01.jsonl"
    with plan.open(encoding="utf-8") as file:
        rows = [row for line in file if (row := json.loads(line))["action_id"] == action_id]
    if len(rows) != 120 or [r["frame_index"] for r in rows] != list(range(120)):
        raise ValueError(f"Expected 120 consecutive jobs for {action_id}")
    if (folder / "manifest.json").exists():
        raise ValueError("Draft already exists; use a new output directory")
    png = folder / "png"
    png.mkdir(parents=True, exist_ok=True)
    config = json.loads((ROOT / "config/production.json").read_text())
    rest = config["rest_pose"]
    bind_locomotion(action_id, rows, rest)
    source = HISTORY / "BODY_MASTER/normalized-renderer.png"
    original = Image.open(source).convert("RGBA")
    artist = lower.LowerBodyArt(original)
    overlays = json.loads((HISTORY / "FINAL_ATLAS/locomotion.json").read_text())["walkArmOverlays"]
    cache = {}
    entries, pixels, shapes = [], set(), set()
    for index, row in enumerate(rows):
        progress = index / (len(rows) - 1)
        frame, pose = artist.render(ACTIONS[action_id], progress)
        frame = frame.copy()
        design = row["design_pose"]
        if action_id == "WALK_001":
            arm_overlay(frame, overlays, pose, cache)
        world_x, world_y = pose["rootTravelPx"]
        stage = (world_x - design["camera_x"]/MAP_SCALE, world_y)
        shape_upper(frame, design, rest, stage)
        canvas = place_art(frame, stage)
        out = png / f"F{index:04d}.png"
        box, pixel_hash, silhouette_hash = validate_and_save(canvas, out, pixels, shapes)
        entries.append({
            "frame_id": row["frame_id"], "frame_index": index, "time_s": index / FPS,
            "fps": FPS, "period": action_id, "phase": row["pose_phase"], "review_status": "UNKNOWN",
            "file": str(out.relative_to(folder)), "sha256": digest(out), "rgba_sha256": pixel_hash,
            "translation_invariant_rgba_sha256": silhouette_hash, "alpha_bbox": box, "alpha_range": [0, 255],
            "world_root_source_pixels": list(pose["rootTravelPx"]), "stage_root_source_pixels": list(stage),
            "camera_x_canvas_pixels": design["camera_x"],
            "contact_mode": {side: leg["contact"] for side, leg in pose["legs"].items()},
            "projected_contact_x_y": {side: leg["worldContact"] for side, leg in pose["legs"].items()},
            "projected_contact_target_x_y": {side: leg["contactTarget"] for side, leg in pose["legs"].items()},
            "projected_point_clearance_px": {side: leg["clearancePx"] for side, leg in pose["legs"].items()},
            "rig_target_error_source_pixels": {side: leg["targetErrorPx"] for side, leg in pose["legs"].items()},
        })
        if index % 30 == 0:
            print(action_id, f"{index + 1}/120", flush=True)

    video = play_video(folder, len(rows))
    largest_residual = max(math.hypot(*[a-b for a, b in zip(
        entry["projected_contact_x_y"][side], entry["projected_contact_target_x_y"][side], strict=True)])
        for entry in entries for side in ("left", "right"))
    transitions = []
    previous = None
    for entry in entries:
        if entry["contact_mode"] != previous:
            transitions.append({"frame": entry["frame_index"], **entry["contact_mode"]})
            previous = entry["contact_mode"]
    report = {
        "action_id": action_id, "mode": "offline_rendered_draft", "canvas": list(CANVAS),
        "status": "UNKNOWN", "official_pass_count": 0, "fps": FPS, "frame_count": len(entries),
        "unique_rgba_frames": len(pixels), "translation_invariant_unique_rgba_frames": len(shapes),
        "timeline": str(plan.relative_to(ROOT)), "timeline_sha256": digest(plan), "provider_calls": 0,
        "inputs": [{"path": str(path), "sha256": digest(path)} for path in (
            source, HISTORY / "SOURCE/lower_motion.py", HISTORY / "LOWER_BODY/canonical-ownership.json",
            HISTORY / "LOWER_BODY/lower-underpaint.png", HISTORY / "FINAL_ATLAS/locomotion.json")],
        "painting_source": "historical original-space Closeout art and lower ownership, walk arm tiles only for WALK",
        "motion_source": "new authored frame plan samples and per-foot Closeout joint/cloth solves, not old 60Hz frame playback",
        "pose_projection": "old hidden-heel surface proxy, screen-space 2D; authored shoe rotation scaled to source view",
        "largest_projected_contact_residual_source_pixels": largest_residual,
        "contact_transitions": transitions, "preview": video, "frames": entries,
    }
    write_delivery(folder, report)
    print(action_id, f"{len(entries)} frames, {len(shapes)} independently rasterized silhouettes", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=ACTIONS)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--contact-sheet", action="store_true", help="rebuild delivery indexes for an existing sequence")
    opts = parser.parse_args()
    folder = opts.output or ROOT / "drafts" / opts.action
    if opts.contact_sheet:
        report = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
        write_delivery(folder, report)
    else:
        make_sequence(opts.action, folder)


if __name__ == "__main__":
    main()
