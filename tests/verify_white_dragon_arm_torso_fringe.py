"""Check the local right-wrist cleanup against the archived Phase 1 baseline."""
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
BASELINE = ROOT / "docs/white-dragon-arm-torso-v1a"
REPAIR = ROOT / ".runtime/agg-v1a2-fringe"
ROI = (482, 429, 493, 454)
DETAIL = (472, 415, 510, 463)
POSES = ("rest", "raise30", "raise45", "raise60", "bend", "fold", "fold-hold", "return")
ORIGINAL_HASH = "3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28"


def verify():
    original = ROOT / "apps/desktop/src/renderer/public/characters/white-dragon.png"
    assert hashlib.sha256(original.read_bytes()).hexdigest() == ORIGINAL_HASH
    old = json.loads((BASELINE / "static-summary.json").read_text())
    new = json.loads((REPAIR / "static-summary.json").read_text())
    for name, expected in new["artifacts"].items():
        assert hashlib.sha256((REPAIR / name).read_bytes()).hexdigest() == expected, name
    for name, expected in new["sourceHashes"].items():
        assert hashlib.sha256((ROOT / name).read_bytes()).hexdigest() == expected, name
    assert new["technicalChecks"] == old["technicalChecks"]
    assert all(new["technicalChecks"].values())
    results = {}
    for pose in POSES:
        filename = f"{pose}-actual.png"
        assert hashlib.sha256((BASELINE / filename).read_bytes()).hexdigest() == old["artifacts"][filename], pose
        before = Image.open(BASELINE / filename).convert("RGBA")
        after = Image.open(REPAIR / filename).convert("RGBA")
        diff = ImageChops.difference(before, after)
        bounds = diff.getbbox(alpha_only=False)
        counts = [
            [sum(a >= threshold for a in image.getchannel("A").crop(ROI).tobytes()) for threshold in (16, 64, 128)]
            for image in (before, after)
        ]
        assert before.size == after.size == (720, 1040)
        if bounds:
            assert ROI[0] <= bounds[0] <= bounds[2] <= ROI[2] and ROI[1] <= bounds[1] <= bounds[3] <= ROI[3], pose
        if pose in {"rest", "raise30", "bend", "return"}:
            assert bounds is None, pose
        if pose in {"fold", "fold-hold"}:
            assert counts == [[42, 24, 14], [0, 0, 0]], pose
        results[pose] = {
            "changedPixels": sum(pixel != (0, 0, 0, 0) for pixel in diff.get_flattened_data()),
            "bounds": bounds,
            "alphaThresholdCountsBeforeAfter": counts,
        }
    return {"originalSha256": ORIGINAL_HASH, "backingSize": [720, 1040], "region": ROI,
            "alphaThresholds": [16, 64, 128], "checkedOutputHashes": len(new["artifacts"]), "poses": results}


def comparison():
    # Nearest-neighbor crops of the actual captured buffers, with a solid
    # background to make the translucent fringe visible.
    width, height = (DETAIL[2] - DETAIL[0]) * 5, (DETAIL[3] - DETAIL[1]) * 5
    sheet = Image.new("RGB", (2 * width + 44, height + 76), "#151b28")
    draw = ImageDraw.Draw(sheet)
    draw.text((14, 13), "P5 / right wrist opening / 5x captured pixels", fill="#e8e4fa")
    for column, (folder, label) in enumerate(((BASELINE, "Before"), (REPAIR, "After"))):
        with Image.open(folder / "fold-actual.png") as source:
            image = source.convert("RGBA").crop(DETAIL).resize((width, height), Image.Resampling.NEAREST)
        x = 14 + column * (width + 16)
        tile = Image.new("RGBA", image.size, "#242c3e")
        tile.alpha_composite(image)
        sheet.paste(tile.convert("RGB"), (x, 37))
        draw.text((x, height + 48), label, fill="#e8e4fa")
    sheet.save(BASELINE / "fringe-comparison.png")


if __name__ == "__main__":
    summary = verify()
    comparison()
    print(json.dumps(summary, indent=2))
