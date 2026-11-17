"""Verify the supplied layer sources and reproduce the default-pose reference."""

import argparse
from datetime import datetime, timezone
import hashlib
from io import BytesIO
import json
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

from PIL import Image, ImageChops
from psd_tools import PSDImage


FILES = {
    "white-dragon-906x1400.png": 1_317_601,
    "Astra-Figure2-source.psd": 7_666_207,
    "A00_source_visible_parts.psd": 7_402_736,
    "figure2-upper-body.ora": 1_253_143,
}
CANONICAL = "white-dragon-906x1400.png"
SOURCE_SHA = "3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def save_json(path, data):
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def image_info(im):
    result = {"format": im.format, "mode": im.mode, "size": list(im.size)}
    if "A" in im.getbands():
        alpha = im.getchannel("A")
        histogram = alpha.histogram()
        result.update(
            alpha_min=alpha.getextrema()[0], alpha_max=alpha.getextrema()[1],
            alpha_zero_pixels=histogram[0], alpha_opaque_pixels=histogram[255],
            alpha_1_to_31_pixels=sum(histogram[1:32]), alpha_bounds=alpha.getbbox(),
            alpha_at_least_128_bounds=alpha.point(lambda a: 255 if a >= 128 else 0).getbbox(),
        )
    return result


def png(data):
    with Image.open(BytesIO(data)) as im:
        if im.format != "PNG":
            raise ValueError("Expected embedded PNG")
        return im.copy()


def audit_ora(data):
    with ZipFile(BytesIO(data)) as archive:
        if archive.testzip() or archive.read("mimetype") != b"image/openraster":
            raise ValueError("Invalid OpenRaster archive")
        tree = ElementTree.fromstring(archive.read("stack.xml"))
        rows = []
        for layer in tree.iter("layer"):
            pixels = archive.read(layer.attrib["src"])
            rows.append({**layer.attrib, "image": image_info(png(pixels)), "sha256": sha(pixels)})
        return {"canvas": [int(tree.attrib["w"]), int(tree.attrib["h"])],
                "layers": rows, "merged": image_info(png(archive.read("mergedimage.png")))}


def audit_psd(data):
    document = PSDImage.open(BytesIO(data))
    records = []
    for layer in document.descendants():
        info = {"name": layer.name, "kind": layer.kind, "bounds": list(layer.bbox),
                "visible": layer.is_visible()}
        if not layer.is_group():
            pixels = layer.topil()
            if pixels is None:
                raise ValueError(f"No readable pixel data for {layer.name}")
            info["pixels"] = {**image_info(pixels), "decoded_sha256": sha(pixels.tobytes())}
        records.append(info)
    merged = document.topil()
    if merged is None:
        raise ValueError("PSD has no embedded composite")
    return {"canvas": list(document.size), "merged": image_info(merged),
            "pixel_layers": sum("pixels" in item for item in records), "layers": records}, merged


def read_inputs(archive_path):
    with ZipFile(archive_path) as archive:
        entries = archive.infolist()
        if len(entries) != len(FILES) or {item.filename: item.file_size for item in entries} != FILES:
            raise ValueError("Supply the verified four-member Astra archive")
        if archive.testzip() is not None:
            raise ValueError("Input ZIP CRC failed")
        content = {name: archive.read(name) for name in FILES}
    if sha(content[CANONICAL]) != SOURCE_SHA:
        raise ValueError("Canonical SHA-256 mismatch. Stop before generating any asset.")
    return content


def audit(root, archive_path):
    content = read_inputs(archive_path)
    art = png(content[CANONICAL])
    if art.mode != "RGBA" or art.size != (906, 1400):
        raise ValueError("Canonical PNG format mismatch")
    identity = root / "00_IDENTITY"
    source = identity / "source"
    source.mkdir(parents=True, exist_ok=True)
    inventory = {}
    for name, data in content.items():
        path = source / name
        if path.exists():
            if path.read_bytes() != data:
                raise ValueError(f"Refusing to overwrite a changed source: {path}")
        else:
            path.write_bytes(data)
            path.chmod(0o444)
        inventory[name] = {"path": path.relative_to(root).as_posix(), "sha256": sha(data), "bytes": len(data)}
    figure_audit, merged = audit_psd(content["Astra-Figure2-source.psd"])
    parts_audit, _ = audit_psd(content["A00_source_visible_parts.psd"])
    inventory[CANONICAL]["image"] = {**image_info(art), "format": "PNG"}
    inventory["Astra-Figure2-source.psd"]["structure"] = figure_audit
    inventory["A00_source_visible_parts.psd"]["structure"] = parts_audit
    inventory["figure2-upper-body.ora"]["structure"] = audit_ora(content["figure2-upper-body.ora"])

    crop = (0, 21, 903, 1400)
    alpha = merged.getchannel("A")
    opaque = alpha.point(lambda a: 255 if a == 255 else 0)
    diff = ImageChops.difference(art.crop(crop).convert("RGB"), merged.convert("RGB"))
    changed = ImageChops.multiply(diff, Image.merge("RGB", [opaque] * 3)).getbbox()
    if changed is not None or opaque.getbbox() is None or alpha.getextrema() != (0, 255):
        raise ValueError("PSD composite is not a transparent, source-aligned default-pose candidate")
    candidate_dir = identity / "MASTER_01" / "candidates" / "A"
    candidate_dir.mkdir(parents=True, exist_ok=True)
    candidate = candidate_dir / "candidate.png"
    pixels = BytesIO()
    merged.save(pixels, format="PNG")
    if candidate.exists() and candidate.read_bytes() != pixels.getvalue():
        raise ValueError("Existing candidate PNG differs from PSD composite export")
    if not candidate.exists():
        candidate.write_bytes(pixels.getvalue())
    if png(candidate.read_bytes()).tobytes() != merged.tobytes():
        raise ValueError("PSD-to-PNG round trip changed pixels")
    default_pose = {
        "source": inventory["Astra-Figure2-source.psd"]["path"],
        "source_sha256": inventory["Astra-Figure2-source.psd"]["sha256"],
        "source_crop_xyxy": list(crop), "opaque_pixels_compared_to_canonical": opaque.histogram()[255],
        "opaque_rgb_mismatches": 0, "png_pixel_exact_to_psd_composite": True,
        "method": "Export the embedded PSD composite, preserving its own transparency",
        "generation_model": None, "prompt": None, "path": candidate.relative_to(root).as_posix(),
        "output_sha256": sha(candidate.read_bytes()), "image": {**image_info(merged), "format": "PNG"},
    }
    report = {
        "audited_at": datetime.now(timezone.utc).isoformat(), "archive": str(archive_path),
        "archive_sha256": sha(archive_path.read_bytes()), "crc_verified": True,
        "canonical_sha256_matches": True, "files": inventory, "default_pose": default_pose,
    }
    save_json(identity / "SOURCE_AUDIT.json", report)
    save_json(candidate_dir / "provenance.json", default_pose)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=".", type=Path)
    parser.add_argument("--archive", required=True, type=Path)
    args = parser.parse_args()
    report = audit(args.root.resolve(), args.archive.resolve())
    print(f"Verified {len(report['files'])} inputs and exported MASTER_01/A with true alpha.")


if __name__ == "__main__":
    main()
