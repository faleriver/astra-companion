"""Compile authored action timelines into one explicit generation job per frame."""

from __future__ import annotations

import argparse
from bisect import bisect_right
import hashlib
import json
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]
CONTACT_MODES = {"full", "heel", "toe", "toe_pivot", "swing", "air"}
SUPPORT_MODES = CONTACT_MODES - {"swing", "air"}
ACTION_ID = re.compile(r"[A-Z]+(?:_[A-Z]+)*_[0-9]{3,}")
IDENTITY = (
    "以 SOURCE 锁定 Astra 图二身份，以 MASTER_00 观察真实身体结构，以 MASTER_01 锁定"
    "不对称待机、全身比例和原礼服。保留紫眼、原眼型、银白长发、双角、耳饰、头饰、"
    "白色高领礼服、胸衣交叉纹、腰镂空与盘结、腰链、吊坠与流苏、双飘袖、不对称裙摆、"
    "开衩、刺绣、拖尾、双翼和连续龙尾。绘制一张新的完整全身透明 RGBA PNG。"
    "同时看清头发、双手、鞋、翼尖、尾尖及衣裙。无背景、地面线、投影、文字或特效。"
)


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def tangents(frames: list[int], values: list[float]) -> list[float]:
    """Use monotone Hermite slopes and flat derivatives at static endpoints."""
    widths = [end - start for start, end in zip(frames, frames[1:])]
    slopes = [(b - a) / width for a, b, width in zip(values, values[1:], widths)]
    result = [0.0]
    for i, (previous, following) in enumerate(zip(slopes, slopes[1:])):
        if previous * following <= 0:
            result.append(0.0)
            continue
        w1 = 2 * widths[i + 1] + widths[i]
        w2 = widths[i + 1] + 2 * widths[i]
        result.append((w1 + w2) / (w1 / previous + w2 / following))
    result.append(0.0)
    return result


def sample_track(keyframes: list[list], count: int) -> list:
    """Interpolate each numeric axis independently through authored targets."""
    frames = [entry[0] for entry in keyframes]
    if frames != sorted(set(frames)) or frames[0] != 0 or frames[-1] != count - 1:
        raise ValueError("Every track needs unique ordered ticks including first and last")
    vector = isinstance(keyframes[0][1], list)
    values = [pair[1] if vector else [pair[1]] for pair in keyframes]
    columns = list(zip(*values, strict=True))
    slopes = [tangents(frames, col) for col in columns]
    result = []
    for tick in range(count):
        left = min(bisect_right(frames, tick) - 1, len(frames) - 2)
        width = frames[left + 1] - frames[left]
        t = (tick - frames[left]) / width
        values_at_tick = []
        for axis, axis_slopes in zip(columns, slopes, strict=True):
            a, b = axis[left:left + 2]
            if a == b:
                values_at_tick.append(a)
                continue
            value = (
                (2 * t**3 - 3 * t**2 + 1) * a
                + (t**3 - 2 * t**2 + t) * width * axis_slopes[left]
                + (-2 * t**3 + 3 * t**2) * b
                + (t**3 - t**2) * width * axis_slopes[left + 1]
            )
            values_at_tick.append(round(value, 2))
        result.append(values_at_tick if vector else values_at_tick[0])
    return result


def contact_modes(intervals: list[list], count: int) -> list[str]:
    modes = []
    for start, end, mode in intervals:
        if start != len(modes) or end < start or end >= count or mode not in CONTACT_MODES:
            raise ValueError(f"Invalid contact interval {start}..{end} {mode}")
        modes.extend([mode] * (end - start + 1))
    if len(modes) != count:
        raise ValueError("Foot contact intervals must cover the complete action")
    return modes


def action_timeline(action: dict, config: dict) -> list[dict]:
    action_id = action["id"]
    if ACTION_ID.fullmatch(action_id) is None:
        raise ValueError(f"Invalid action ID {action_id!r}")
    count = action["frame_count"]
    fps = config["canvas"]["fps"]
    rest = config["rest_pose"]
    keys = action["keys"]
    key_ticks = [tick for tick, _, _ in keys]
    if count < 2 or key_ticks != sorted(set(key_ticks)) or key_ticks[0] != 0 or key_ticks[-1] != count - 1:
        raise ValueError(f"Invalid keyframes for {action_id}")
    if any(set(pose) - set(rest) for _, pose, _ in keys):
        raise ValueError(f"Unknown pose attribute in {action_id} keyframes")
    authored_tracks = action.get("tracks", {})
    if set(authored_tracks) - set(rest) - {"camera_x"}:
        raise ValueError(f"Unknown motion track in {action_id}")

    tracks = {}
    for name, default in rest.items():
        keyframes = authored_tracks.get(name)
        if keyframes is None:
            keyframes = [[0, keys[0][1].get(name, default)]]
            keyframes.extend([tick, pose[name]] for tick, pose, _ in keys[1:-1] if name in pose)
            keyframes.append([count - 1, keys[-1][1].get(name, default)])
        tracks[name] = sample_track(keyframes, count)
    cameras = sample_track(authored_tracks.get("camera_x", [[0, 0], [count - 1, 0]]), count)

    contact = action.get("contacts", {})
    foot_modes = {
        side: contact_modes(contact.get(side, [[0, count - 1, "full"]]), count)
        for side in ("sl", "sr")
    }
    phases = action["phases"]
    phase_ticks = [phase[0] for phase in phases]
    if phase_ticks != sorted(set(phase_ticks)) or phase_ticks[0] != 0 or phase_ticks[-1] >= count:
        raise ValueError(f"Invalid phase boundaries for {action_id}")
    if len({phase[1] for phase in phases}) != len(phases):
        raise ValueError(f"Repeated phase ID in {action_id}")

    breakdowns = {(a + b) // 2 for a, b in zip(key_ticks, key_ticks[1:]) if b - a > 1}
    breakdowns.update(phase_ticks)
    breakdowns.update(tick for track in authored_tracks.values() for tick, _ in track)
    breakdowns.update(start for intervals in contact.values() for start, _, _ in intervals)
    breakdowns.difference_update(key_ticks)
    anchor_ticks = sorted(set(key_ticks) | breakdowns)

    frames = []
    for tick in range(count):
        phase_index = bisect_right(phase_ticks, tick) - 1
        phase = phases[phase_index]
        phase_end = phase_ticks[phase_index + 1] if phase_index + 1 < len(phases) else count
        pose = {name: timeline[tick] for name, timeline in tracks.items()}
        feet = {}
        for side, ground_field in (("sl", "ground_y"), ("sr", "far_ground_y")):
            name = f"{side}_shoe_xy"
            x, y = pose[name]
            if action.get("feet_space") == "world":
                world = [x, y]
                pose[name] = [round(x - cameras[tick], 2), y]
            else:
                world = [round(x + cameras[tick], 2), y]
            mode = foot_modes[side][tick]
            feet[side] = {"mode": mode, "canvas_xy": pose[name], "world_xy": world}
            if mode in SUPPORT_MODES:
                if y != config["canvas"][ground_field]:
                    raise ValueError(f"{action_id} F{tick}: {side} contact leaves the floor")
                if tick and foot_modes[side][tick - 1] in SUPPORT_MODES:
                    if world != frames[-1]["foot_contacts"][side]["world_xy"]:
                        raise ValueError(f"{action_id} F{tick}: {side} support slips in world space")
            elif y >= config["canvas"][ground_field]:
                raise ValueError(f"{action_id} F{tick}: {side} air contact is on or below floor")

        role = "key" if tick in key_ticks else "breakdown" if tick in breakdowns else "inbetween"
        bracket = key_ticks if role != "inbetween" else anchor_ticks
        left, right = brackets(bracket, tick)
        depends = [] if role == "key" else [ref_id(action_id, i) for i in (left, right)]
        frames.append({
            "character": config["character"],
            "version": config["version"],
            "batch": config["batch"],
            "action_id": action_id,
            "frame_id": ref_id(action_id, tick),
            "frame_index": tick,
            "fps": fps,
            "time_s": round(tick / fps, 6),
            "pose_phase": phase[1],
            "phase_bounds": [phase[0], phase_end - 1],
            "phase_progress": round((tick - phase[0]) / max(1, phase_end - phase[0] - 1), 4),
            "role": role,
            "source_master": "MASTER_01",
            "references": ["SOURCE", "MASTER_00", "MASTER_01", *depends],
            "depends_on": depends,
            "planned_state": "held",
            "canvas": {"width": config["canvas"]["width"], "height": config["canvas"]["height"]},
            "design_pose": {**pose, "camera_x": cameras[tick]},
            "foot_contacts": feet,
        })

    for row in frames:
        tick = row["frame_index"]
        phase = phases[bisect_right(phase_ticks, tick) - 1]
        previous = frames[tick - 1] if tick else None
        following = frames[tick + 1] if tick + 1 < count else None
        row["neighbor_ids"] = {side: item["frame_id"] if item else None for side, item in (
            ("previous", previous), ("following", following)
        )}
        row["prompt"] = frame_prompt(row, previous, following, action, phase, config["canvas"])
    return frames


def brackets(ticks: list[int], at: int) -> tuple[int, int]:
    i = min(bisect_right(ticks, at) - 1, len(ticks) - 2)
    return ticks[i], ticks[i + 1]


def ref_id(action_id: str, index: int) -> str:
    return f"{action_id}_F{index:04d}"


def frame_prompt(row: dict, previous: dict | None, following: dict | None, action: dict, phase: list, canvas: dict) -> str:
    tick = row["frame_index"]
    _, phase_id, body, hands, feet, costume, wings_tail = phase
    key_ticks = [key[0] for key in action["keys"]]
    left = max(i for i, key_tick in enumerate(key_ticks) if key_tick <= tick)
    right = min(left + 1, len(key_ticks) - 1)
    a_tick, _, a_note = action["keys"][left]
    b_tick, _, b_note = action["keys"][right]
    pose = row["design_pose"]
    contacts = row["foot_contacts"]
    targets = (
        f"头心{pose['head_xy']}，胸心{pose['chest_xy']}，骨盆投影{pose['pelvis_xy']}，"
        f"画面左腕{pose['sl_wrist_xy']}，画面右腕{pose['sr_wrist_xy']}，"
        f"近鞋{pose['sl_shoe_xy']}，远鞋{pose['sr_shoe_xy']}。"
        f"胸骨盆旋向{pose['body_yaw_deg']}°，胸倾{pose['chest_roll_deg']}°，"
        f"头倾{pose['head_roll_deg']}°，近/远膝屈曲目标{pose['sl_knee_flex_deg']}°/"
        f"{pose['sr_knee_flex_deg']}°，近/远鞋滚动目标{pose['sl_shoe_roll_deg']}°/"
        f"{pose['sr_shoe_roll_deg']}°。近/远翼相对原姿开启{pose['sl_wing_open_deg']}°/"
        f"{pose['sr_wing_open_deg']}°。发梢、袖端、裙端、尾尖依次为"
        f"{pose['hair_follow_deg']}°、{pose['sleeve_follow_deg']}°、"
        f"{pose['skirt_follow_deg']}°、{pose['tail_follow_deg']}°；角度是示意目标。"
    )
    shoe_targets = (
        f"近鞋 {contacts['sl']['mode']}，投影世界点{contacts['sl']['world_xy']}。"
        f"远鞋 {contacts['sr']['mode']}，投影世界点{contacts['sr']['world_xy']}。"
        f"跟拍偏移 X {pose['camera_x']}。heel/toe 使用不同接触枢轴，full 保持鞋底固定；"
        "swing/air 不接地。近远鞋是以原画画面左/右命名的连续追踪轨迹。"
    )
    neighbors = []
    for label, neighbor in (("前一帧", previous), ("后一帧", following)):
        if neighbor is None:
            neighbors.append(f"{label}为 MASTER_01 的接片点。")
            continue
        other = neighbor["design_pose"]
        neighbors.append(
            f"{label} {neighbor['frame_id']} 的骨盆{other['pelvis_xy']}、"
            f"画面左/右腕{other['sl_wrist_xy']}/{other['sr_wrist_xy']}、"
            f"两鞋{other['sl_shoe_xy']}/{other['sr_shoe_xy']}。"
        )
    anchor_note = (
        f"随请求提交的两幅动作锚画为 {', '.join(row['depends_on'])}，"
        "插入指定时点，继承可见造型、运动路径和各部件前后遮挡。"
        if row["depends_on"] else "这是主关键画。根据母版、相邻设计目标和本帧构图独立绘制。"
    )
    return "\n".join((
        IDENTITY,
        f"动作 {action['id']} {action['title']}，帧 {row['frame_id']}，"
        f"{row['fps']} FPS 第 {tick} 帧（{row['time_s']:.6f}s）。阶段 {phase_id}，"
        f"阶段进度 {100 * row['phase_progress']:.2f}%。",
        f"镜头 {action['camera']} 制作画布 {canvas['width']}×{canvas['height']}，"
        f"左上原点，统一近侧地面投影 y={canvas['ground_y']}，"
        f"远侧投影 y={canvas['far_ground_y']}，安全留白 {canvas['safe_inset_px']}px。"
        "保持注册比例与完整外轮廓，目标坐标是绘画参考，无需绘制测点。",
        f"本段全身和支撑。{body}{feet}手和袖。{hands}{costume}翼尾。{wings_tail}",
        f"动作要点。{action['focus']}",
        f"本帧设计目标。{targets}",
        f"承重连续性。{shoe_targets}",
        f"跨帧关系。{''.join(neighbors)}",
        f"主姿态互相衔接。F{a_tick:03d} {a_note} F{b_tick:03d} {b_note} {anchor_note}",
        "绘出本时间点的真实新形态；保持手指、有体积的肘和肩腋接缝、胸腰和腿鞋的连续性。单张完整透明图。",
    ))


def compile_jobs(root: Path, config_path: Path) -> list[dict]:
    config = read_json(config_path)
    action_manifest = read_json(root / config["timeline_source"])
    if config["schema"] != 1 or action_manifest["schema"] != 1:
        raise ValueError("Unsupported production or action manifest schema")
    canvas = config["canvas"]
    mapping = canvas["source_mapping"]
    inset = canvas["safe_inset_px"]
    if any(mapping[f"offset_{axis}"] < inset or
           mapping[f"offset_{axis}"] + mapping[f"source_{dimension}"] * mapping["scale"] > canvas[dimension] - inset
           for axis, dimension in (("x", "width"), ("y", "height"))):
        raise ValueError("Source envelope does not fit production canvas with the agreed margins")
    actions = action_manifest["actions"]
    if len({action["id"] for action in actions}) != len(actions):
        raise ValueError("Repeated action identifier")
    jobs = [job for action in actions for job in action_timeline(action, config)]
    if len(jobs) != config["frame_count"]:
        raise ValueError(f"Expected {config['frame_count']} jobs but got {len(jobs)}")
    by_id = {job["frame_id"]: job for job in jobs}
    if len(by_id) != len(jobs) or len({job["prompt"] for job in jobs}) != len(jobs):
        raise ValueError("Frame ID or frame prompt repeated")
    rank = {"key": 0, "breakdown": 1, "inbetween": 2}
    for job in jobs:
        for dep_id in job["depends_on"]:
            dependency = by_id[dep_id]
            if dependency["action_id"] != job["action_id"] or rank[dependency["role"]] >= rank[job["role"]]:
                raise ValueError(f"Invalid dependency {dep_id} for {job['frame_id']}")
        job["prompt_hash"] = hashlib.sha256(job["prompt"].encode()).hexdigest()
    return jobs


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=ROOT / "config/production.json")
    parser.add_argument("--output", type=Path, default=ROOT / "generation/jobs/batch01.jsonl")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    jobs = compile_jobs(ROOT, args.config)
    content = "".join(json.dumps(job, ensure_ascii=False, separators=(",", ":")) + "\n" for job in jobs)
    if args.check:
        if args.output.read_text(encoding="utf-8") != content:
            raise SystemExit(f"Generated queue differs: {args.output}")
    else:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(content, encoding="utf-8")
    print(f"{len(jobs)} independent design jobs across {len({job['action_id'] for job in jobs})} actions")


if __name__ == "__main__":
    main()
