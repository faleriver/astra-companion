"""Build two transparent D4 wing-root candidates from the retained wing study."""

from hashlib import file_digest
from io import BytesIO
from pathlib import Path
import json
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent
MASTER = ROOT.parent.parent / "candidates" / "D4" / "candidate.png"
ATTEMPT = ROOT / "attempt-01" / "raw.png"
CROP = (43, 288, 968, 908)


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


def trim_matte(image):
    alpha = image.getchannel("A")
    edge = alpha.point([0] * 32 + [255] * 224).filter(ImageFilter.MaxFilter(7))
    coverage = alpha.point([0] * 7 + [255] * 249)
    mask = ImageChops.multiply(edge, coverage)
    interior = alpha.filter(ImageFilter.MinFilter(3)).point([0] * 251 + [255] * 5)
    cleaned = image.copy()
    cleaned.putalpha(ImageChops.lighter(ImageChops.multiply(alpha, mask), interior))
    return cleaned


def ramp(position, clear, opaque):
    value = (position - clear) / (opaque - clear)
    return round(255 * max(0, min(1, value)))


def root_plane(study, *, x_clear, x_opaque, offset):
    image = Image.new("RGBA", study.size)
    image.paste(study, offset)
    width, height = image.size
    x_mask = Image.new("L", (width, 1))
    x_mask.putdata([ramp(x, x_clear, x_opaque) for x in range(width)])
    y_mask = Image.new("L", (1, height))
    y_mask.putdata([ramp(y, 309, 275) for y in range(height)])
    fade = ImageChops.multiply(x_mask.resize(image.size), y_mask.resize(image.size))
    # Keep only this side of the study. Another wing is stored independently.
    side = Image.new("L", image.size)
    draw = ImageDraw.Draw(side)
    if x_clear < x_opaque:
        draw.rectangle((0, 0, width // 2 - 1, height - 1), fill=255)
    else:
        draw.rectangle((width // 2, 0, width - 1, height - 1), fill=255)
    alpha = ImageChops.multiply(image.getchannel("A"), ImageChops.multiply(fade, side))
    image.putalpha(alpha)
    return image


def on_master(plane, size):
    full = Image.new("RGBA", size)
    full.paste(plane, CROP[:2])
    return full


def write_ora(path, master, left, right, study):
    layers = (
        ("画面右 · 推绘翼根", right, True),
        ("画面左 · 推绘翼根", left, True),
        ("D4 正面原图 · 隐藏参考", master, False),
        ("翼骨补绘源 · 隐藏参考", study, False),
    )
    merged = Image.alpha_composite(left, right)
    model = ET.Element("image", w=str(master.width), h=str(master.height), name="D4 左右翼根候选")
    stack = ET.SubElement(model, "stack")
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as package:
        package.writestr("mimetype", "image/openraster", compress_type=ZIP_STORED)
        for index, (name, image, visible) in enumerate(layers):
            file = f"data/layer-{index}.png"
            ET.SubElement(
                stack, "layer", name=name, src=file, x="0", y="0",
                opacity="1.0", **{"composite-op": "svg:src-over"},
                visibility="visible" if visible else "hidden",
            )
            package.writestr(file, png(image))
        package.writestr("stack.xml", ET.tostring(model, encoding="utf-8", xml_declaration=True))
        package.writestr("mergedimage.png", png(merged))
        thumbnail = merged.copy()
        thumbnail.thumbnail((256, 256))
        package.writestr("Thumbnails/thumbnail.png", png(thumbnail))
    with ZipFile(path) as package:
        assert package.testzip() is None
        read_stack = ET.fromstring(package.read("stack.xml")).find("stack")
        assert len(read_stack) == 4
        recomposed = Image.new("RGBA", master.size)
        for layer in reversed(list(read_stack)):
            with Image.open(BytesIO(package.read(layer.attrib["src"]))) as decoded:
                pixels = decoded.convert("RGBA")
                pixels.load()
                assert pixels.size == master.size
                if layer.attrib["visibility"] == "visible":
                    recomposed.alpha_composite(pixels)
        with Image.open(BytesIO(package.read("mergedimage.png"))) as decoded:
            assert recomposed.convert("RGBa").tobytes() == decoded.convert("RGBa").tobytes()
    return merged


def comparison(original, study, candidate):
    highlight = Image.new("RGBA", original.size, (241, 160, 63, 0))
    highlight.putalpha(candidate.getchannel("A").point(lambda v: round(v * 0.53)))
    panels = (
        ("01 D4 original visible bones", original),
        ("02 Generated reference behind the body", study),
        ("03 Independent root layers with seam overlap", candidate),
        ("04 D4 coordinate check, inferred roots highlighted", Image.alpha_composite(original, highlight)),
    )
    sheet = Image.new("RGB", (1360, 974), "#232630")
    draw = ImageDraw.Draw(sheet)
    for index, (caption, art) in enumerate(panels):
        row, column = divmod(index, 2)
        x, y = column * 680, row * 487
        flat = Image.new("RGBA", art.size, "#393c47")
        flat.alpha_composite(art)
        flat.thumbnail((674, 450))
        sheet.paste(flat, (x + (680 - flat.width) // 2, y + 25))
        draw.text((x + 8, y + 5), caption, fill="white")
    return sheet


def main():
    master = rgba(MASTER)
    original = master.crop(CROP)
    raw = rgba(ATTEMPT)
    study = trim_matte(raw.resize(original.size, Image.Resampling.LANCZOS))

    left_crop = root_plane(study, x_clear=162, x_opaque=199, offset=(-5, 3))
    right_crop = root_plane(study, x_clear=761, x_opaque=727, offset=(-7, 4))
    left_alpha, right_alpha = left_crop.getchannel("A"), right_crop.getchannel("A")
    assert left_alpha.getbbox() and right_alpha.getbbox()
    assert ImageChops.multiply(left_alpha, right_alpha).getbbox() is None

    left = on_master(left_crop, master.size)
    right = on_master(right_crop, master.size)
    left.save(ROOT / "screen-left-wing-root.png")
    right.save(ROOT / "screen-right-wing-root.png")
    ora = ROOT / "D4-wing-root-structure.ora"
    merged = write_ora(ora, master, left, right, on_master(study, master.size))
    comparison(original, study, merged.crop(CROP)).save(ROOT / "D4-wing-root-comparison.png")

    outputs = ("screen-left-wing-root.png", "screen-right-wing-root.png",
               "D4-wing-root-structure.ora", "D4-wing-root-comparison.png")
    review = {
        "status": "UNKNOWN",
        "description_zh": "D4 同视角的左右翼根过渡候选。01 提供两条独立的翼骨、近翼膜和推绘肩胛端；02 保有前景上下文，但后发与近翼骨没有足够分开，未采用。",
        "accuracy_zh": "原画只有外露翼骨、后缘与膜。肩胛附近的根垫、转折和皮肤结构均为推绘，不能确认物理解剖与完整绑定。左右向外渐隐的重叠只用于接合评估。D4 原图及外翼轮廓未替换。",
        "master_sha256": digest(MASTER), "attempt_01_raw_sha256": digest(ATTEMPT),
        "master_canvas": list(master.size), "reference_crop_xyxy": list(CROP),
        "raw_canvas": list(raw.size),
        "registration": {
            "crop_resize": list(original.size),
            "origin": list(CROP[:2]),
            "left_overlap_offset_xy": [-5, 3],
            "right_overlap_offset_xy": [-7, 4],
            "basis": "Visible wing-bone patch matching on D4 crop, then local seam review. Match locations in crop are left [172,273] and [192,258], right [753,270] and [805,305].",
            "left_right_scaffold_landmarks_ground_truth": None,
        },
        "independent_native_alpha_bounds": {
            "left": list(left.getchannel("A").getbbox()),
            "right": list(right.getchannel("A").getbbox()),
        },
        "ora": {"planes": 4, "visible_editable_planes": 2, "no_alpha_overlap_between_roots": True,
                "crc_passed": True, "decoded_all_planes": True, "recomposition_matches": True},
        "files_sha256": {name: digest(ROOT / name) for name in outputs},
    }
    (ROOT / "STRUCTURE_REVIEW.json").write_text(json.dumps(review, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
