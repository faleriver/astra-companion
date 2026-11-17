"""Produce a deterministic offline DANCE_001 trial from the historical renderer."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw

from .local_heart import (
    PORTABLE_CAPTURE, SAVE_ALPHA, _interpolate, check_master_a_registration, crop_registration,
    digest, pixels_hash, register, replace_once, write_json,
)
from .quality import load_plan

FPS = 24
DURATION = 4.42
BEATS = [(0, 0), (12, .45), (24, 1.04), (36, 1.48), (48, 1.94),
         (60, 2.27), (72, 2.80), (84, 3.57), (95, DURATION)]
# Retune counter-rotation and leg loading on the fixed historical shoe lock.
# These are bounded renderer channels, without physical angle units.
AXES = ("hipShift", "hipTurn", "turn", "headYaw", "spineFlex", "nearKnee", "farKnee", "wing", "tail")
OFFSETS = [
    (0, (0, 0, 0, 0, 0, 0, 0, 0, 0)),
    (12, (.08, -.05, -.10, -.09, -.035, .025, .03, -.06, .08)),
    (24, (-.12, -.09, .11, .04, -.08, .025, .06, -.02, .14)),
    (36, (-.13, .26, .33, .27, -.10, .02, .12, .04, .07)),
    (48, (.10, .32, .38, .31, -.15, .05, .06, .11, -.10)),
    (60, (.12, .22, .24, .21, -.08, .10, .03, .16, -.16)),
    (72, (.23, -.13, -.17, -.14, -.04, .12, .02, .06, -.04)),
    (84, (.16, .08, .05, .043, -.07, .05, -.04, .02, .09)),
    (95, (0, 0, 0, 0, 0, 0, 0, 0, 0)),
]


def targets(root: Path) -> list[dict]:
    plan = sorted((row for row in load_plan(root) if row["action_id"] == "DANCE_001"),
                  key=lambda row: row["frame_index"])
    if len(plan) != 96 or any(row["frame_index"] != index or row["fps"] != FPS for index, row in enumerate(plan)):
        raise ValueError("DANCE_001 requires a contiguous 96-frame plan at 24 FPS")
    return [{
        "id": f"f{index:03d}", "frameIndex": index, "frameID": row["frame_id"],
        "productionPosePhase": row["pose_phase"], "captureSeconds": index / FPS,
        "sourceSeconds": _interpolate(BEATS, index, smooth=False),
        "offsets": dict(zip(AXES, _interpolate(OFFSETS, index, smooth=True))),
        "resetToReference": index in {0, 95},
    } for index, row in enumerate(plan)]


def capture(project: Path, scratch: Path, samples: list[dict], output: Path) -> dict:
    sources = project / "output/astra-heart-v4/06_REVIEW/native-source"
    build = project / ".runtime/astra-heart-v4/out"
    settings = sources / "config.v4.json"
    subprocess.run([sys.executable, str(sources / "prepare.py"), str(build), str(scratch), str(settings)],
                   check=True, stdout=subprocess.DEVNULL)
    prep = json.loads((scratch / "preparation.json").read_text())
    config = json.loads(settings.read_text()) | {"targets": samples}
    write_json(scratch / "config.json", config)
    preload = scratch / "out/preload/index.js"
    script, matches = re.subn(r"(?m)^  q\.savePNG=async name=>[^\n]+$", SAVE_ALPHA, preload.read_text())
    if matches != 1:
        raise ValueError("native character canvas hook not identified")
    preload.write_text(script)
    renderer = scratch / "out" / prep["rendererBundle"]
    source = renderer.read_text()
    if source.count("whiteDragonShows.find(show => show.id === 'heart')") != 2:
        raise ValueError("native action lookup hook not identified")
    source = source.replace("whiteDragonShows.find(show => show.id === 'heart')",
                            "whiteDragonShows.find(show => show.id === 'dance')")
    source = replace_once(source, "const seconds = whiteDragonHeartDisplayTime(target.sourceSeconds);",
                          "const seconds = target.sourceSeconds;")
    source = replace_once(
        source, "        drawing.draw({ ...neutralWhiteDragonPerformancePose, ...frame.pose }, 0, 20, frame);",
        """        const pose={ ...neutralWhiteDragonPerformancePose, ...frame.pose };
        for(const [channel,offset] of Object.entries(target.offsets)){
          if(!Object.hasOwn(pose,channel)||!Number.isFinite(offset)) throw Error('Invalid dance motion channel');
          pose[channel]=Math.max(-1,Math.min(1,pose[channel]+offset));
        }
        const time=20+target.captureSeconds;
        if(target.resetToReference) drawing.draw(undefined, 0, time);
        else drawing.draw(pose, 0, time, frame);""",
    )
    renderer.write_text(source)
    native = (sources / "native.cjs").read_text()
    native = native.replace("report.duration - 3.83", "report.duration - 4.42").replace(
        "Expected original heart clock duration of 3.83 s", "Expected historical dance clock duration of 4.42 s",
    )
    start = native.index("  report.deterministicTargets = config.targets;")
    end = native.index(" } catch (error) {", start)
    native = native[:start] + PORTABLE_CAPTURE + native[end:]
    runner = scratch / "native.cjs"
    runner.write_text(native)
    env = {key: value for key, value in os.environ.items()
           if key not in {"ELECTRON_RENDERER_URL", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "AC1_PET_CAPTURE"}}
    env.update({
        "ASTRA_V4_STAGE": str(scratch / "out"), "ASTRA_V4_SCRATCH": str(scratch),
        "XDG_RUNTIME_DIR": str(scratch / "runtime"), "XDG_CONFIG_HOME": str(scratch / "config"),
        "XDG_DATA_HOME": str(scratch / "data"), "XDG_CACHE_HOME": str(scratch / "cache"),
        "XDG_STATE_HOME": str(scratch / "state"),
    })
    with (output / "capture.log").open("w") as log:
        subprocess.run([str(project / "apps/desktop/node_modules/electron/dist/electron"), "--no-sandbox",
                        "--ozone-platform=x11", "--disable-background-networking", "--disable-component-update",
                        "--disable-domain-reliability", "--disable-sync", "--no-pings", "--no-first-run",
                        "--host-resolver-rules=MAP * ~NOTFOUND", str(runner)],
                       env=env, stdout=log, stderr=subprocess.STDOUT, timeout=115, check=False)
    report = json.loads((scratch / "result.json").read_text())
    report.update(scope="Deterministic render of historical Moonlight Dance in an isolated Electron character canvas",
                  preparation=prep | {"patched_renderer_sha256": digest(renderer),
                                      "patched_preload_sha256": digest(preload), "runner_sha256": digest(runner)})
    write_json(output / "capture.json", report)
    if not report["ok"] or len(report["deterministicScreenshots"]) != len(samples):
        raise ValueError(f"isolated renderer failed: {report.get('error')}")
    return report


def video(output: Path, scratch: Path, rows: list[dict]) -> dict:
    source = scratch / "video_png"
    source.mkdir()
    contact = Image.new("RGB", (800, 626), "#e8e5e2")
    draw = ImageDraw.Draw(contact)
    for index, row in enumerate(rows):
        art = output / "rgba" / row["file"]
        (source / f"{index:03d}.png").symlink_to(art)
        if index not in {0, 12, 24, 36, 48, 60, 72, 84}:
            continue
        with Image.open(art) as image:
            image = image.resize((200, 300), Image.Resampling.LANCZOS)
        slot = index // 12
        x, y = slot % 4 * 200, slot // 4 * 313
        contact.paste(image, (x, y), image.getchannel("A"))
        draw.text((x + 12, y + 284), f"{index:03d} {row['planned_pose_phase']}", fill="#282438")
    contact.save(output / "contact-sheet.jpg", quality=91)
    movie = output / "DANCE_001-local-preview-24fps.mp4"
    subprocess.run([
        "ffmpeg", "-v", "error", "-threads", "2", "-filter_complex_threads", "2",
        "-framerate", "24", "-i", str(source / "%03d.png"),
        "-filter_complex", "color=c=0x242a3b:s=720x1080:r=24[bg];[0:v]scale=720:1080[fg];[bg][fg]overlay",
        "-frames:v", "96", "-an", "-c:v", "libx264", "-threads", "2", "-crf", "18",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(movie),
    ], check=True, timeout=90)
    probe = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=r_frame_rate,nb_frames,duration", "-of", "json", str(movie),
    ])
    stream, = json.loads(probe)["streams"]
    if stream["r_frame_rate"] != "24/1" or int(stream["nb_frames"]) != 96 or float(stream["duration"]) != 4:
        raise ValueError("encoded dance preview is not 96 exposures at 24 FPS")
    return {"file": movie.name, "sha256": digest(movie), "ffprobe": stream}


def assemble(output: Path, scratch: Path, root: Path, receipt: dict) -> dict:
    rgba = output / "rgba"
    rgba.mkdir()
    canvas = json.loads((root / "config/production.json").read_text())["canvas"]
    registration = None
    distinct_native, distinct_output, rows = set(), {}, []
    for sample in receipt["deterministicScreenshots"]:
        source = scratch / f"pose-{sample['id']}.png"
        source_sha = digest(source)
        if source_sha != sample["image"]["sha256"]:
            raise ValueError(f"capture SHA mismatch: {source.name}")
        with Image.open(source, formats=["PNG"]) as native:
            native.load()
            if native.mode != "RGBA" or native.getchannel("A").getextrema() != (0, 255):
                raise ValueError(f"missing native alpha: {source.name}")
            if registration is None:
                registration = crop_registration(native, canvas, match_master_a=True)
            if list(native.size) != registration["source_native_canvas"]:
                raise ValueError("capture dimensions changed")
            distinct_native.add((native.getchannel("A").getbbox(), pixels_hash(native)))
            pixels = register(native, registration)
        alpha = pixels.getchannel("A")
        bounds = alpha.getbbox()
        if alpha.getextrema() != (0, 255) or min(bounds[0], bounds[1], pixels.width - bounds[2], pixels.height - bounds[3]) < 12:
            raise ValueError("registered dance frame is clipped or lacks true alpha")
        fingerprint = pixels_hash(pixels)
        # Keep placements distinct even when the tightly cropped pixels match.
        placed_pixels = (bounds, fingerprint)
        repeated = distinct_output.get(placed_pixels)
        if repeated is None:
            selected = rgba / f"{sample['id']}.png"
            pixels.save(selected, compress_level=2)
            repeated = {"frame_index": sample["frameIndex"], "sha256": digest(selected), "file": selected.name}
            distinct_output[placed_pixels] = repeated
        rows.append({
            "frame_index": sample["frameIndex"], "frame_id": sample["frameID"], "fps": FPS,
            "time_seconds": sample["captureSeconds"], "source_seconds": sample["sourceSeconds"],
            "planned_pose_phase": sample["productionPosePhase"], "historical_phase": sample["phase"],
            "authored_offline_body_offsets": sample["offsets"], "native_png_sha256": source_sha,
            "registered_alpha_pixel_sha256": fingerprint, "nonzero_alpha_bounds": list(bounds),
            "alpha_verified": True, "sha256": repeated["sha256"], "file": repeated["file"],
            "repeat_of_frame_index": repeated["frame_index"] if repeated["frame_index"] != sample["frameIndex"] else None,
            "visual_status": "UNKNOWN", "counts_toward_batch01": False,
        })
    master_a = root / "00_IDENTITY/MASTER_01/candidates/A/registered.png"
    with Image.open(rgba / rows[0]["file"], formats=["PNG"]) as rest:
        ground_registration = check_master_a_registration(rest, master_a)
    registration["actual_shoe_ground_registered"] = ground_registration["actual_shoe_ground_registered"]
    report = {
        "action_id": "DANCE_001", "draft": "offline Moonlight Dance weight-transfer study",
        "fps": FPS, "duration_seconds": 4, "exposure_count": len(rows), "unique_rgba_frames": len(distinct_output),
        "distinct_native_pixel_samples": len(distinct_native), "repeat_exposures": len(rows) - len(distinct_output),
        "visual_pass_count": 0, "frames_contributed_to_batch01": 0, "production_queue_written": False,
        "image_api_requests": 0, "source": receipt["preparation"],
        "source_chart": registration, "ground_registration": ground_registration,
        "video": video(output, scratch, rows), "frames": rows,
        "limitations": ["historical foot locks preserve both registered shoes", "no newly drawn stepping/contact sequence",
                        "normalized body/neck projection, no verified 30-degree full-body turn", "formal identity unapproved"],
    }
    write_json(output / "manifest.json", report)
    (output / "README_ZH.md").write_text(f"""# DANCE_001 离线移重试片

从历史「月下小舞」的真实 Electron 角色画布逐帧读回 RGBA。先把原 4.42 秒曲线分段映射到新舞蹈设计的八个节拍，再给髋部移重、胸髋反扭、头部跟转、双膝和翼尾加九条本地曲线。采样稿通过独立 Electron 配置渲染，网络入口封闭。正式桌宠使用自己的构建与配置。

预览 4.00 秒、24 FPS、96 个曝光。逐一核对并保存 {report['unique_rgba_frames']} 张独立透明 PNG，{report['repeat_exposures']} 个曝光复用已有图。按历史原画裁切和 fitDragon 画布布局反算注册到 2048×3072。原姿鞋底窗口实测 {ground_registration['draft_shoe_roi_bottom_y']}，A 参考为 {ground_registration['master_a_shoe_roi_bottom_y']}。MP4 添加深底用于检视。Manifest 保存每个曝光的哈希、源时间、实际历史阶段、设计阶段和曲线偏移。

历史渲染锁住两只鞋底，仍需制作换脚、前掌支撑旋转、落点及连续遮挡。现有二维体轴和头部变形仍需替换近三分之四转身作画并验角，服装开衩、裙摆惯性和手指弧线待细化。视觉审核 UNKNOWN，本试带计入正式批次 0 帧。

- [24 FPS 试片](DANCE_001-local-preview-24fps.mp4)
- [阶段联系表](contact-sheet.jpg)
- [逐曝光记录](manifest.json)
- [隔离渲染回执](capture.json)
""", encoding="utf-8")
    checksum = output / "SHA256SUMS"
    checksum.write_text("".join(f"{digest(file)}  {file.relative_to(output).as_posix()}\n"
                                for file in sorted(output.rglob("*")) if file.is_file() and file != checksum))
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    output = args.output.resolve()
    output.mkdir(exist_ok=False, parents=True)
    with TemporaryDirectory(prefix="astra-dance-offline-") as private:
        stage = Path(private) / "capture"
        receipt = capture(args.project_root.resolve(), stage, targets(root), output)
        result = assemble(output, stage, root, receipt)
    print(json.dumps({key: result[key] for key in ("exposure_count", "unique_rgba_frames", "video")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
