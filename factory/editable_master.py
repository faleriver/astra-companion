"""Register the supplied PSD layers to the shared canvas and export an editable ORA."""

from io import BytesIO
import json
from pathlib import Path
from xml.etree import ElementTree as XML
from zipfile import ZIP_STORED, ZipFile

from PIL import Image
from psd_tools import PSDImage

from factory.identity import image_info, save_json, sha


def encoded(image):
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def create(root):
    identity = root / "00_IDENTITY"
    source = identity / "source" / "Astra-Figure2-source.psd"
    candidate = identity / "MASTER_01" / "candidates" / "A"
    provenance = json.loads((candidate / "provenance.json").read_text(encoding="utf-8"))
    if sha(source.read_bytes()) != provenance["source_sha256"]:
        raise ValueError("The source PSD differs from the audited default-pose candidate")
    reference = candidate / "candidate.png"
    if sha(reference.read_bytes()) != provenance["output_sha256"]:
        raise ValueError("The native-size candidate differs from the audited PSD export")
    canvas = json.loads((root / "config" / "production.json").read_text(encoding="utf-8"))["canvas"]
    mapping = canvas["source_mapping"]
    width, height = canvas["width"], canvas["height"]
    scale = mapping["scale"]
    crop_left, crop_top = provenance["source_crop_xyxy"][:2]
    x0 = mapping["offset_x"] + crop_left * scale
    y0 = mapping["offset_y"] + crop_top * scale
    document = PSDImage.open(source)
    if tuple(provenance["image"]["size"]) != document.size:
        raise ValueError("Source PSD dimensions differ from the candidate")

    tree = XML.Element("image", {"w": str(width), "h": str(height), "version": "0.0.3", "name": "Astra MASTER-01 A"})
    stack = XML.SubElement(tree, "stack")
    payloads = {}
    layer_rows = []

    def add(parent, name, image, bounds, alpha=1.0, visible=False, original_group=None):
        left, top, right, bottom = bounds
        x, y = round(x0 + left * scale), round(y0 + top * scale)
        dst_width, dst_height = round(x0 + right * scale) - x, round(y0 + bottom * scale) - y
        if (left, top) != (right, bottom) and image.size != (right - left, bottom - top):
            raise ValueError(f"Decoded pixel bounds mismatch in {name}")
        rgba = image.convert("RGBA").resize((dst_width, dst_height), Image.Resampling.LANCZOS)
        ref = f"data/layer{len(payloads):03d}.png"
        payloads[ref] = encoded(rgba)
        XML.SubElement(parent, "layer", {"name": name, "src": ref, "x": str(x), "y": str(y),
                       "opacity": str(alpha), "visibility": "visible" if visible else "hidden",
                       "composite-op": "svg:src-over"})
        layer_rows.append({"name": name, "group": original_group, "source_bounds": list(bounds),
                           "registered_bounds": [x, y, x + dst_width, y + dst_height],
                           "source_mode": image.mode, "png_sha256": sha(payloads[ref]),
                           "visible_by_default": visible})
        return rgba, (x, y)

    with Image.open(reference) as im:
        base, anchor = add(stack, "A 原姿透明合成", im, (0, 0, *im.size), visible=True)
    source_stack = XML.SubElement(stack, "stack", {"name": "随附 PSD 可编辑源", "visibility": "hidden",
                                  "opacity": "1.0", "composite-op": "svg:src-over"})

    def copy_group(parent, layers, name=None):
        for layer in layers:
            if layer.is_group():
                group = XML.SubElement(parent, "stack", {"name": layer.name,
                    "visibility": "visible" if layer.visible else "hidden",
                    "opacity": str(layer.opacity / 255), "composite-op": "svg:src-over"})
                copy_group(group, layer, layer.name)
            else:
                pixels = layer.topil()
                if pixels is None:
                    raise ValueError(f"Missing pixel data for {layer.name}")
                add(parent, layer.name, pixels, layer.bbox, layer.opacity / 255,
                    visible=layer.visible, original_group=name)

    copy_group(source_stack, document)
    composed = Image.new("RGBA", (width, height))
    composed.paste(base, anchor)
    activated = composed.getchannel("A").point(lambda a: 255 if a >= 128 else 0)
    bounds = activated.getbbox()
    inset = min(bounds[0], bounds[1], width - bounds[2], height - bounds[3])
    if inset < canvas["safe_inset_px"]:
        raise ValueError("Registered original pose exceeds production canvas insets")
    merged_bytes = encoded(composed)
    png_path = candidate / "registered.png"
    ora_path = candidate / "registered.ora"
    png_path.write_bytes(merged_bytes)
    with ZipFile(ora_path, "w") as archive:
        archive.writestr("mimetype", b"image/openraster", ZIP_STORED)
        archive.writestr("stack.xml", XML.tostring(tree, encoding="utf-8", xml_declaration=True))
        archive.writestr("mergedimage.png", merged_bytes)
        thumbnail = composed.copy()
        thumbnail.thumbnail((256, 256), Image.Resampling.LANCZOS)
        archive.writestr("Thumbnails/thumbnail.png", encoded(thumbnail))
        for path, data in payloads.items():
            archive.writestr(path, data)

    with ZipFile(ora_path) as archive:
        if archive.testzip() or archive.read("mergedimage.png") != merged_bytes:
            raise ValueError("OpenRaster archive readback failed")
        layers = list(XML.fromstring(archive.read("stack.xml")).iter("layer"))
        if len(layers) != len(layer_rows):
            raise ValueError("OpenRaster layer count mismatch")
        for layer, expected in zip(layers, layer_rows, strict=True):
            contents = archive.read(layer.attrib["src"])
            with Image.open(BytesIO(contents)) as im:
                im.load()
                x, y, right, bottom = expected["registered_bounds"]
                if im.mode != "RGBA" or im.size != (right - x, bottom - y):
                    raise ValueError(f"OpenRaster layer shape mismatch for {expected['name']}")
            if sha(contents) != expected["png_sha256"]:
                raise ValueError(f"OpenRaster pixel checksum mismatch for {expected['name']}")

    receipt = {"source_candidate": str(reference.relative_to(root)), "source_sha256": provenance["output_sha256"],
               "png": str(png_path.relative_to(root)), "png_sha256": sha(merged_bytes),
               "ora": str(ora_path.relative_to(root)), "ora_sha256": sha(ora_path.read_bytes()),
               "readback_verified": True, "layers_read_back": len(layers), "layers": layer_rows,
               "canvas": canvas, "registered_alpha": image_info(composed), "minimum_clearance_px_at_alpha_128": inset,
               "method": "The visible pose is the supplied PSD composite on the shared canvas. Its original source layers are available in a hidden group."
               }
    save_json(candidate / "registration.json", receipt)
    return receipt


if __name__ == "__main__":
    report = create(Path.cwd())
    print(f"Read back {report['layers_read_back']} ORA layers and verified the registered default pose.")
