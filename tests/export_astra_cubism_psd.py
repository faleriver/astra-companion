"""Repackage the approved OpenRaster art as a registered RGB8/sRGB source PSD."""
import argparse
import hashlib
import json
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

from PIL import Image, ImageCms
from psd_tools import PSDImage
from psd_tools.constants import Compression, Resource
from psd_tools.psd import PSD
from psd_tools.psd.image_resources import ImageResource


ROOT = Path(__file__).resolve().parents[1]
ORA = ROOT / "docs/white-dragon-body-reconstruction/review/retake/white-dragon-body.ora"
ORIGINAL = ROOT / "apps/desktop/src/renderer/public/characters/white-dragon.png"
ORIGINAL_SHA = "3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28"
GROUPS = {
    "upper": "Upper_Editing",
    "lower": "Lower_Editing",
    "原画独占分层 · 默认可见": "Figure2_Neutral",
}


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def png(archive, path):
    return Image.open(BytesIO(archive.read(path))).convert("RGBA")


def export(destination):
    if sha256(ORIGINAL.read_bytes()) != ORIGINAL_SHA:
        raise ValueError("Unexpected Figure 2 original")

    entries = {}
    with ZipFile(ORA) as archive:
        tree = ElementTree.fromstring(archive.read("stack.xml"))
        reference = png(archive, "mergedimage.png")
        project = PSDImage.new("RGBA", reference.size, depth=8, compression=Compression.RLE)
        profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        project.image_resources[Resource.ICC_PROFILE] = ImageResource(key=Resource.ICC_PROFILE, data=profile)
        for group in reversed(list(tree.find("stack"))):
            name = GROUPS[group.attrib["name"]]
            visible = group.attrib.get("visibility") != "hidden"
            branch = project.create_group(name=name)
            branch.visible = visible
            for layer in reversed(list(group)):
                attributes = layer.attrib
                filename = attributes["src"]
                identifier = Path(filename).stem.replace("-", "_")
                if identifier in entries:
                    raise ValueError(f"Duplicate PSD layer {identifier}")
                artwork = png(archive, filename)
                x, y = int(attributes["x"]), int(attributes["y"])
                branch.create_pixel_layer(artwork, name=identifier, left=x, top=y, opacity=255)
                entries[identifier] = {
                    "group": name, "label": attributes["name"], "visible": visible,
                    "rect": [x, y, artwork.width, artwork.height], "pixelSha256": sha256(artwork.tobytes()),
                }

    buffer = BytesIO()
    project.save(buffer)
    buffer.seek(0)
    raw = PSD.read(buffer)
    info = raw.layer_and_mask_information.layer_info
    info.layer_count = -abs(info.layer_count)
    matte = Image.new("RGBA", reference.size, "white")
    matte.alpha_composite(reference)
    channels = (*matte.convert("RGB").split(), reference.getchannel("A"))
    raw.image_data.set_data([channel.tobytes() for channel in channels], raw.header)
    with destination.open("wb") as file:
        raw.write(file)

    reopened = PSDImage.open(destination)
    if reopened.depth != 8 or reopened.color_mode.name != "RGB" or reopened.size != reference.size:
        raise ValueError("PSD canvas or color mode changed")
    if reopened.image_resources.get_data(Resource.ICC_PROFILE) != profile:
        raise ValueError("sRGB profile did not round-trip")
    recomposed = Image.new("RGBA", reference.size)
    checked = set()
    for group in reopened:
        for layer in group:
            info = entries[layer.name]
            data = layer.topil().convert("RGBA")
            if group.name != info["group"] or group.visible != info["visible"] or layer.opacity != 255:
                raise ValueError(f"Layer grouping or visibility changed for {layer.name}")
            if [layer.left, layer.top, data.width, data.height] != info["rect"]:
                raise ValueError(f"Layer registration changed for {layer.name}")
            if sha256(data.tobytes()) != info["pixelSha256"]:
                raise ValueError(f"Layer pixels changed for {layer.name}")
            checked.add(layer.name)
            if group.visible:
                recomposed.alpha_composite(data, (layer.left, layer.top))
    if checked != set(entries) or recomposed.tobytes() != reference.tobytes():
        raise ValueError("PSD neutral composite differs from the approved OpenRaster image")

    return {
        "state": "editable-layer-source", "width": reference.width, "height": reference.height,
        "originalSha256": ORIGINAL_SHA, "psdSha256": sha256(destination.read_bytes()),
        "neutralRgbaSha256": sha256(reference.tobytes()), "layers": entries,
        "visibleLayers": sum(layer["visible"] for layer in entries.values()),
        "hiddenLayers": sum(not layer["visible"] for layer in entries.values()),
        "editorImportVerified": False,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    args.destination.parent.mkdir(parents=True, exist_ok=True)
    receipt = export(args.destination)
    args.destination.with_suffix(".layers.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n")
    print(f"Validated {receipt['visibleLayers']} neutral and {receipt['hiddenLayers']} hidden editable layers")
