#!/usr/bin/env python3
"""Verify sampled poses and package the editable dressed source and review."""
import hashlib
import html
import json
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from PIL import Image, ImageChops, ImageDraw, ImageFont

from package_white_dragon_arm_torso_art import MIMETYPE, decode_png, encode_png, require, xml_bytes

FONT = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
BG = "#181e2d"
PANEL = "#273247"
INK = "#ede6f6"


def read(path):
    return json.loads(path.read_text())


def package_art(folder):
    layers_path = folder / "art-source"
    manifest = read(layers_path / "manifest.json")
    size = tuple(manifest["canvas"])
    original = decode_png((folder / "original-reference.png").read_bytes())
    image = ET.Element("image", {"version": "0.0.6", "name": "Astra · Reconstructed Body",
                                "w": str(size[0]), "h": str(size[1])})
    stack = ET.SubElement(image, "stack")
    pieces = {}
    rebuilt = Image.new("RGBA", size)
    coverage = Image.new("L", size)
    sections = [(name, layers, False) for name, layers in manifest["supplemental"].items()]
    sections.append(("原画独占分层 · 默认可见", manifest["originals"], True))
    for section, layers, visible in sections:
        group = ET.SubElement(stack, "stack", {"name": section, "isolation": "isolate",
                                             "visibility": "visible" if visible else "hidden"})
        for layer in reversed(layers):
            x, y, w, h = layer["rect"]
            data = (layers_path / layer["file"]).read_bytes()
            png = decode_png(data)
            require(png.size == (w, h), f"Invalid layer {layer['id']}")
            if visible:
                alpha = png.getchannel("A")
                region = coverage.crop((x, y, x + w, y + h))
                require(not ImageChops.logical_and(region.convert("1"), alpha.point(lambda v: 255 if v else 0).convert("1")).getbbox(),
                        f"Overlapping neutral layer {layer['id']}")
                region = ImageChops.lighter(region, alpha.point(lambda v: 255 if v else 0))
                coverage.paste(region, (x, y))
                rebuilt.alpha_composite(png, (x, y))
            key = "data/" + layer["file"]
            require(key not in pieces, f"Duplicate layer {key}")
            pieces[key] = data
            ET.SubElement(group, "layer", {"name": layer["label"], "src": key, "x": str(x), "y": str(y),
                                         "opacity": "1.0", "composite-op": "svg:src-over"})
    require(rebuilt.tobytes() == original.tobytes(), "Neutral layers differ from the prepared original")
    file = folder / "white-dragon-body.ora"
    with ZipFile(file, "w", ZIP_DEFLATED) as archive:
        archive.writestr("mimetype", MIMETYPE, compress_type=ZIP_STORED)
        archive.writestr("stack.xml", xml_bytes(image))
        archive.writestr("mergedimage.png", encode_png(rebuilt))
        thumbnail = rebuilt.copy()
        thumbnail.thumbnail((256, 256), Image.Resampling.LANCZOS)
        archive.writestr("Thumbnails/thumbnail.png", encode_png(thumbnail))
        for name, data in pieces.items():
            archive.writestr(name, data)
    with ZipFile(file) as archive:
        require(not archive.testzip() and archive.infolist()[0].compress_type == ZIP_STORED, "Invalid OpenRaster archive")
        require(len(ET.fromstring(archive.read("stack.xml")).findall(".//layer")) == len(pieces), "Lost editable layer")
        require(decode_png(archive.read("mergedimage.png")).tobytes() == original.tobytes(), "Lost merged pixels")
    return {"visibleLayers": len(manifest["originals"]), "totalLayers": len(pieces), "exactOriginal": True}


def open_frame(folder, action, frame):
    return decode_png((folder / f"{action}-{frame:03}.png").read_bytes())


def crop_frame(image, rect):
    x, y, w, h = (rect[key] for key in ("x", "y", "width", "height"))
    return image.crop((x, y, x + w, y + h))


def place(canvas, content, position, available):
    content.thumbnail(available, Image.Resampling.LANCZOS)
    x, y = position
    canvas.alpha_composite(content, (x + (available[0] - content.width) // 2, y + (available[1] - content.height) // 2))


def sheets(folder, metadata):
    peak = metadata["duration"] // 2
    columns = [("both", 0, "原画站姿"), ("arm", peak, "低位屈肘"),
               ("knee", peak, "前腿弯膝"), ("both", peak, "屈肘与弯膝")]
    headline, label = ImageFont.truetype(FONT, 24), ImageFont.truetype(FONT, 17)
    sheet = Image.new("RGBA", (1240, 1110), BG)
    draw = ImageDraw.Draw(sheet)
    draw.text((20, 12), "Astra 白龙 · 同一原画的静止与活动", fill=INK, font=headline)
    for i, (action, index, name) in enumerate(columns):
        x = 8 + i * 308
        frame = open_frame(folder, action, index)
        draw.text((x + 12, 52), name, fill=INK, font=label)
        for top, height in [(82, 442), (548, 257), (825, 268)]:
            draw.rounded_rectangle((x, top, x + 296, top + height), radius=9, fill=PANEL)
        place(sheet, frame.copy(), (x, 82), (296, 442))
        place(sheet, crop_frame(frame, metadata["crops"]["arm"]), (x, 548), (296, 257))
        place(sheet, crop_frame(frame, metadata["crops"]["knee"]), (x, 825), (296, 268))
    sheet.convert("RGB").save(folder / "dressed-poses.png")
    detail = Image.new("RGBA", (864, 560), BG)
    draw = ImageDraw.Draw(detail)
    draw.text((18, 9), "前腿结构与色阶 · 临时隐藏前裙", fill=INK, font=headline)
    for i, (name, title) in enumerate([("neutral", "原姿"), ("half", "中间屈膝"), ("peak", "最大屈膝")]):
        x = 8 + i * 286
        draw.text((x + 10, 50), title, fill=INK, font=label)
        draw.rounded_rectangle((x, 81, x + 278, 550), radius=9, fill=PANEL)
        frame = decode_png((folder / f"leg-structure-{name}.png").read_bytes())
        place(detail, frame.crop(frame.getbbox()), (x, 81), (278, 469))
    detail.convert("RGB").save(folder / "leg-structure.png")
    shoe = Image.new("RGBA", (744, 361), BG)
    draw = ImageDraw.Draw(shoe)
    draw.text((16, 9), "脚踝与高跟鞋 · 同一动作的三个采样", fill=INK, font=headline)
    for i, (index, name) in enumerate([(0, "原画站姿"), (peak // 2, "中途抬脚"), (peak, "抬脚峰值")]):
        x = 8 + i * 246
        draw.text((x + 10, 48), name, fill=INK, font=label)
        draw.rounded_rectangle((x, 80, x + 236, 352), radius=9, fill=PANEL)
        crop = crop_frame(open_frame(folder, "knee", index), metadata["crops"]["shoe"])
        place(shoe, crop, (x, 80), (236, 272))
    shoe.convert("RGB").save(folder / "ankle-and-shoe.png")
    return ["dressed-poses.png", "leg-structure.png", "ankle-and-shoe.png"]


def film(folder, action, filename, filter_graph, metadata, matte="273247"):
    path = folder / filename
    # The samples have alpha. A constant matte makes semi-transparent edges
    # reviewable without relying on a video player's black alpha conversion.
    background = f"color=c=0x{matte}:s={metadata['width']}x{metadata['height']}:r={metadata['fps']}"
    subprocess.run(["nice", "-n", "12", "ffmpeg", "-v", "error", "-y",
                    "-framerate", str(metadata["fps"]), "-i", str(folder / f"{action}-%03d.png"),
                    "-f", "lavfi", "-i", background, "-filter_complex_threads", "1",
                    "-filter_complex", "[1:v][0:v]overlay=shortest=1," + filter_graph,
                    "-an", "-threads", "2", "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart", str(path)], check=True)
    stream = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                                "stream=width,height,nb_frames,avg_frame_rate", "-of", "json", str(path)]))["streams"][0]
    require(int(stream["nb_frames"]) == metadata["duration"] + 1
            and stream["avg_frame_rate"] == f"{metadata['fps']}/1", f"Video cadence mismatch in {filename}")
    return stream


KEY_LABELS = {"K0": "原画站姿", "K1": "换重中段", "B1": "抬脚过渡", "K2": "允许范围内的最大屈膝"}
CHANNEL_LABELS = {"A": "A · 同投影灰模", "B": "B · 二维纯色肢体轮廓",
                  "C": "C · 皮肤与饰件", "D": "D · 完整角色", "T": "T · 独立绘制目标"}


def retake_image(folder, name):
    return decode_png((folder / f"{name}.png").read_bytes())


def canonical_pixel(point, metadata):
    layout, dpr = metadata["layout"], metadata["view"]["deviceScale"]
    return ((layout["left"] + point[0] * layout["width"] / 903) * dpr,
            (layout["top"] + point[1] * layout["height"] / 1379) * dpr)


def support_overlay(image, state, metadata):
    pose = state["metrics"]
    leg, torso = pose["leg"], pose["torso"]
    support = state.get("support", {})
    mark = ImageDraw.Draw(image)
    front = [support.get("near" + key.title(), leg[key]) for key in ("hip", "knee", "ankle")]
    rear = [support.get("far" + key.title(), leg["rear" + key.title()]) for key in ("hip", "knee", "ankle")]
    for points, color in ((front, "#ffc279"), (rear, "#6aebd6")):
        coordinates = [canonical_pixel(point, metadata) for point in points]
        mark.line(coordinates, fill="#191c2a", width=8)
        mark.line(coordinates, fill=color, width=4)
        for x, y in coordinates:
            mark.ellipse((x - 5, y - 5, x + 5, y + 5), fill=color, outline="#191c2a", width=2)
    chest, pelvis = (canonical_pixel(support.get(name, torso[name]), metadata) for name in ("chest", "pelvis"))
    mark.line((chest, pelvis), fill="#b57bff", width=4)
    for x, y in (chest, pelvis):
        mark.ellipse((x - 6, y - 6, x + 6, y + 6), fill="#b57bff", outline="#191c2a", width=2)
    for field in ("farHeel", "farBall", "nearHeel", "nearBall"):
        point = support.get(field)
        if isinstance(point, list) and len(point) >= 2 and all(isinstance(n, (int, float)) for n in point[:2]):
            x, y = canonical_pixel(point, metadata)
            mark.line((x - 9, y, x + 9, y), fill="#6aebd6" if field.startswith("far") else "#ffc279", width=4)
    return image


def contact_text(state):
    leg = state["metrics"]["leg"]
    if leg["transfer"] == 0:
        return "原画双鞋支点"
    if leg["frontSupporting"]:
        return "后脚接重 · 前鞋仍接触"
    return f"后鞋支撑 · 前鞋离地 {leg['soleClearancePx']:.1f}px"


def retake_sheets(folder, capture):
    metadata, key_samples = capture["metadata"], capture["keySamples"]
    headline, label, tiny = (ImageFont.truetype(FONT, n) for n in (25, 18, 14))
    ids = [key["id"] for key in metadata["keys"]]
    channels = ["A", "B", "C", "D"]
    if any(key.get("target") for key in metadata["keys"]):
        channels.append("T")
    pose_grid = Image.new("RGBA", (1256, 135 + len(channels) * 386), BG)
    draw = ImageDraw.Draw(pose_grid)
    draw.text((17, 12), "Astra 白龙 · 四个动作定格", fill=INK, font=headline)
    draw.text((17, 49), "前腿橙色 · 后支撑腿青色 · 胸廓／骨盆紫色 · 前裙盖住近腿边缘，裙里处于近腿后侧",
              fill=INK, font=tiny)
    for col, key in enumerate(metadata["keys"]):
        pose_id = key["id"]
        x = 12 + col * 310
        state = key_samples[f"{pose_id}-D"]
        draw.text((x + 5, 78), f"{pose_id} · {KEY_LABELS[pose_id]}", fill=INK, font=label)
        draw.text((x + 5, 103), contact_text(state), fill=INK, font=tiny)
        forward = state["metrics"]["leg"]["kneeForwardPx"]
        draw.text((x + 5, 123), f"参考前膝向镜头 {forward:.1f}px", fill=INK, font=tiny)
        for row, channel in enumerate(channels):
            y = 152 + row * 386
            draw.rounded_rectangle((x, y, x + 301, y + 367), 9, fill=PANEL)
            draw.text((x + 11, y + 7), CHANNEL_LABELS[channel], fill=INK, font=label)
            name = f"{pose_id}-{channel}"
            if name not in key_samples:
                draw.text((x + 20, y + 125), "本姿态暂无独立绘制稿", fill=INK, font=tiny)
                continue
            image = retake_image(folder, name)
            if channel == "A":
                support_overlay(image, {**state, "support": key.get("support", {})}, metadata)
            place(pose_grid, image, (x + 4, y + 35), (293, 322))
    pose_grid.convert("RGB").save(folder / "key-poses.png")

    peak = Image.new("RGBA", (1080, 830), BG)
    draw = ImageDraw.Draw(peak)
    draw.text((16, 13), "K2 · 同一最大姿态四通道", fill=INK, font=headline)
    for i, channel in enumerate("ABCD"):
        x, y = 11 + (i % 2) * 535, 54 + (i // 2) * 383
        draw.rounded_rectangle((x, y, x + 522, y + 370), 9, fill=PANEL)
        draw.text((x + 13, y + 7), CHANNEL_LABELS[channel], fill=INK, font=label)
        image = retake_image(folder, f"K2-{channel}")
        if channel == "A":
            support_overlay(image, {**key_samples["K2-D"], "support": metadata["keys"][-1].get("support", {})}, metadata)
        place(peak, image, (x + 20, y + 35), (482, 325))
    peak.convert("RGB").save(folder / "peak-four-channels.png")

    rect = metadata["crops"]["knee"]
    shoe_rect = metadata["crops"]["shoe"]
    correction = Image.new("RGBA", (1080, 495), BG)
    draw = ImageDraw.Draw(correction)
    draw.text((16, 12), "K2 · 关节局部修形开关 · 同姿态同采样", fill=INK, font=headline)
    for i, name in enumerate(("K2-C-off", "K2-C", "K2-D-off", "K2-D")):
        x = 12 + i * 267
        channel = name[3]
        draw.rounded_rectangle((x, 58, x + 252, 481), 9, fill=PANEL)
        draw.text((x + 9, 69), f"{channel} · {'修形关' if name.endswith('-off') else '修形开'}", fill=INK, font=label)
        place(correction, crop_frame(retake_image(folder, name), rect), (x + 6, 106), (240, 361))
    correction.convert("RGB").save(folder / "corrective-comparison.png")

    matte = Image.new("RGBA", (1230, 910), BG)
    draw = ImageDraw.Draw(matte)
    draw.text((16, 12), "K2 · 深浅底检查 · 正常桌宠与关节 200%", fill=INK, font=headline)
    image = retake_image(folder, "K2-D")
    arm = open_frame(folder, "arm", metadata["duration"] // 2)
    normal_size = (metadata["view"]["width"], metadata["view"]["height"])
    groups = (
        (image.resize(normal_size, Image.Resampling.LANCZOS), "完整屈膝 · 100%"),
        (crop_frame(image, rect), "前膝 · 200%"),
        (crop_frame(image, shoe_rect), "鞋与裙底 · 200%"),
        (crop_frame(arm, metadata["crops"]["arm"]), "独立屈肘 · 200%"),
    )
    for row, background in enumerate((PANEL, "#f0edf2")):
        y = 66 + row * 418
        for i, (part, name) in enumerate(groups):
            # The whole frame is displayed at 70% on this evidence sheet so
            # the four views fit together. Local crops retain raw DPR2 pixels.
            x, panel_width = ((10, 370), (387, 213), (607, 254), (868, 349))[i]
            draw.rounded_rectangle((x, y, x + panel_width, y + 405), 9, fill=background)
            draw.text((x + 10, y + 8), name if i else "完整屈膝 · 等比例预览", fill=INK if row == 0 else BG, font=label)
            place(matte, part.copy(), (x + 4, y + 42), (panel_width - 8, 349))
    matte.convert("RGB").save(folder / "two-backgrounds.png")
    files = ["key-poses.png", "peak-four-channels.png", "corrective-comparison.png", "two-backgrounds.png"]
    for name, background in (("dark", PANEL), ("light", "#f0edf2")):
        detail = crop_frame(image, rect)
        plate = Image.new("RGBA", detail.size, background)
        plate.alpha_composite(detail)
        filename = f"peak-knee-200pct-{name}.png"
        plate.convert("RGB").save(folder / filename)
        files.append(filename)
    if "K2-T" in key_samples:
        key = next(key for key in metadata["keys"] if key["id"] == "K2")
        cx, cy, cw, ch = key.get("targetRect", [0, 0, 903, 1379])
        top_left = canonical_pixel((cx, cy), metadata)
        bottom_right = canonical_pixel((cx + cw, cy + ch), metadata)
        box = tuple(round(n) for n in (*top_left, *bottom_right))
        width, height = box[2] - box[0], box[3] - box[1]
        scale = min(2, 310 / width, 420 / height)
        size = (round(width * scale), round(height * scale))
        target = Image.new("RGBA", (722, 546), BG)
        draw = ImageDraw.Draw(target)
        draw.text((15, 10), "K2 · 独立局部彩稿与运行成衣", fill=INK, font=headline)
        draw.text((16, 46), f"原画裁切坐标 [{cx}, {cy}, {cw}, {ch}] · 两张图同一区域、等比例放大", fill=INK, font=tiny)
        for i, (name, description) in enumerate((("K2-T", "独立局部彩稿"), ("K2-D", "运行成衣同一区域"))):
            x = 12 + 354 * i
            draw.rounded_rectangle((x, 76, x + 344, 534), 9, fill=PANEL)
            draw.text((x + 10, 85), description, fill=INK, font=label)
            detail = retake_image(folder, name).crop(box).resize(size, Image.Resampling.LANCZOS)
            target.alpha_composite(detail, (x + (344 - size[0]) // 2, 111 + (420 - size[1]) // 2))
        target.convert("RGB").save(folder / "target-runtime-comparison.png")
        files.append("target-runtime-comparison.png")
    return files


def frame_checks(frames):
    return {
        "exactRestAndReturn": all(f["pixels"]["original"] == 0 for f in frames if f["arm"] == 0 and f["leg"] == 0
                                  and not any((f.get("waist", {}).get("sway", 0), *f.get("waist", {}).get("angles", ())))),
        "exactMirroredFrames": all(a["sha256"] == b["sha256"] for a, b in zip(frames, reversed(frames))),
        "reachesVisiblePeak": frames[len(frames) // 2]["pixels"]["original"] > 0,
        "upperNoFlip": all(frame["metrics"]["arm"]["flippedTriangles"] == 0 for frame in frames),
        "lowerNoFlip": all(frame["metrics"]["leg"][part]["flipped"] == 0
                           for frame in frames for part in ("skinMesh", "skirtMesh")),
        "legAnchorGap": max(f["metrics"]["leg"]["gapPx"] for f in frames),
        "shoeRigidError": max(f["metrics"]["leg"]["shoeRigidErrorPx"] for f in frames),
        "shoeShinAngleGap": max(abs(f["metrics"]["leg"]["shoeRotationDegrees"] - f["metrics"]["leg"]["shinRotationDegrees"])
                                for f in frames),
        "minimumSoleClearance": min(f["metrics"]["leg"]["soleClearancePx"] for f in frames),
        "rearContactDrift": max(f["metrics"]["leg"]["rearContactDriftPx"] for f in frames),
        "maximumKneeSideTravel": max(abs(f["metrics"]["leg"]["knee"][0] - frames[0]["metrics"]["leg"]["knee"][0])
                                     for f in frames),
        "firstActiveDelta": next(f["pixels"]["adjacent"] for f in frames if f["arm"] or f["leg"]),
        "peakAdjacentDelta": max(f["pixels"]["adjacent"] for f in frames),
    }


def checked_frames(check, *, mirrored=True):
    return (not mirrored or check["exactMirroredFrames"]) and all(
        check[key] for key in ("exactRestAndReturn", "reachesVisiblePeak", "upperNoFlip", "lowerNoFlip")) and (
        check["legAnchorGap"] < 1e-5 and check["shoeRigidError"] < 1e-5
        and check["shoeShinAngleGap"] < 5 and check["minimumSoleClearance"] >= -1e-5
        and check["rearContactDrift"] < 1e-5 and check["maximumKneeSideTravel"] < 12)


def review_page(folder, keys):
    options = "".join(f'<option value="{key["id"]}">{key["id"]} · {KEY_LABELS[key["id"]]}</option>' for key in keys)
    channel_options = "".join(f'<option value="{code}">{html.escape(name)}</option>'
                              for code, name in CHANNEL_LABELS.items())
    targets = json.dumps([key["id"] for key in keys if key.get("target")])
    (folder / "index.html").write_text(f"""<!doctype html><html lang="zh"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Astra 白龙 · 姿态返修 Lab</title>
<style>
body{{font:16px system-ui,sans-serif;max-width:960px;margin:auto;padding:20px;color:#eee;background:#181e2d}}
label,select,button{{margin:4px;padding:6px}} a{{color:#a3e4f1}} figure{{margin:10px 0}}
img{{display:block;max-width:100%;width:360px;background:#273247;border-radius:12px}} [hidden]{{display:none!important}}
video{{display:block;max-width:100%;width:360px}} .views{{display:flex;gap:20px;flex-wrap:wrap}}
</style>
<h1>白龙姿态返修 Lab</h1>
<p>A–D 为同姿态通道。T 是单独绘制的候选稿，评审状态见交付记录。</p>
<label>姿态 <select id="pose">{options}</select></label>
<label>通道 <select id="channel">{channel_options}</select></label>
<label>背景 <select id="matte"><option value="#273247">深底</option><option value="#f0edf2">浅底</option></select></label>
<label><input type="checkbox" id="corrective" checked>局部修形</label>
<label><input type="checkbox" id="zoom">200%</label>
<figure><img id="art" alt="当前姿态"><figcaption id="status" aria-live="polite"></figcaption></figure>
<div class="views"><section><h2>独立屈膝</h2><video controls src="knee-60hz.mp4"></video>
<p><a href="knee-30hz.mp4">30 Hz</a> · <a href="knee-200pct-60hz.mp4">膝部放大</a></p></section>
<section><h2>独立屈肘</h2><video controls src="arm-60hz.mp4"></video>
<p><a href="arm-30hz.mp4">30 Hz</a> · <a href="arm-200pct-60hz.mp4">手臂放大</a></p></section></div>
<script>
const select = id => document.getElementById(id), targets = new Set({targets});
function update() {{
  const pose = select('pose').value, channel = select('channel').value;
  const available = channel !== 'T' || targets.has(pose);
  const allowToggle = pose === 'K2' && 'BCD'.includes(channel);
  select('corrective').disabled = !allowToggle;
  const suffix = allowToggle && !select('corrective').checked ? '-off' : '';
  const art = select('art');
  art.hidden = !available;
  if (available) art.src = 'raw/' + pose + '-' + channel + suffix + '.png';
  art.style.background = select('matte').value;
  art.style.width = select('zoom').checked ? '720px' : '360px';
  select('status').textContent = available ? pose + ' / ' + channel : '本姿态暂无独立绘制稿';
}}
document.querySelectorAll('select,input').forEach(node => node.addEventListener('change', update));
select('channel').value = 'D';
update();
</script></html>
""", encoding="utf-8")
    return "index.html"


def package_retake(folder, output, capture):
    metadata = capture["metadata"]
    rate_sets = {60: capture["samples"], 30: capture["alternateSamples"]}
    original = retake_image(folder, "reference-rendered")
    reference_hash = hashlib.sha256((folder / "reference-rendered.png").read_bytes()).hexdigest()
    require(original.size == (metadata["width"], metadata["height"]), "Wrong original reference size")
    checks, raw, films = {}, {"reference-rendered.png"}, {}
    for rate, motions in rate_sets.items():
        end = round(metadata["clipTime"] * rate)
        for action, frames in motions.items():
            name = action if rate == 60 else action + "-30hz"
            require(len(frames) == end + 1, f"Incomplete {action} {rate} Hz capture")
            checks[f"{action}-{rate}hz"] = check = frame_checks(frames)
            check["exactOriginalPngEndpoints"] = all(
                open_frame(folder, name, i).tobytes() == original.tobytes() and frames[i]["sha256"] == reference_hash
                for i in (0, end))
            raw.update(f"{name}-{i:03}.png" for i in (0, end // 2, end))
            info = {**metadata, "fps": rate, "duration": end}
            view = metadata["view"]
            filename = f"{action}-{rate}hz.mp4"
            films[filename] = film(folder, name, filename, f"scale={view['width']}:{view['height']}:flags=lanczos", info)
            if rate == 60:
                filename = f"{action}-200pct-60hz.mp4"
                crop = "crop={width}:{height}:{x}:{y}:exact=1".format(**metadata["crops"][action])
                films[filename] = film(folder, name, filename, crop, info)
    timing = {}
    for action in ("arm", "knee"):
        fast = rate_sets[60][action]
        slow = rate_sets[30][action]
        timing[action] = all(fast[2 * i]["sha256"] == frame["sha256"] for i, frame in enumerate(slow))
    interruption = capture["interruptions"]
    for name, state in interruption.items():
        raw.update(name + suffix for suffix in ("-paused.png", "-start.png", "-return.png"))
        state["sampleCount"] = len(state["samples"])
        state["maximumAdjacentDelta"] = max(f["pixels"]["adjacent"] for f in state["samples"])
    raw.update(name + ".png" for name in capture["keySamples"])
    corrective = {}
    for channel in "BCD":
        pair = (retake_image(folder, "K2-" + channel), retake_image(folder, "K2-" + channel + "-off"))
        difference = ImageChops.difference(*pair)
        corrective[channel] = sum(any(pixel) for pixel in difference.getdata())
    key_contacts, registration = {}, {}
    for key in metadata["keys"]:
        state = capture["keySamples"][key["id"] + "-D"]["metrics"]
        leg = state["leg"]
        key_contacts[key["id"]] = {"frontSupporting": leg["frontSupporting"], "rearDrift": leg["rearContactDriftPx"],
                                   "frontSoleClearance": leg["soleClearancePx"]}
        support = key.get("support", {})
        measured = {field: leg[metric] for field, metric in (("nearHip", "hip"), ("nearKnee", "knee"),
                    ("nearAnkle", "ankle"), ("farHip", "rearHip"), ("farKnee", "rearKnee"), ("farAnkle", "rearAnkle"))}
        registration[key["id"]] = {field: sum((a - b) ** 2 for a, b in zip(point, support[field])) ** .5
                                    for field, point in measured.items() if field in support}
    capture["checks"] = checks
    capture["art"] = package_art(folder)
    capture["comparison"] = {
        "referencePngSha256": reference_hash, "matchingPngsAtSharedTimes": timing,
        "peakCorrectiveChangedPixels": corrective, "matteSamples": [PANEL, "#f0edf2"],
        "keyContacts": key_contacts, "grayToDressedRegistrationPx": registration,
        "visualStatus": "requires visual review", "nativeDesktopStatus": "not tested",
        "combinedActionStatus": "historical clip only",
    }
    files = retake_sheets(folder, capture) + ["white-dragon-body.ora", review_page(folder, metadata["keys"])]
    capture["videos"] = films
    files.extend(films)
    capture["sourceHashes"] = read(folder / "source-hashes.json")
    raw_output = output / "raw"
    raw_output.mkdir(parents=True, exist_ok=True)
    for filename in sorted(raw):
        shutil.copyfile(folder / filename, raw_output / filename)
    for filename in files:
        shutil.copyfile(folder / filename, output / filename)
    shutil.copyfile(folder / "art-source/manifest.json", output / "art-layer-manifest.json")
    artifact_paths = files + ["raw/" + filename for filename in sorted(raw)] + ["art-layer-manifest.json"]
    capture["artifactHashes"] = {name: hashlib.sha256((output / name).read_bytes()).hexdigest() for name in artifact_paths}
    (output / "capture.json").write_text(json.dumps(capture, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"output": str(output), "checks": checks, "comparison": capture["comparison"]}, ensure_ascii=False))
    require(all(checked_frames(check) and check["exactOriginalPngEndpoints"] for check in checks.values())
            and all(timing.values()) and corrective["C"] > 0
            and key_contacts["K0"]["frontSupporting"] and key_contacts["K1"]["frontSupporting"]
            and not key_contacts["K2"]["frontSupporting"]
            and all(state[key] for state in interruption.values()
                    for key in ("pauseExact", "noJumpAtCancel", "exactReturn")),
            "At least one renderer or retake gate failed")


GREETING_LABELS = ("原画站姿", "注意与换重", "小幅屈膝", "低位致意", "主体回收", "稳定原姿")
GREETING_CHANNELS = (("A", "三维人台与衣物代理"), ("B", "二维整身纯色轮廓"),
                     ("C", "露出的皮肤、饰物与鞋"), ("D", "完整角色"))


def coordinated_sheet(folder, keys, channels, filename):
    width, row_height = 204, 308
    sheet = Image.new("RGBA", (6 * width + 16, 100 + row_height * len(channels)), BG)
    draw = ImageDraw.Draw(sheet)
    title, label = ImageFont.truetype(FONT, 23), ImageFont.truetype(FONT, 15)
    draw.text((18, 12), "Astra 白龙 · 全身协同返修评审", font=title, fill=INK)
    for index, key in enumerate(keys):
        x = 8 + index * width
        draw.text((x + 8, 53), f"{key['id']}  {GREETING_LABELS[index]}  {key['seconds']:g}s", font=label, fill=INK)
        for row, (code, name) in enumerate(channels):
            y = 86 + row * row_height
            draw.rounded_rectangle((x, y, x + width - 8, y + row_height - 8), 8, fill=PANEL)
            draw.text((x + 8, y + 4), f"{code} · {name}", font=label, fill=INK)
            place(sheet, retake_image(folder, f"{key['id']}-{code}"), (x, y + 26), (width - 8, row_height - 42))
    sheet.convert("RGB").save(folder / filename)


def coordinated_page(folder, keys):
    key_options = "".join(f'<option value="{key["id"]}">{GREETING_LABELS[i]} · {key["seconds"]:g}s</option>'
                          for i, key in enumerate(keys))
    channel_options = "".join(f'<option value="{code}"{" selected" if code == "D" else ""}>{label}</option>'
                              for code, label in GREETING_CHANNELS)
    (folder / "index.html").write_text(f"""<!doctype html><html lang="zh"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Astra 全身协同评审</title>
<style>
body{{font:16px system-ui,sans-serif;max-width:1000px;margin:auto;padding:24px;background:#181e2d;color:#eee}}
select{{padding:7px;margin:4px}} a{{color:#a3e4f1}} main{{display:flex;gap:28px;flex-wrap:wrap}}
img,video{{display:block;width:360px;max-width:100%;border-radius:10px;background:#273247}}
</style><h1>白龙全身协同评审</h1>
<p>同一镜头的六个关键姿态。当前为离线美术候选。</p><main><section>
<h2>关键姿态</h2><label>时间 <select id="pose">{key_options}</select></label>
<label>通道 <select id="channel">{channel_options}</select></label>
<label>背景 <select id="matte"><option value="#273247">深色</option><option value="#f0edf2">浅色</option></select></label>
<label><input type="checkbox" id="magnify">200%</label>
<label><input type="checkbox" id="baseline" disabled>K3 对照旧权重</label>
<img id="art" alt="当前评审姿态" src="raw/K0-D.png"></section>
<section><h2>完整镜头</h2><video controls preload="metadata" src="greeting-60hz.mp4"></video>
<p><a href="greeting-30hz.mp4">30 Hz 独立采样</a> · <a href="four-channels.png">四通道总览</a> ·
<a href="capture.json">采样记录</a></p></section></main>
<script>
const pose = document.querySelector('#pose'), channel = document.querySelector('#channel');
const art = document.querySelector('#art'), matte = document.querySelector('#matte');
const baseline = document.querySelector('#baseline'), magnify = document.querySelector('#magnify');
function update() {{
  baseline.disabled = pose.value !== 'K3' || channel.value !== 'D';
  const compare = !baseline.disabled && baseline.checked;
  art.src = 'raw/' + pose.value + '-' + channel.value + (compare ? '-off' : '') + '.png';
  art.style.background = matte.value;
  art.style.width = magnify.checked ? '720px' : '360px';
}}
for (const input of [pose, channel, matte, baseline, magnify]) input.addEventListener('change', update);
</script></html>
""", encoding="utf-8")


def package_coordinated(folder, output, capture):
    metadata = capture["metadata"]
    keys = metadata["keys"]
    require([key["id"] for key in keys] == [f"K{i}" for i in range(6)], "Wrong coordinated key identifiers")
    original = retake_image(folder, "reference-rendered")
    rate_sets = {60: capture["samples"]["greeting"], 30: capture["alternateSamples"]["greeting"]}
    checks, films = {}, {}
    for rate, frames in rate_sets.items():
        end = round(metadata["clipTime"] * rate)
        require(len(frames) == end + 1, f"Missing coordinated {rate} Hz frames")
        check = frame_checks(frames)
        del check["exactMirroredFrames"]  # The two sides of the performance are intentionally different.
        name = "greeting" if rate == 60 else "greeting-30hz"
        check["exactOriginalPngEndpoints"] = all(open_frame(folder, name, i).tobytes() == original.tobytes() for i in (0, end))
        check["minimumUpperAreaRatio"] = min(frame["metrics"]["arm"]["minAreaRatio"] for frame in frames)
        waist_metrics = [f["metrics"]["waist"] for f in frames if "waist" in f["metrics"]]
        check["maximumChainLengthErrorPx"] = max(abs(a - b) for frame in waist_metrics
            for a, b in zip(frame["lengths"], frame["restLengths"]))
        check["maximumTasselDegrees"] = max(abs(angle) * 180 / 3.141592653589793 for frame in frames for angle in frame["waist"]["angles"])
        check["tasselsOutlastBody"] = any(not frame["leg"] and not frame["arm"]
            and any(abs(angle) > .001 for angle in frame["waist"]["angles"]) for frame in frames)
        checks[str(rate)] = check
        view = metadata["view"]
        filename = f"greeting-{rate}hz.mp4"
        films[filename] = film(folder, name, filename, f"scale={view['width']}:{view['height']}:flags=lanczos",
                               {**metadata, "fps": rate, "duration": end})
    matching = all(rate_sets[60][2 * i]["sha256"] == frame["sha256"] for i, frame in enumerate(rate_sets[30]))
    six_poses = {key["id"]: rate_sets[60][round(key["seconds"] * 60)]["sha256"]
                 == capture["keySamples"][key["id"] + "-D"]["sha256"] for key in keys}
    viewport = (metadata["view"]["width"], metadata["view"]["height"])
    dpr_one_size = all(retake_image(folder, f"{key['id']}-D1").size == viewport for key in keys)
    dpr_one_rest = retake_image(folder, "K0-D1").tobytes() == retake_image(folder, "K5-D1").tobytes()
    upper_difference = ImageChops.difference(retake_image(folder, "K3-D"), retake_image(folder, "K3-D-off"))
    upper_changed = sum(any(pixel) for pixel in upper_difference.getdata())
    waist_difference = ImageChops.difference(retake_image(folder, "K1-D"), retake_image(folder, "K1-D-no-waist"))
    waist_changed = sum(any(pixel) for pixel in waist_difference.getdata())
    coordinated_sheet(folder, keys, [GREETING_CHANNELS[-1]], "key-poses.png")
    coordinated_sheet(folder, keys, GREETING_CHANNELS, "four-channels.png")
    coordinated_page(folder, keys)
    output.mkdir(parents=True, exist_ok=True)
    raw_output = output / "raw"
    raw_output.mkdir(exist_ok=True)
    raw = sorted(name + ".png" for name in capture["keySamples"]) + ["reference-rendered.png",
        "greeting-stop-start.png", "greeting-stop-finish.png"]
    for name in raw:
        shutil.copyfile(folder / name, raw_output / name)
    files = ["key-poses.png", "four-channels.png", "index.html", *films]
    for name in files:
        shutil.copyfile(folder / name, output / name)
    capture["checks"] = checks
    capture["comparison"] = {"matchingPngsAtSharedTimes": matching, "keyMatchesCapturedFrame": six_poses,
                             "dprOneKeyDimensionsMatch": dpr_one_size, "dprOneExactReturn": dpr_one_rest,
                             "upperCandidateChangedPixels": upper_changed, "waistTrimChangedPixels": waist_changed,
                             "visualStatus": "candidate requires review", "nativeDesktopStatus": "not tested"}
    capture["videos"] = films
    capture["sourceHashes"] = read(folder / "source-hashes.json")
    capture["artifactHashes"] = {name: hashlib.sha256((output / name).read_bytes()).hexdigest()
                                 for name in files + [f"raw/{name}" for name in raw]}
    (output / "capture.json").write_text(json.dumps(capture, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"output": str(output), "checks": checks, "comparison": capture["comparison"]}, ensure_ascii=False))
    stop = capture["interruptions"]["greeting"]
    require(matching and dpr_one_size and dpr_one_rest and upper_changed > 0 and waist_changed > 0
        and stop["exactStopFrame"] and stop["settled"] and stop["exactReturn"] and all(six_poses.values()) and all(
        check["exactOriginalPngEndpoints"] and check["tasselsOutlastBody"] and check["maximumChainLengthErrorPx"] < .001
        and checked_frames(check, mirrored=False)
        for check in checks.values()), "At least one coordinated software check failed")


def package(folder, output):
    capture = read(folder / "capture.json")
    metadata, samples = capture["metadata"], capture["samples"]
    if metadata.get("retake"):
        return package_retake(folder, output, capture)
    if metadata.get("coordinated"):
        return package_coordinated(folder, output, capture)
    checks = {}
    for action, frames in samples.items():
        require(len(frames) == metadata["duration"] + 1, "Incomplete timeline " + action)
        checks[action] = frame_checks(frames)
    capture["checks"] = checks
    capture["art"] = package_art(folder)
    files = sheets(folder, metadata) + ["white-dragon-body.ora"]
    view = metadata["view"]
    films = [(action, f"{action}-60fps.mp4", f"scale={view['width']}:{view['height']}:flags=lanczos")
             for action in ("arm", "knee", "both")]
    for action in ("arm", "knee"):
        rect = metadata["crops"][action]
        films.append((action, f"{action}-200pct-60fps.mp4", "crop={width}:{height}:{x}:{y}:exact=1".format(**rect)))
    films.append(("knee", "ankle-and-shoe-200pct-60fps.mp4",
                  "crop={width}:{height}:{x}:{y}:exact=1".format(**metadata["crops"]["shoe"])))
    capture["videos"] = {filename: film(folder, action, filename, graph, metadata) for action, filename, graph in films}
    files.extend(capture["videos"])
    capture["sourceHashes"] = read(folder / "source-hashes.json")
    capture["artifactHashes"] = {file: hashlib.sha256((folder / file).read_bytes()).hexdigest() for file in files}
    output.mkdir(parents=True, exist_ok=True)
    for file in files:
        shutil.copyfile(folder / file, output / file)
    shutil.copyfile(folder / "art-source/manifest.json", output / "art-layer-manifest.json")
    (output / "capture.json").write_text(json.dumps(capture, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"output": str(output), "checks": checks, "art": capture["art"]}, ensure_ascii=False))
    require(all(checked_frames(check) for check in checks.values()),
            "At least one geometric or source gate failed")


if __name__ == "__main__":
    package(*(Path(arg) for arg in sys.argv[1:]))
