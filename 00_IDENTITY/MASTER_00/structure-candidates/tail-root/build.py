"""Prepare the D4 tail root, partial lining, and editable source comparison."""

from hashlib import file_digest
from io import BytesIO
import json
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from PIL import Image, ImageChops, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parent
MASTER = OUT.parent.parent / "candidates" / "D4" / "candidate.png"
TAIL_RAW = OUT / "attempt-01-tail" / "raw.png"
LINING_RAW = OUT / "attempt-02-lining" / "raw.png"
FRAME = (149, 524, 962, 1325)
SWATCH = (239, 505, 250, 585)
# Source row, D4 crop row, and local proximal x correction. The latter
# fades out before the existing visible tail, so it cannot move the overlap.
TAIL_CONTROLS = ((0, 0, 0), (151, 184, 54), (226, 243, 19), (307, 307, 0), (801, 801, 0))
LINING_POLYGON = (
    (384, 340), (431, 344), (465, 359), (482, 413),
    (494, 479), (483, 550), (492, 635), (472, 695),
    (420, 691), (378, 669), (354, 608), (350, 542),
    (358, 480), (355, 433), (363, 381),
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


def shifted(image, offset):
    result = Image.new("RGBA", image.size)
    result.paste(image, offset)
    return result


def smooth_mask(position, start_clear, stop_opaque):
    axis = (position - start_clear) / (stop_opaque - start_clear)
    return round(255 * max(0, min(1, axis)))


def trim_alpha(image):
    a = image.getchannel("A")
    near = a.point([0] * 32 + [255] * 224).filter(ImageFilter.MaxFilter(7))
    nontrivial = a.point([0] * 7 + [255] * 249)
    core = a.filter(ImageFilter.MinFilter(3)).point([0] * 251 + [255] * 5)
    output = image.copy()
    output.putalpha(ImageChops.lighter(ImageChops.multiply(a, ImageChops.multiply(near, nontrivial)), core))
    return output


def tail_candidate(registered):
    width, height = registered.size
    mesh = []
    for (sy0, dy0, dx0), (sy1, dy1, dx1) in zip(TAIL_CONTROLS, TAIL_CONTROLS[1:]):
        mesh.append(((0, dy0, width, dy1), (-dx0, sy0, -dx1, sy1, width - dx1, sy1, width - dx0, sy0)))
    root = registered.transform(registered.size, Image.Transform.MESH, mesh, Image.Resampling.BICUBIC)
    x_fade = Image.new("L", (width, 1))
    x_fade.putdata([smooth_mask(x, 724, 679) for x in range(width)])
    y_fade = Image.new("L", (1, height))
    y_fade.putdata([min(smooth_mask(y, 176, 205), smooth_mask(y, 438, 355)) for y in range(height)])
    weight = ImageChops.multiply(x_fade.resize(root.size), y_fade.resize(root.size))
    root.putalpha(ImageChops.multiply(root.getchannel("A"), weight))
    return root


def lining_candidate(study):
    mask = Image.new("L", study.size)
    ImageDraw.Draw(mask).polygon(LINING_POLYGON, fill=255)
    weight = mask.filter(ImageFilter.GaussianBlur(8))
    patch = study.copy()
    patch.putalpha(ImageChops.multiply(study.getchannel("A"), weight))
    return patch


def on_master(image, size):
    merged = Image.new("RGBA", size)
    merged.paste(image, FRAME[:2])
    return merged


def write_ora(path, size, layers):
    model = ET.Element("image", w=str(size[0]), h=str(size[1]), name="D4 尾根与局部裙衬候选")
    stack = ET.SubElement(model, "stack")
    merged = Image.new("RGBA", size)
    for _, image, visible in reversed(layers):
        if visible:
            merged.alpha_composite(image)
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as archive:
        archive.writestr("mimetype", "image/openraster", compress_type=ZIP_STORED)
        for index, (label, image, visible) in enumerate(layers):
            name = f"data/layer-{index}.png"
            ET.SubElement(stack, "layer", name=label, src=name, x="0", y="0", opacity="1.0",
                          **{"composite-op": "svg:src-over"}, visibility="visible" if visible else "hidden")
            archive.writestr(name, png(image))
        archive.writestr("stack.xml", ET.tostring(model, encoding="utf-8", xml_declaration=True))
        archive.writestr("mergedimage.png", png(merged))
        thumbnail = merged.copy()
        thumbnail.thumbnail((256, 256))
        archive.writestr("Thumbnails/thumbnail.png", png(thumbnail))

    with ZipFile(path) as archive:
        assert archive.testzip() is None
        indexed = list(ET.fromstring(archive.read("stack.xml")).find("stack"))
        reconstructed = Image.new("RGBA", size)
        for layer in reversed(indexed):
            with Image.open(BytesIO(archive.read(layer.attrib["src"]))) as decoded:
                image = decoded.convert("RGBA")
                image.load()
                assert image.size == size
                if layer.attrib["visibility"] == "visible":
                    reconstructed.alpha_composite(image)
        with Image.open(BytesIO(archive.read("mergedimage.png"))) as decoded:
            assert decoded.convert("RGBa").tobytes() == reconstructed.convert("RGBa").tobytes()
        assert len(indexed) == 5
    return merged


def comparisons(original, tail, lining, merged):
    reference = original.copy()
    ImageDraw.Draw(reference).rectangle(SWATCH, outline=(255, 210, 96, 255), width=2)
    diagnostic = Image.new("RGBA", original.size, (236, 160, 69))
    diagnostic.putalpha(merged.getchannel("A").point(lambda v: round(v * .49)))
    views = (
        ("D4 original, exact visible lining sample outlined", reference),
        ("Generated tail study, visible seam aligned", tail),
        ("Generated lining study, same front crop", lining),
        ("Two D4-native candidate patches, isolated", merged),
        ("Review only, overlapping regions on D4", Image.alpha_composite(original, diagnostic)),
    )
    sheet = Image.new("RGB", (1284, 870), "#222430")
    draw = ImageDraw.Draw(sheet)
    for index, (label, image) in enumerate(views):
        row, column = divmod(index, 3)
        x, y = column * 428, row * 435
        flat = Image.new("RGBA", image.size, "#393a47")
        flat.alpha_composite(image)
        flat.thumbnail((420, 408))
        sheet.paste(flat, (x + (428 - flat.width) // 2, y + 23))
        draw.text((x + 6, y + 5), label, fill="white")
    return sheet


def main():
    master = rgba(MASTER)
    original = master.crop(FRAME)
    raw_tail = rgba(TAIL_RAW)
    raw_lining = rgba(LINING_RAW)
    tail_study = shifted(trim_alpha(raw_tail.resize(original.size, Image.Resampling.LANCZOS)), (-8, 6))
    lining_study = shifted(raw_lining.resize(original.size, Image.Resampling.LANCZOS), (0, 6))
    tail = on_master(tail_candidate(tail_study), master.size)
    lining = on_master(lining_candidate(lining_study), master.size)
    assert tail.getchannel("A").getbbox() and lining.getchannel("A").getbbox()
    tail.save(OUT / "D4-tail-root.png")
    lining.save(OUT / "D4-lining-center-patch.png")
    original.crop(SWATCH).save(OUT / "D4-visible-lining-swatch.png")
    layers = (
        ("裙下局部衬层 · 推绘", lining, True),
        ("裙后尾根至右侧外露段 · 推绘", tail, True),
        ("原 D4 正面 · 隐藏参考", master, False),
        ("尾根生成源配准参考 · 隐藏", on_master(tail_study, master.size), False),
        ("裙衬生成源配准参考 · 隐藏", on_master(lining_study, master.size), False),
    )
    name = "D4-tail-root-and-lining.ora"
    merged = write_ora(OUT / name, master.size, layers)
    comparisons(original, tail_study, lining_study, merged.crop(FRAME)).save(OUT / "D4-tail-root-comparison.png")

    outputs = ("D4-tail-root.png", "D4-lining-center-patch.png", "D4-visible-lining-swatch.png",
               name, "D4-tail-root-comparison.png")
    review = {
        "status": "UNKNOWN",
        "generation": {"attempts": 2, "external_api": False, "tool": "ChatGPT built-in image_gen"},
        "scope_zh": "在 D4 正面坐标提取尾根和右侧衔接段；只取不含人物、衣料的单根尾巴。另有能完整隔离的一块浅紫衬布表面，范围不含可见皮肤、垂饰和外侧白裙。原画左腿旁可见的浅紫布条逐像素取样，只供颜色和材质依据；待核实它与隐藏裁片的连接关系。",
        "limitations_zh": "骶骨起点、尾根受力与遮挡顺序由作画推定，原画不能证明。未作尾巴旋转动画、完整裙衬裁片、腰线连接、真实裙下遮挡或三维验证。正式 D4、现成外露尾曲线和尾端未改。",
        "master_sha256": digest(MASTER),
        "master_canvas": list(master.size),
        "reference_crop_xyxy": list(FRAME),
        "sample_exact_visible_d4_lavender_fabric_crop_xyxy": list(SWATCH),
        "tail": {
            "raw_sha256": digest(TAIL_RAW), "raw_canvas": list(raw_tail.size),
            "visible_overlap_shift_xy": [-8, 6],
            "patch_match_evidence": [{"crop_xy": [634, 330], "score": .797}, {"crop_xy": [655, 350], "score": .719}],
            "proximal_inferred_shift_y_source_y_target_x_extra": [list(row) for row in TAIL_CONTROLS],
            "alpha_bounds_in_d4": list(tail.getchannel("A").getbbox()),
            "actual_sacral_attachment_ground_truth": None,
        },
        "lining": {
            "raw_sha256": digest(LINING_RAW), "raw_canvas": list(raw_lining.size),
            "same_crop_shift_xy": [0, 6],
            "mask_polygon_in_crop": [list(row) for row in LINING_POLYGON],
            "alpha_bounds_in_d4": list(lining.getchannel("A").getbbox()),
            "whole_garment_accepted": False,
        },
        "ora_readback": {"planes": 5, "visible_candidate_planes": 2, "decoded_rgba_planes": 5,
                         "crc_verified": True, "recomposited_pixels_match": True},
        "files_sha256": {name: digest(OUT / name) for name in outputs},
    }
    (OUT / "STRUCTURE_REVIEW.json").write_text(json.dumps(review, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
