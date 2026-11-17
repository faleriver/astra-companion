"""Render a local full-canvas HEART_001 draft through the preserved V4 drawing engine."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont

FPS = 24
SOURCE_DURATION = 3.65
DRAFT_SOURCE_TIMES = [(0, 0.0), (11, .20), (23, .68), (35, 1.18), (47, 1.56),
                      (59, 1.83), (71, 2.08), (83, 2.78), (95, SOURCE_DURATION)]
BODY_AXES = ("hipShift", "hipTurn", "nearKnee", "farKnee", "spineFlex", "lean", "wing", "tail")
# The support feet stay in their registered shoes. Pelvis carries the torso
# before reaching with the arms, and tail/wing impulses lag the gesture.
BODY_KEYS = [
    (0,  (0, 0, 0, 0, 0, 0, 0, 0)),
    (5,  (-.04, -.02, .02, .03, .015, -.016, -.02, 0)),
    (11, (-.10, -.05, .038, .08, .060, -.04, -.045, .012)),
    (18, (-.05, -.023, .05, .071, .115, -.029, -.020, .043)),
    (29, (.10, .043, .12, .040, .17, .045, .034, -.025)),
    (41, (.25, .085, .18, .028, .195, .115, .074, -.083)),
    (51, (.30, .095, .22, .020, .18, .13, .068, -.112)),
    (60, (.264, .085, .18, .024, .14, .11, .042, -.108)),
    (71, (.21, .058, .14, .03, .115, .082, .030, -.078)),
    (78, (.14, .038, .105, .037, .087, .049, -.030, -.047)),
    (85, (.03, .008, .045, .032, .04, .022, -.042, .039)),
    (91, (0, 0, .003, .003, .005, 0, -.017, .016)),
    (94, (0, 0, 0, 0, 0, 0, 0, 0)),
    (95, (0, 0, 0, 0, 0, 0, 0, 0)),
]
PORTABLE_CAPTURE = """
  report.deterministicTargets = config.targets;
  report.outputMode = 'direct-native-RGBA-character-canvas';
  report.stanceReady = await until(
   () => run("document.querySelector('.white-dragon-static')?.dataset.stanceReady === 'true'"),
   'registered stance input', 15000);
  report.deterministicScreenshots = await run(
   `window.__heartV4.deterministicCapture(${JSON.stringify(config.targets)})`);
  report.errors = (await run('window.__heartV4.errors'))
   .filter(message => message !== 'ResizeObserver loop completed with undelivered notifications.');
  assert.equal(report.errors.length, 0);
  assert.equal(report.blockedNetwork.length, 0);
  report.ok = true;
"""
SAVE_ALPHA = """
  q.savePNG=async name=>{
    const input=q.lastRefs?.canvas;
    if(!input)throw Error('Missing character canvas');
    const pixels=document.createElement('canvas');
    pixels.width=input.width;
    pixels.height=input.height;
    const ctx=pixels.getContext('2d',{alpha:true});
    ctx.drawImage(input,0,0);
    const sample=ctx.getImageData(0,0,1,1).data[3];
    if(sample!==0)throw Error('Canvas corner lacks true transparency: '+sample);
    const blob=await new Promise(resolve=>pixels.toBlob(resolve,'image/png'));
    if(!blob||blob.size>4*1024*1024)throw Error('Native PNG output exceeds bound');
    const bytes=new Uint8Array(await blob.arrayBuffer());
    return await window.heartV4Sink.write({kind:'png',name,bytes});
  };"""


def _interpolate(marks, index, *, smooth):
    for left, right in zip(marks, marks[1:]):
        if left[0] <= index <= right[0]:
            t = (index - left[0]) / (right[0] - left[0])
            if smooth:
                t = t * t * (3 - 2 * t)
            a, b = left[1], right[1]
            if isinstance(a, tuple):
                return tuple(round(x + (y - x) * t, 7) for x, y in zip(a, b))
            return round(a + (b - a) * t, 9)
    raise ValueError(f"Index {index} is outside the authored keyframes")


def targets(plan, *, reference=False):
    output = []
    phase_rows = [row for row in plan if row["action_id"] == "HEART_001"]
    for row in sorted(phase_rows, key=lambda n: n["frame_index"]):
        index = row["frame_index"]
        if row["fps"] != FPS or index != len(output):
            raise ValueError("Non-contiguous HEART_001 plan or unexpected FPS")
        offsets = dict(zip(BODY_AXES, _interpolate(BODY_KEYS, index, smooth=True)))
        output.append({
            "id": f"f{index:03d}", "frameIndex": index, "frameID": row["frame_id"],
            "productionPosePhase": row["pose_phase"], "captureSeconds": index / FPS,
            "sourceSeconds": _interpolate(DRAFT_SOURCE_TIMES, index, smooth=False),
            "offsets": {} if reference else offsets,
            "resetToReference": index in (0, 95),
        })
    if len(output) != 96:
        raise ValueError("This draft requires the 96-exposure HEART_001 plan")
    return output


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_json(path: Path, value) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def replace_once(text: str, before: str, after: str) -> str:
    if text.count(before) != 1:
        raise ValueError(f"Capture hook needs exactly one match for {before[:70]}")
    return text.replace(before, after)


def capture(project: Path, scratch: Path, rows, output: Path) -> dict:
    historical = project / "output/astra-heart-v4/06_REVIEW/native-source"
    build = project / ".runtime/astra-heart-v4/out"
    if not build.is_dir():
        raise ValueError("Preserved V4 renderer build is unavailable")
    config = historical / "config.v4.json"
    subprocess.run(
        [sys.executable, str(historical / "prepare.py"), str(build), str(scratch), str(config)],
        check=True, stdout=subprocess.DEVNULL,
    )
    prep = json.loads((scratch / "preparation.json").read_text())
    staged_config = json.loads(config.read_text())
    staged_config["targets"] = rows
    write_json(scratch / "config.json", staged_config)
    preload = scratch / "out/preload/index.js"
    script, count = re.subn(r"(?m)^  q\.savePNG=async name=>[^\n]+$", SAVE_ALPHA, preload.read_text())
    if count != 1:
        raise ValueError("Could not isolate historical opaque PNG capture")
    preload.write_text(script)
    renderer = scratch / "out" / prep["rendererBundle"]
    source = renderer.read_text()
    source = replace_once(
        source, "    qa.deterministicMode = true;",
        "    qa.deterministicMode = true;\n    drawing.draw(undefined, 0, 20);",
    )
    source = replace_once(
        source, "        drawing.draw({ ...neutralWhiteDragonPerformancePose, ...frame.pose }, 0, 20, frame);",
        """        const at=20+target.captureSeconds;
        const pose={ ...neutralWhiteDragonPerformancePose, ...frame.pose };
        for(const [channel,amount] of Object.entries(target.offsets)){
          if(!Object.hasOwn(pose,channel)||!Number.isFinite(amount)) throw Error('Bad local body channel');
          pose[channel]+=amount;
        }
        if (target.resetToReference) drawing.draw(undefined, 0, at);
        else drawing.draw(pose, 0, at, frame);""",
    )
    renderer.write_text(source)
    native = (historical / "native.cjs").read_text()
    begin = native.index("  report.deterministicTargets = config.targets;")
    end = native.index(" } catch (error) {", begin)
    patched = native[:begin] + PORTABLE_CAPTURE + native[end:]
    (scratch / "native.cjs").write_text(patched)
    env = os.environ.copy()
    for key in ("ELECTRON_RENDERER_URL", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "AC1_PET_CAPTURE"):
        env.pop(key, None)
    env.update({
        "ASTRA_V4_STAGE": str(scratch / "out"), "ASTRA_V4_SCRATCH": str(scratch),
        "XDG_RUNTIME_DIR": str(scratch / "runtime"), "XDG_CONFIG_HOME": str(scratch / "config"),
        "XDG_DATA_HOME": str(scratch / "data"), "XDG_CACHE_HOME": str(scratch / "cache"),
        "XDG_STATE_HOME": str(scratch / "state"),
    })
    electron = project / "apps/desktop/node_modules/electron/dist/electron"
    with (output / "capture.log").open("w") as log:
        subprocess.run(
            [str(electron), "--no-sandbox", "--ozone-platform=x11", "--disable-background-networking",
             "--disable-component-update", "--disable-domain-reliability", "--disable-sync",
             "--no-pings", "--no-first-run", "--host-resolver-rules=MAP * ~NOTFOUND",
             str(scratch / "native.cjs")],
            env=env, stdout=log, stderr=subprocess.STDOUT, check=False, timeout=115,
        )
    report_path = scratch / "result.json"
    if not report_path.is_file():
        raise ValueError("Isolated renderer did not produce capture receipt")
    report = json.loads(report_path.read_text())
    report["preparation"] = prep | {
        "actual_capture_preload_sha256": digest(preload),
        "actual_capture_renderer_sha256": digest(renderer),
        "private_native_runner_sha256": digest(scratch / "native.cjs"),
    }
    write_json(output / "capture.json", report)
    if not report["ok"] or len(report["deterministicScreenshots"]) != len(rows):
        raise ValueError(f"Isolated renderer capture incomplete: {report.get('error')}")
    return report


def crop_registration(native: Image.Image, canvas: dict, *, match_master_a=False) -> dict:
    mapping = canvas["source_mapping"]
    if match_master_a:
        # The historical canvas is emitted at DPR2. Reverse the built renderer's
        # fitDragon placement, excluding its viewport margins. Then apply the
        # same 903×1379 crop placement used by MASTER_01 A, CROSS and WINGS.
        css_width, css_height = native.width / 2, native.height / 2
        width, height = 903, 1379
        bottom = min(52, css_height * .16)
        fit = min(css_width * .92 / width, (css_height - bottom - 8) / (height * 1.035))
        left = css_width - width * fit
        top = 2 * (css_height - bottom - height * fit)
        scale = mapping["scale"] / (2 * fit)
        x, y = mapping["offset_x"], round(mapping["offset_y"] + 21 * mapping["scale"])
        return {
            "source_native_canvas": list(native.size),
            "destination_canvas": [canvas["width"], canvas["height"]],
            "mapping_basis": "inverse fitDragon desktop margin, original crop at MASTER_01 A placement",
            "fixed_scale": scale,
            "original_crop_dimensions": [width, height],
            "native_artwork_left_top": [left, top],
            "destination_artwork_left_top": [x, y],
            "inverse_affine_output_to_native": [1 / scale, 0, left - x / scale,
                                                 0, 1 / scale, top - y / scale],
            "planned_ground_y": canvas["ground_y"],
            "actual_shoe_ground_registered": False,
        }
    ratio = min(native.width / mapping["source_width"], native.height / mapping["source_height"])
    scale = mapping["scale"] / ratio
    return {
        "source_native_canvas": list(native.size),
        "destination_canvas": [canvas["width"], canvas["height"]],
        "destination_size": [round(native.width * scale), round(native.height * scale)],
        "offset_x": mapping["offset_x"], "offset_y": mapping["offset_y"],
        "mapping_basis": "uniform fit of prior native renderer canvas to planned source area",
        "fixed_scale": scale,
        "planned_ground_y": canvas["ground_y"],
        "actual_shoe_ground_registered": False,
    }


def register(image: Image.Image, registration: dict) -> Image.Image:
    if registration.get("inverse_affine_output_to_native"):
        return image.transform(
            tuple(registration["destination_canvas"]), Image.Transform.AFFINE,
            tuple(registration["inverse_affine_output_to_native"]), Image.Resampling.BICUBIC,
        )
    destination = Image.new("RGBA", tuple(registration["destination_canvas"]))
    offset = registration["offset_x"], registration["offset_y"]
    result = image.resize(tuple(registration["destination_size"]), Image.Resampling.LANCZOS)
    destination.paste(result, offset)
    return destination


def pixels_hash(image: Image.Image) -> str:
    foreground = image.getchannel("A")
    region = image.crop(foreground.getbbox())
    mask = region.getchannel("A").point([255] + [0] * 255)
    region.paste((0, 0, 0, 0), mask=mask)
    h = hashlib.sha256(f"{region.width}x{region.height}:".encode())
    h.update(region.tobytes())
    return h.hexdigest()


def render_preview(output: Path, scratch: Path, originals, canvas) -> dict:
    width = 720
    height = round(width * canvas["height"] / canvas["width"] / 2) * 2
    video = output / "HEART_001-local-preview-24fps.mp4"
    rgba_dir = output / "rgba"
    preview_dir = scratch / "preview"
    preview_dir.mkdir()
    slides = []
    for index, row in enumerate(originals):
        with Image.open(rgba_dir / row["file"]) as full:
            slide = full.resize((width, height), Image.Resampling.LANCZOS)
        backdrop = Image.new("RGBA", slide.size, (36, 42, 59, 255))
        backdrop.alpha_composite(slide)
        thumb = backdrop.convert("RGB")
        thumb.save(preview_dir / f"{index:03d}.png")
        if index in {0, 7, 14, 23, 30, 37, 44, 51, 58, 66, 72, 79, 84, 89, 94, 95}:
            slides.append((index, row["historical_phase"], thumb))
    subprocess.run([
        "ffmpeg", "-v", "error", "-nostdin", "-threads", "2", "-filter_threads", "1",
        "-framerate", str(FPS), "-i", str(preview_dir / "%03d.png"),
        "-c:v", "libx264", "-threads", "2", "-crf", "17", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", str(video),
    ], check=True)
    inspected = subprocess.check_output([
        "ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
        "-show_entries", "stream=width,height,avg_frame_rate,nb_read_frames,duration",
        "-of", "json", str(video),
    ], text=True)
    stream = json.loads(inspected)["streams"][0]
    if (stream["avg_frame_rate"], int(stream["nb_read_frames"])) != (f"{FPS}/1", len(originals)):
        raise ValueError(f"Preview cadence differs from exposure manifest: {stream}")
    labels = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 15)
    cell_width, cell_height = 230, 348
    contact_sheet = Image.new("RGB", (cell_width * 4, cell_height * 4), "#26283a")
    draw = ImageDraw.Draw(contact_sheet)
    for index, (at, phase, thumb) in enumerate(slides):
        column, row = index % 4, index // 4
        position = column * cell_width, row * cell_height
        thumb.thumbnail((cell_width - 10, cell_height - 27), Image.Resampling.LANCZOS)
        contact_sheet.paste(thumb, (position[0] + (cell_width - thumb.width) // 2, position[1] + 4))
        draw.text((position[0] + 8, position[1] + cell_height - 22),
                  f"F{at:03d}  {at/FPS:.3f}s  {phase}", font=labels, fill="#efe7fb")
    sheet = output / "contact-sheet.jpg"
    contact_sheet.save(sheet, quality=94)
    return stream | {"file": video.name, "sha256": digest(video), "contact_sheet": sheet.name}


def deliver(output: Path, scratch: Path, canvas: dict, receipt: dict, *, reference=False,
            master_a: Path | None = None) -> dict:
    art = output / "rgba"
    art.mkdir()
    seen = {}
    rows = []
    registration = None
    for sample in receipt["deterministicScreenshots"]:
        source = scratch / f"pose-{sample['id']}.png"
        source_sha = digest(source)
        if source_sha != sample["image"]["sha256"]:
            raise ValueError(f"Renderer receipt digest mismatch for {sample['id']}")
        with Image.open(source, formats=["PNG"]) as raw:
            raw.load()
            if raw.mode != "RGBA" or raw.getchannel("A").getextrema() != (0, 255):
                raise ValueError(f"Invalid native alpha for {sample['id']}")
            if registration is None:
                registration = crop_registration(raw, canvas, match_master_a=master_a is not None)
            if list(raw.size) != registration["source_native_canvas"]:
                raise ValueError("Native canvas changed during capture")
            fingerprint = pixels_hash(raw)
            cached = seen.get(fingerprint)
            image = register(raw, registration) if cached is None else None
        duplicate_of = cached.get("frame_index") if cached else None
        if cached is None:
            name = f"f{sample['frameIndex']:03d}.png"
            path = art / name
            image.save(path, compress_level=3)
            if master_a and sample["frameIndex"] == 0:
                registration.update(check_master_a_registration(image, master_a))
            alpha = image.getchannel("A")
            bounds = list(alpha.getbbox())
            if alpha.getextrema() != (0, 255) or min(
                bounds[0], bounds[1], canvas["width"] - bounds[2], canvas["height"] - bounds[3],
            ) < canvas["safe_inset_px"]:
                raise ValueError(f"Registered art clips or lacks true alpha for {sample['id']}")
            cached = {
                "frame_index": sample["frameIndex"], "file": name, "output_sha256": digest(path),
                "nonzero_alpha_bounds": bounds, "alpha_verified": True,
            }
            seen[fingerprint] = cached
        rows.append({
            "frame_index": sample["frameIndex"], "frame_id": sample["frameID"], "fps": FPS,
            "time_seconds": sample["captureSeconds"], "source_seconds": sample["sourceSeconds"],
            "display_seconds_in_v4": sample["displaySeconds"],
            "planned_pose_phase": sample["productionPosePhase"], "historical_phase": sample["phase"],
            "historical_atlas_selection": sample.get("art"), "authored_offline_body_offsets": sample["offsets"],
            "native_png_sha256": source_sha, "translation_normalized_native_rgba_sha256": fingerprint,
            "alpha_verified": cached["alpha_verified"], "sha256": cached["output_sha256"],
            "nonzero_alpha_bounds": cached["nonzero_alpha_bounds"], "file": cached["file"],
            "repeat_of_frame_index": duplicate_of, "visual_status": "UNKNOWN",
            "counts_toward_batch01": False,
        })
    preview = render_preview(output, scratch, rows, canvas)
    phases = Counter(row["historical_phase"] for row in rows)
    result = {
        "action_id": "HEART_001", "draft": "historical comparison" if reference else "local stance and timing study",
        "fps": FPS, "duration_seconds": len(rows) / FPS, "exposure_count": len(rows),
        "unique_rgba_frames": len(seen), "repeat_exposures": len(rows) - len(seen),
        "visual_pass_count": 0, "frames_contributed_to_batch01": 0,
        "production_queue_written": False, "image_api_requests": 0,
        "historical_pose_set": "Heart V4, assembly source, retimed",
        "renderer": receipt["preparation"]["sourceRendererSHA256"],
        "source_chart": registration, "video": preview, "runtime_phase_counts": dict(phases),
        "frames": rows,
    }
    write_json(output / "manifest.json", result)
    _write_readme(output, result)
    checksums = [
        f"{digest(path)}  {path.relative_to(output).as_posix()}"
        for path in sorted(output.rglob("*")) if path.is_file() and path.name != "SHA256SUMS"
    ]
    (output / "SHA256SUMS").write_text("\n".join(checksums) + "\n")
    return result


def _write_readme(output: Path, result: dict) -> None:
    text = f"""# HEART_001 本地连贯试片

这段试片使用保留的 Astra Heart V4 本机渲染器。前景手指、左右手臂及袖片来自 V4 图集。按新时间轴输入离线手工编排的骨盆移重、双膝屈伸、胸腰、翼尾曲线，保留原有鞋底落位。Electron 使用隔离资料目录并拦截网络。RGBA 从角色画布直接读回。

导出 {result["exposure_count"]} 个 24 FPS 曝光，时长 {result["duration_seconds"]:.2f} 秒。目录包含 {result["unique_rgba_frames"]} 张轮廓归一后互异的透明全身 PNG。{result["repeat_exposures"]} 个精确复用曝光仍按正常时间播放，清单标出原帧。角色等比注册到 2048×3072，注册整体沿用统一偏移和比例。Manifest 记录原生画布哈希、实际历史图格、离线曲线、注册后哈希及保留边界。预览 MP4 加入深色查看底色，透明原件在 `rgba/`。

历史手腕、手指松开和右袖接缝仍须重新审查；肩腋隐藏面与新动作全身分层待制作。本次按实际坐标做固定注册，鞋尖与 V2 两条设计基线的关系待标定。独立画布与已写好的母版使用范围分开保留。所有画面审核为 UNKNOWN，正式第一期累计为 0。

- [24 FPS 试片](HEART_001-local-preview-24fps.mp4)
- [关键阶段画面](contact-sheet.jpg)
- [逐曝光记录](manifest.json)
- [隔离渲染回执](capture.json)
- [SHA-256](SHA256SUMS)
"""
    if result["source_chart"].get("inverse_affine_output_to_native"):
        chart = result["source_chart"]
        text = text.replace("本次按实际坐标做固定注册，鞋尖与 V2 两条设计基线的关系待标定。",
                            f"按实际 `fitDragon` 去除视口留白，统一配准到 A/CROSS/WINGS 的身份基线。"
                            f"静止帧近鞋窗口底边 y={chart['draft_shoe_roi_bottom_y'][0]}，"
                            f"A 同窗口 y={chart['master_a_shoe_roi_bottom_y'][0]}。")
    if result["draft"] == "historical comparison":
        text = text.replace("按新时间轴输入离线手工编排的骨盆移重、双膝屈伸、胸腰、翼尾曲线，保留原有鞋底落位。",
                            "参考版本沿用历史画布动作参数和新时钟映射，作为同帧比较输入。")
    (output / "README_ZH.md").write_text(text)



def check_master_a_registration(image: Image.Image, master_a: Path) -> dict:
    def threshold(image):
        return image.getchannel("A").point([0] * 128 + [255] * 128)

    def footprint(alpha, box):
        sub = alpha.crop(box).getbbox()
        return box[1] + sub[3] - 1 if sub else None

    with Image.open(master_a, formats=["PNG"]) as master:
        if master.size != image.size or master.mode != "RGBA":
            raise ValueError("MASTER_01 A registered plate does not share the draft canvas")
        design = threshold(master)
    measured = threshold(image)
    boxes = ((910, 2635, 993, 2700), (1000, 2530, 1072, 2610))
    master_feet = [footprint(design, box) for box in boxes]
    draft_feet = [footprint(measured, box) for box in boxes]
    disagreement = sum(ImageChops.difference(measured, design).histogram()[1:])
    union = sum(ImageChops.lighter(measured, design).histogram()[1:])
    match = all(a is not None and b is not None and abs(a - b) <= 3
                for a, b in zip(master_feet, draft_feet))
    return {
        "master_a_registered_sha256": digest(master_a),
        "manifest_character_threshold_128": True,
        "draft_alpha_128_bounds": measured.getbbox(), "master_a_alpha_128_bounds": design.getbbox(),
        "silhouette_intersection_over_union": round(1 - disagreement / union, 6),
        "shoe_pixel_sample_windows_xyxy": boxes,
        "master_a_shoe_roi_bottom_y": master_feet, "draft_shoe_roi_bottom_y": draft_feet,
        "actual_shoe_ground_registered": match,
        "scope": "Shoe window alpha extent checked at rest. This is not joint or weight-bearing measurement.",
    }


MEASUREMENT_REGIONS = {
    "upper_body_hands": (700, 760, 1350, 1370),
    "pelvis_and_skirt": (780, 1250, 1470, 1940),
    "visible_thigh_shin": (865, 1670, 1120, 2380),
    "near_shoe": (893, 2475, 995, 2575),
    "far_shoe": (991, 2385, 1107, 2485),
    "right_tail": (1290, 1550, 1740, 2470),
}


def _strongest_channel(left: Image.Image, right: Image.Image) -> Image.Image:
    r, g, b, a = ImageChops.difference(left.convert("RGBa"), right.convert("RGBa")).split()
    return ImageChops.lighter(ImageChops.lighter(r, g), ImageChops.lighter(b, a))


def _region_difference(delta: Image.Image, bounds: tuple) -> dict:
    crop = delta.crop(bounds)
    distribution = crop.histogram()
    pixels = crop.width * crop.height
    return {
        "bounds_xyxy": bounds, "pixel_count": pixels, "pixels_different": pixels - distribution[0],
        "pixels_diff_at_least_8": sum(distribution[8:]),
        "pixels_diff_at_least_24": sum(distribution[24:]),
        "maximum_premultiplied_R_G_B_A_difference_255": crop.getextrema()[1],
    }


def _thumbnail(image: Image.Image, box: tuple, dimensions: tuple) -> Image.Image:
    sample = image.crop(box)
    sample.thumbnail(dimensions, Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", sample.size, "#282e42")
    canvas.alpha_composite(sample)
    return canvas.convert("RGB")


def _audit_sheet(output: Path, samples: list[tuple[int, Image.Image, Image.Image, Image.Image]]) -> str:
    cell_width, cell_height = 320, 560
    columns = 3
    page = Image.new("RGB", (cell_width * columns, cell_height * len(samples)), "#1f2130")
    draw = ImageDraw.Draw(page)
    labels = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 15)
    bounds = (650, 760, 1550, 2595)
    for row, (index, ref, draft, delta) in enumerate(samples):
        diff = Image.new("RGBA", ref.size, "#253047")
        active = delta.point([0] * 8 + [min(220, 70 + n * 2) for n in range(8, 256)])
        diff.paste("#67e3e8", mask=active)
        for column, (label, image) in enumerate(
            zip(("V4 history", "Offline body tracks", "Pixel difference"), (ref, draft, diff)),
        ):
            thumb = _thumbnail(image, bounds, (cell_width - 15, cell_height - 35))
            x = column * cell_width + (cell_width - thumb.width) // 2
            y = row * cell_height
            page.paste(thumb, (x, y + 8))
            draw.text((column * cell_width + 10, y + cell_height - 22),
                      f"F{index:03d}  {label}", font=labels, fill="#eee8fa")
    out = output / "same-time-body-comparison.jpg"
    page.save(out, quality=93)
    return out.name


def audit_reference(output: Path, scratch: Path, study: Path, receipt: dict, canvas: dict) -> dict:
    expected = json.loads((study / "manifest.json").read_text())
    wanted = {0, 11, 23, 35, 47, 51, 59, 71, 79, 86, 94, 95}
    results = []
    art = {}
    prev = None
    changes = []
    for row in expected["frames"]:
        frame_index = row["frame_index"]
        with Image.open(study / "rgba" / row["file"]) as picture:
            picture_small = picture.resize((512, 768), Image.Resampling.LANCZOS).convert("RGBa")
            if frame_index in wanted:
                art[frame_index] = picture.copy()
        if prev is not None:
            differences = _strongest_channel(prev, picture_small)
            changes.append({
                "to_frame_index": frame_index,
                "changed_pixels_at_least_8_in_512x768": sum(differences.histogram()[8:]),
            })
        prev = picture_small
    samples = []
    for sample in receipt["deterministicScreenshots"]:
        index = sample["frameIndex"]
        if index not in wanted:
            continue
        source = scratch / f"pose-{sample['id']}.png"
        same_time = expected["frames"][index]
        if sample["sourceSeconds"] != same_time["source_seconds"]:
            raise ValueError("Reference timing differs from measured draft")
        with Image.open(source, formats=["PNG"]) as raw:
            calibrated = bool(expected["source_chart"].get("inverse_affine_output_to_native"))
            reference = register(raw, crop_registration(raw, canvas, match_master_a=calibrated))
        draft = art[index]
        delta = _strongest_channel(reference, draft)
        results.append({
            "frame_index": index,
            "uses_identical_atlas_selection": sample["art"] == same_time["historical_atlas_selection"],
            "reference_native_sha256": digest(source), "draft_sha256": same_time["sha256"],
            "regions": {name: _region_difference(delta, box) for name, box in MEASUREMENT_REGIONS.items()},
        })
        if index in {11, 51, 79}:
            samples.append((index, reference, draft, delta))
    report = {
        "frame_count_checked": len(receipt["deterministicScreenshots"]),
        "paired_detailed_measurements": results,
        "largest_adjacent_differences": sorted(
            changes, key=lambda row: row["changed_pixels_at_least_8_in_512x768"], reverse=True,
        )[:10],
        "contact_sheet": _audit_sheet(output, samples),
        "definition": "Maximum absolute difference across each premultiplied color or Alpha channel",
        "ground_registration": {"plan_far_shoe_y": 2603, "plan_near_shoe_y": 2690,
                                "lowest_visible_near_shoe_tip_y_approx": 2569,
                                "body_coordinates_match_v2": False,
                                "origin": "Manual check of original stance crop, a visible tip, not a detected skeletal contact"},
        "status": "UNKNOWN",
    }
    write_json(output / "motion-comparison.json", report)
    (output / "SHA256SUMS").write_text("\n".join(
        f"{digest(path)}  {path.name}" for path in sorted(output.iterdir()) if path.is_file()
    ) + "\n")
    return report

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--reference", action="store_true")
    parser.add_argument("--compare-to", type=Path, help="Read this draft and measure a fresh no-offset capture")
    parser.add_argument("--register-to-a", action="store_true", help="Match MASTER_01 A visible placement")
    args = parser.parse_args()
    factory = Path(__file__).resolve().parents[1]
    plan = [json.loads(line) for line in (factory / "generation/jobs/batch01.jsonl").read_text().splitlines()]
    canvas = json.loads((factory / "config/production.json").read_text())["canvas"]
    args.output.mkdir(exist_ok=False, parents=True)
    with tempfile.TemporaryDirectory(prefix="astra-local-heart-") as private:
        scratch = Path(private) / "capture"
        receipt = capture(
            args.project_root.resolve(), scratch, targets(plan, reference=args.reference or bool(args.compare_to)),
            args.output.resolve(),
        )
        if args.compare_to:
            report = audit_reference(args.output.resolve(), scratch, args.compare_to.resolve(), receipt, canvas)
            result = {key: report[key] for key in ("frame_count_checked", "contact_sheet", "status")}
        else:
            master_a = factory / "00_IDENTITY/MASTER_01/candidates/A/registered.png" if args.register_to_a else None
            evidence = deliver(args.output.resolve(), scratch, canvas, receipt, reference=args.reference, master_a=master_a)
            result = {key: evidence[key] for key in (
                "exposure_count", "unique_rgba_frames", "visual_pass_count", "video",
            )}
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
