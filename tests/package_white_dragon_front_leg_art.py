#!/usr/bin/env python3
"""Export the exact review PNG layers as an editable OpenRaster project."""
import json
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

from PIL import Image, ImageChops

from package_white_dragon_arm_torso_art import decode_png, encode_png, require, xml_bytes


REVIEW = Path(__file__).resolve().parents[1] / "docs/white-dragon-full-body-v1a4/front-leg-repair"
SOURCE = REVIEW / "art-source"


def package():
    manifest = json.loads((SOURCE / "manifest.json").read_text())
    size = tuple(manifest["canvas"])
    layers = manifest["layers"]
    require(manifest["order"] == "bottom first", "Unexpected art layer order")
    pngs = {layer["id"]: (SOURCE / layer["file"]).read_bytes() for layer in layers}
    decoded = {name: decode_png(payload) for name, payload in pngs.items()}
    hidden = decoded["hidden-continuation"].getchannel("A")
    original = decoded["original-skin"].getchannel("A")
    require(not ImageChops.multiply(hidden, original).getbbox(), "Hidden and retained skin overlap")

    composite = Image.new("RGBA", size)
    for layer in layers:
        x, y, width, height = layer["rect"]
        part = decoded[layer["id"]]
        require(part.size == (width, height), "Layer dimensions differ from manifest")
        composite.alpha_composite(part, (x, y))

    document = ET.Element("image", {"version": "0.0.6", "name": "Astra · Front Leg",
                                    "w": str(size[0]), "h": str(size[1])})
    stack = ET.SubElement(document, "stack")
    for layer in reversed(layers):
        x, y, _, _ = layer["rect"]
        ET.SubElement(stack, "layer", {"name": layer["label"], "src": f'data/{layer["id"]}.png',
                                       "x": str(x), "y": str(y), "opacity": "1.0",
                                       "visibility": "visible", "composite-op": "svg:src-over"})
    thumbnail = composite.copy()
    thumbnail.thumbnail((256, 256), Image.Resampling.LANCZOS)
    output = REVIEW / "front-leg-editable.ora"
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.writestr(ZipInfo("mimetype"), b"image/openraster", ZIP_STORED)
        archive.writestr("stack.xml", xml_bytes(document))
        archive.writestr("mergedimage.png", encode_png(composite))
        archive.writestr("Thumbnails/thumbnail.png", encode_png(thumbnail))
        for name, payload in pngs.items():
            archive.writestr(f"data/{name}.png", payload)

    with ZipFile(output) as archive:
        first = archive.infolist()[0]
        require(first.filename == "mimetype" and first.compress_type == ZIP_STORED, "Invalid archive mimetype")
        require(archive.testzip() is None, "OpenRaster CRC verification failed")
        tree = ET.fromstring(archive.read("stack.xml"))
        entries = list(reversed(list(tree.find("stack"))))
        require(len(entries) == len(layers), "Missing layers")
        rebuilt = Image.new("RGBA", size)
        for entry, layer in zip(entries, layers):
            payload = archive.read(entry.get("src"))
            require(payload == pngs[layer["id"]], "Layer PNG changed on export")
            x, y = int(entry.get("x")), int(entry.get("y"))
            require([x, y] == layer["rect"][:2], "Layer coordinates changed")
            rebuilt.alpha_composite(decode_png(payload), (x, y))
        require(rebuilt.tobytes() == decode_png(archive.read("mergedimage.png")).tobytes(),
                "Reopened layer composite differs from preview")
    print(f"{output}: {len(layers)} editable RGBA layers verified")


if __name__ == "__main__":
    package()
