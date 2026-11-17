"""Build independently editable D4 shoulder and elbow material from the retained paint study."""

from hashlib import file_digest
from io import BytesIO
import json
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parent
MASTER = ROOT.parent.parent / "candidates" / "D4" / "candidate.png"
ORIGINAL_CROP = (140, 248, 868, 855)
SOURCE_ATTEMPT = ROOT / "attempt-01" / "raw.png"

# Rows contain y, first x and last x in the D4 upper-body reference crop.
# These describe the visible paint borders and the working overlap near each cuff.
LEFT = (
    (112, 294, 302), (117, 277, 297), (120, 259, 295), (124, 251, 297),
    (130, 246, 299), (140, 239, 296), (150, 235, 292), (160, 232, 298),
    (170, 230, 291), (180, 230, 286), (190, 229, 284), (200, 226, 282),
    (210, 222, 275), (220, 218, 271), (230, 215, 267), (240, 212, 261),
    (250, 209, 255), (260, 206, 249), (270, 202, 243), (280, 196, 238),
    (290, 188, 233), (300, 177, 229), (310, 169, 225), (320, 162, 218),
    (330, 156, 211), (340, 151, 206), (350, 146, 198), (360, 141, 189),
    (370, 136, 180), (380, 130, 172), (390, 125, 163), (400, 119, 155),
    (410, 113, 147), (413, 111, 145),
)
RIGHT = (
    (112, 431, 437), (116, 434, 452), (120, 434, 469), (124, 433, 478),
    (130, 431, 484), (140, 436, 491), (150, 441, 495), (160, 435, 498),
    (170, 439, 499), (180, 443, 500), (190, 446, 500), (200, 448, 503),
    (210, 451, 508), (220, 457, 511), (230, 462, 514), (240, 467, 517),
    (250, 472, 519), (260, 478, 522), (270, 484, 526), (280, 490, 531),
    (290, 495, 540), (300, 498, 551), (310, 502, 558), (320, 509, 564),
    (330, 514, 569), (340, 520, 574), (350, 527, 578), (360, 535, 583),
    (370, 543, 589), (380, 552, 594), (390, 561, 600), (400, 569, 606),
    (410, 577, 613), (413, 579, 614),
)


def rgba(path):
    with Image.open(path) as image:
        return image.convert("RGBA")


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def png(image):
    buffer = BytesIO()
    image.save(buffer, "PNG")
    return buffer.getvalue()


def isolate(registered, outline):
    supersampling = 4
    mask = Image.new("L", tuple(value * supersampling for value in registered.size))
    vertices = [(left, y) for y, left, _ in outline]
    vertices.extend((right, y) for y, _, right in reversed(outline))
    ImageDraw.Draw(mask).polygon(
        [(x * supersampling, y * supersampling) for x, y in vertices], fill=255
    )
    mask = mask.resize(registered.size, Image.Resampling.LANCZOS)

    # Trim hair contamination at the shoulder rim. Warm dark crease strokes
    # and anti-aliasing are retained, including the overlap at each forearm.
    red, green, blue, original_alpha = registered.split()
    blue_over_red = ImageChops.subtract(blue, red)
    blue_over_green = ImageChops.subtract(blue, green)
    blue_hair = ImageChops.multiply(
        blue_over_red.point([0] * 12 + [255] * 244),
        blue_over_green.point([0] * 18 + [255] * 238),
    )
    mask = ImageChops.multiply(mask, ImageChops.invert(blue_hair))
    isolated = registered.copy()
    isolated.putalpha(ImageChops.multiply(original_alpha, mask))
    return isolated


def on_master_canvas(crop, size):
    plane = Image.new("RGBA", size)
    plane.paste(crop, ORIGINAL_CROP[:2])
    return plane


def build_ora(path, master, left, right, source):
    names = (
        ("画面右 · 袖下肩腋与肘", right, True),
        ("画面左 · 袖下肩腋与肘", left, True),
        ("补绘全图参考 · 隐藏", source, False),
        ("D4 原始参考 · 隐藏", master, False),
    )
    merged = Image.alpha_composite(left, right)
    model = ET.Element("image", w=str(master.width), h=str(master.height), name="D4 袖下结构候选")
    stack = ET.SubElement(model, "stack")
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as package:
        package.writestr("mimetype", "image/openraster", compress_type=ZIP_STORED)
        for index, (label, plane, visible) in enumerate(names):
            file = f"data/layer-{index}.png"
            ET.SubElement(
                stack, "layer", name=label, src=file, x="0", y="0",
                opacity="1.0", **{"composite-op": "svg:src-over"},
                visibility="visible" if visible else "hidden",
            )
            package.writestr(file, png(plane))
        package.writestr("stack.xml", ET.tostring(model, encoding="utf-8", xml_declaration=True))
        package.writestr("mergedimage.png", png(merged))
        preview = merged.copy()
        preview.thumbnail((256, 256))
        package.writestr("Thumbnails/thumbnail.png", png(preview))

    with ZipFile(path) as package:
        assert package.testzip() is None
        items = ET.fromstring(package.read("stack.xml")).find("stack")
        visible = Image.new("RGBA", master.size)
        for item in reversed(list(items)):
            with Image.open(BytesIO(package.read(item.attrib["src"]))) as layer:
                pixels = layer.convert("RGBA")
                assert pixels.size == master.size
                if item.attrib["visibility"] == "visible":
                    visible.alpha_composite(pixels)
        with Image.open(BytesIO(package.read("mergedimage.png"))) as image:
            # Composition can leave different hidden RGB in zero-alpha pixels.
            assert visible.convert("RGBa").tobytes() == image.convert("RGBa").tobytes()
        assert len(items) == 4
    return merged


def compose_review(original, study, arms):
    panels = (
        ("01  D4 reference", original),
        ("02  Generated study, registered", study),
        ("03  Two independent painted planes", arms),
        ("04  Registered overlay", Image.alpha_composite(original, arms)),
    )
    base = Image.new("RGB", (1200, 1040), "#222631")
    draw = ImageDraw.Draw(base)
    for index, (label, image) in enumerate(panels):
        row, column = divmod(index, 2)
        x, y = column * 600, row * 520
        clean = Image.new("RGBA", image.size, "#3a3c48")
        clean.alpha_composite(image)
        clean.thumbnail((596, 493))
        base.paste(clean, (x + (600 - clean.width) // 2, y + 24))
        draw.text((x + 8, y + 5), label, fill="#ffffff")
    return base


def main():
    master = rgba(MASTER)
    original = master.crop(ORIGINAL_CROP)
    raw = rgba(SOURCE_ATTEMPT)
    study = raw.resize(original.size, Image.Resampling.LANCZOS)

    left_crop = isolate(study, LEFT)
    right_crop = isolate(study, RIGHT)
    assert ImageChops.multiply(left_crop.getchannel("A"), right_crop.getchannel("A")).getbbox() is None
    left = on_master_canvas(left_crop, master.size)
    right = on_master_canvas(right_crop, master.size)
    registered = on_master_canvas(study, master.size)

    for file, plane in (
        ("screen-left-shoulder-elbow.png", left),
        ("screen-right-shoulder-elbow.png", right),
    ):
        plane.save(ROOT / file)
    ora = ROOT / "D4-shoulder-elbow-structure.ora"
    merged = build_ora(ora, master, left, right, registered)
    compose_review(original, study, merged.crop(ORIGINAL_CROP)).save(ROOT / "D4-comparison.png")

    assets = (
        "screen-left-shoulder-elbow.png", "screen-right-shoulder-elbow.png",
        "D4-shoulder-elbow-structure.ora", "D4-comparison.png",
    )
    report = {
        "status": "UNKNOWN",
        "description_zh": "原姿 D4 正面下的左右袖内肩臂推绘。肩根、肘窝延续 D4 现有可见段。选择 01 的腋线和肘部体积，02 保留作历史备选。",
        "scope_zh": "两张真实可编辑画片有独立非重叠 Alpha，按原尺寸配准。深侧肩腋、背后结构和独立曲面尚待验证，未标绑定关节中心。这里没有替换生产 D4。",
        "master_sha256": digest(MASTER),
        "raw_attempt_sha256": digest(SOURCE_ATTEMPT),
        "reference_crop_xyxy_in_D4": list(ORIGINAL_CROP),
        "native_D4_canvas": list(master.size),
        "generation_raw_canvas": list(raw.size),
        "registration": {
            "method": "Resample the selected source to the exact reference crop and insert at its known origin.",
            "resize": list(original.size),
            "paste_offset": list(ORIGINAL_CROP[:2]),
            "reference_patch_deltas_xy_after_resize": {
                "collar_crest": [0, 0], "screen_left_cuff": [0, 0], "screen_right_cuff": [0, 0],
                "center_cutout": [0, 0], "screen_left_waist_knot": [0, 0], "screen_right_waist_knot": [0, 1],
                "screen_left_finger_root": [0, 0], "screen_right_finger_root": [1, 1],
                "nose_to_jaw": [0, 0], "earring": [0, 0],
            },
        },
        "editable_plane_bounds_in_D4": {
            "screen_left": list(left.getchannel("A").getbbox()),
            "screen_right": list(right.getchannel("A").getbbox()),
        },
        "ora_quality": {"plane_count": 4, "visible_independent_painted_planes": 2, "all_RGBA_read_back": True, "visible_stack_recomposite_matches": True},
        "articulated_elbow_center": {"screen_left": None, "screen_right": None},
        "asset_sha256": {name: digest(ROOT / name) for name in assets},
    }
    (ROOT / "STRUCTURE_REVIEW.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
