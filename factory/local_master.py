"""Prepare the local D4 master candidate without repainting the supplied colors."""

from io import BytesIO
import json
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

from PIL import Image, ImageChops, ImageDraw, ImageFilter

from .quality import sha256, write_json


SOURCE = Path("00_IDENTITY/MASTER_00/candidates/D/candidate.png")
TARGET = Path("00_IDENTITY/MASTER_00/candidates/D4")
LEFT_SHOE = (448, 1438, 484, 1482)
RIGHT_SHOE = (514, 1438, 551, 1482)


def foreground(alpha, limit):
    return alpha.point([0] * limit + [255] * (256 - limit))


def refine_matte(source):
    """Discard faint isolated background pixels and strengthen only solid interiors."""
    if source.mode != "RGBA":
        raise ValueError("the source must provide a real RGBA matte")
    alpha = source.getchannel("A")
    # Keep antialiased hair and costume edges next to source coverage. In open
    # space a weak pixel has no neighboring structure to which it can belong.
    edge_envelope = foreground(alpha, 32).filter(ImageFilter.MaxFilter(7))
    nontrivial_alpha = foreground(alpha, 7)
    anchored = ImageChops.lighter(edge_envelope, foreground(alpha, 32))
    allowed = ImageChops.multiply(anchored, nontrivial_alpha)
    clean = ImageChops.multiply(alpha, allowed)
    opaque_interior = alpha.filter(ImageFilter.MinFilter(3))
    clean = ImageChops.lighter(clean, foreground(opaque_interior, 251))
    image = source.copy()
    image.putalpha(clean)
    return image


def register(image, canvas):
    alpha = foreground(image.getchannel("A"), 128)
    original_bounds = alpha.getbbox()
    if original_bounds is None:
        raise ValueError("the master has no visible character")
    soles = []
    for box in (LEFT_SHOE, RIGHT_SHOE):
        support = alpha.crop(box).getbbox()
        if support is None or support[3] == box[3] - box[1]:
            raise ValueError("shoe outline is missing or escapes the measured area")
        soles.append(box[1] + support[3])
    if abs(soles[0] - soles[1]) > 2:
        raise ValueError("the two A-pose shoes do not share the same contact height")
    width, height = canvas["width"], canvas["height"]
    ground = canvas["ground_y"]
    # The silhouette top is measured on D. Match the established horn top
    # of A while aligning the bilateral shoe station to the ground plane.
    reference_horn_top = round(canvas["source_mapping"]["offset_y"] + 21 * canvas["source_mapping"]["scale"])
    sole = max(soles)
    scale = (ground - reference_horn_top) / (sole - original_bounds[1])
    center = (LEFT_SHOE[0] + LEFT_SHOE[2] + RIGHT_SHOE[0] + RIGHT_SHOE[2]) / 4
    x, y = round(canvas["rest_root_x"] - center * scale), round(ground - sole * scale)
    scaled = image.resize((round(image.width * scale), round(image.height * scale)), Image.Resampling.LANCZOS)
    full = Image.new("RGBA", (width, height))
    full.paste(scaled, (x, y))
    bbox = foreground(full.getchannel("A"), 128).getbbox()
    if min(bbox[0], bbox[1], width - bbox[2], height - bbox[3]) < canvas["safe_inset_px"]:
        raise ValueError("registered A-pose leaves insufficient margin")
    return full, {"scale": scale, "offset_xy": [x, y], "source_shoe_bottoms": soles,
                  "target_ground_y": ground, "alpha_ge_128_bounds": bbox}


def png_bytes(image):
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def write_ora(path, source, clean):
    # OpenRaster stores these as editable raster planes. The grayscale matte
    # can be edited independently and imported as a layer mask in an editor.
    tree = ElementTree.Element("image", {"version": "0.0.3", "name": "Astra D4 local matte",
                                         "w": str(source.width), "h": str(source.height)})
    stack = ElementTree.SubElement(tree, "stack")
    layers = [
        ("D4 · 清边合成", clean, True),
        ("D · 原始 RGBA", source, False),
        ("D4 · 灰度遮罩", clean.getchannel("A").convert("RGBA"), False),
    ]
    with ZipFile(path, "w") as archive:
        archive.writestr("mimetype", "image/openraster")
        merged = png_bytes(clean)
        archive.writestr("mergedimage.png", merged)
        thumb = clean.copy()
        thumb.thumbnail((256, 256))
        archive.writestr("Thumbnails/thumbnail.png", png_bytes(thumb))
        for index, (name, image, visible) in enumerate(layers):
            entry = f"data/layer-{index}.png"
            ElementTree.SubElement(stack, "layer", {"name": name, "src": entry, "x": "0", "y": "0",
                "opacity": "1.0", "composite-op": "svg:src-over", "visibility": "visible" if visible else "hidden"})
            archive.writestr(entry, png_bytes(image))
        archive.writestr("stack.xml", ElementTree.tostring(tree, encoding="utf-8"))
    with ZipFile(path) as archive:
        if archive.testzip() or archive.read("mergedimage.png") != merged:
            raise ValueError("OpenRaster merged image failed readback")
        stack = ElementTree.fromstring(archive.read("stack.xml"))
        for layer, (_, expected, _) in zip(stack.iter("layer"), layers, strict=True):
            with Image.open(BytesIO(archive.read(layer.attrib["src"]))) as png:
                if png.mode != "RGBA" or png.size != expected.size or png.tobytes() != expected.tobytes():
                    raise ValueError("OpenRaster editable layer failed readback")
    return len(layers)


def comparison(source, clean, path):
    crops = ((85, 645, 305, 840), (720, 650, 971, 871), (362, 66, 655, 315))
    tile_w, tile_h = 293, 249
    board = Image.new("RGBA", (tile_w * 3, tile_h * 2 + 48), (26, 32, 45, 255))
    draw = ImageDraw.Draw(board)
    for row, (label, image) in enumerate((("D", source), ("D4", clean))):
        y = row * (tile_h + 24)
        draw.text((12, y + 7), label, fill="white")
        for index, crop in enumerate(crops):
            tile = image.crop(crop)
            board.alpha_composite(tile, (index * tile_w + (tile_w - tile.width) // 2, y + 24))
    board.convert("RGB").save(path)


def build(root):
    identity = root / "00_IDENTITY"
    source_path = root / SOURCE
    source_record = json.loads(source_path.with_name("candidate-review.json").read_text(encoding="utf-8"))
    if sha256(source_path) != source_record["image_sha256"]:
        raise ValueError("the selected D pixels differ from the candidate record")
    with Image.open(source_path) as input_image:
        source = input_image.copy()
    canvas = json.loads((root / "config/production.json").read_text(encoding="utf-8"))["canvas"]
    dest = root / TARGET
    dest.mkdir(parents=True, exist_ok=True)
    clean = refine_matte(source)
    if clean.convert("RGB").tobytes() != source.convert("RGB").tobytes():
        raise ValueError("the cleanup must preserve all original RGB pixels")
    candidate = dest / "candidate.png"
    clean.save(candidate)
    clean.getchannel("A").save(dest / "mask.png")
    full, design = register(clean, canvas)
    full.save(dest / "registered.png")
    layers = write_ora(dest / "matte-editable.ora", source, clean)
    comparison(source, clean, dest / "edge-comparison.png")
    old_alpha, new_alpha = source.getchannel("A"), clean.getchannel("A")
    hist_before, hist_after = old_alpha.histogram(), new_alpha.histogram()
    envelope = foreground(old_alpha, 32).filter(ImageFilter.MaxFilter(7))
    outer = ImageChops.multiply(old_alpha, ImageChops.invert(envelope))
    outer_clean = ImageChops.multiply(new_alpha, ImageChops.invert(envelope))
    stats = {
        "weak_alpha_1_to_31_before": sum(hist_before[1:32]), "weak_alpha_1_to_31_after": sum(hist_after[1:32]),
        "outside_edge_positive_alpha_before": sum(outer.histogram()[1:]),
        "outside_edge_positive_alpha_after": sum(outer_clean.histogram()[1:]),
        "opaque_pixels_before": hist_before[255], "opaque_pixels_after": hist_after[255],
        "unchanged_native_rgb": True,
        "unchanged_alpha_ge_128_silhouette": (foreground(old_alpha, 128).tobytes() == foreground(new_alpha, 128).tobytes()),
    }
    output_paths = [candidate, dest / "mask.png", dest / "registered.png", dest / "matte-editable.ora", dest / "edge-comparison.png"]
    record = {"master": "MASTER_00", "candidate": "D4", "image_path": candidate.relative_to(root).as_posix(),
              "image_sha256": sha256(candidate), "canonical_source_sha256": source_record["canonical_source_sha256"],
              "retake_of": "MASTER_00/D", "status": "UNKNOWN", "identity_status": "UNKNOWN",
              "structure_status": "UNKNOWN", "user_approved": False,
              "image": {"format": "PNG", "mode": "RGBA", "canvas": list(clean.size),
                        "alpha_extrema": list(new_alpha.getextrema()), "alpha_bounds": new_alpha.getbbox(),
                        "alpha_ge_128_bounds": foreground(new_alpha, 128).getbbox()},
              "creation": {"tool": "local Pillow", "generation_model": None, "network_requests": 0,
                           "input_references": [{"path": SOURCE.as_posix(), "sha256": sha256(source_path)}],
                           "method": "Deterministic matte correction on D, with original RGB preserved at the native resolution."},
              "visual_review": "D4 是 D 的本地透明边修整。保留原有颜色及主轮廓。正面脸、礼服和遮挡结构继续待审核。",
              "matte_stats": stats, "registration": design, "editable_layers_read_back": layers,
              "files": {p.name: {"path": p.relative_to(root).as_posix(), "sha256": sha256(p)} for p in output_paths}}
    write_json(dest / "candidate-review.json", record)
    return record


if __name__ == "__main__":
    print(json.dumps(build(Path.cwd())["matte_stats"], indent=2))
