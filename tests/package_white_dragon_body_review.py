#!/usr/bin/env python3
"""Verify sampled poses and package the editable dressed source and review."""
import hashlib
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


def film(folder, action, filename, filter_graph, metadata):
    path = folder / filename
    # The samples have alpha. A constant matte makes semi-transparent edges
    # reviewable without relying on a video player's black alpha conversion.
    background = f"color=c=0x273247:s={metadata['width']}x{metadata['height']}:r={metadata['fps']}"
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


def package(folder, output):
    capture = read(folder / "capture.json")
    metadata, samples = capture["metadata"], capture["samples"]
    checks = {}
    for action, frames in samples.items():
        require(len(frames) == metadata["duration"] + 1, "Incomplete timeline " + action)
        checks[action] = {
            "exactRestAndReturn": all(frame["pixels"]["original"] == 0 for frame in frames
                                      if frame["arm"] == 0 and frame["leg"] == 0),
            "exactMirroredFrames": all(a["sha256"] == b["sha256"] for a, b in zip(frames, reversed(frames))),
            "reachesVisiblePeak": frames[len(frames) // 2]["pixels"]["original"] > 0,
            "upperNoFlip": all(frame["metrics"]["arm"]["flippedTriangles"] == 0 for frame in frames),
            "lowerNoFlip": all(frame["metrics"]["leg"][part]["flipped"] == 0
                               for frame in frames for part in ("skinMesh", "skirtMesh")),
            "legAnchorGap": max(frame["metrics"]["leg"]["gapPx"] for frame in frames),
            "shoeRigidError": max(frame["metrics"]["leg"]["shoeRigidErrorPx"] for frame in frames),
            "shoeShinAngleGap": max(abs(frame["metrics"]["leg"]["shoeRotationDegrees"]
                                       - frame["metrics"]["leg"]["shinRotationDegrees"]) for frame in frames),
            "rearContactDrift": max(frame["metrics"]["leg"]["rearContactDriftPx"] for frame in frames),
            "maximumKneeSideTravel": max(abs(frame["metrics"]["leg"]["knee"][0] - frames[0]["metrics"]["leg"]["knee"][0])
                                         for frame in frames),
            "minimumSoleClearance": min(frame["metrics"]["leg"]["soleClearancePx"] for frame in frames),
            "firstActiveDelta": next(frame["pixels"]["adjacent"] for frame in frames if frame["arm"] or frame["leg"]),
            "peakAdjacentDelta": max(frame["pixels"]["adjacent"] for frame in frames),
        }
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
    require(all(check["exactRestAndReturn"] and check["exactMirroredFrames"] and check["reachesVisiblePeak"]
                and check["upperNoFlip"] and check["lowerNoFlip"]
                and check["legAnchorGap"] < 1e-5 and check["shoeRigidError"] < 1e-5
                and check["shoeShinAngleGap"] < 5 and check["minimumSoleClearance"] >= -1e-5
                and check["rearContactDrift"] < 1e-5 and check["maximumKneeSideTravel"] < 12
                for check in checks.values()),
            "At least one geometric or source gate failed")


if __name__ == "__main__":
    package(*(Path(arg) for arg in sys.argv[1:]))
