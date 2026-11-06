#!/usr/bin/env python3
"""Composite original-art and measured orthographic reference for review."""
import json
import math
from pathlib import Path
from zipfile import ZipFile

from PIL import Image, ImageDraw, ImageFont

from package_white_dragon_body_review import BG, FONT, INK, PANEL, place, require
from package_white_dragon_arm_torso_art import decode_png


ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT / "docs/white-dragon-body-reconstruction"
REFERENCE = PROJECT / "reference"
ORIGINAL = ROOT / "apps/desktop/src/renderer/public/characters/white-dragon.png"
FONT_SIZE = {"title": 25, "column": 17, "label": 15}

CHAINS = (
    ("#f0d8ff", ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01"]),
    ("#ffcc90", ["clavicle_l", "upperarm_l", "lowerarm_l", "hand_l"]),
    ("#adccff", ["clavicle_r", "upperarm_r", "lowerarm_r", "hand_r"]),
    ("#83e6db", ["thigh_r", "calf_r", "foot_r", "ball_r"]),
    ("#b4a6ff", ["thigh_l", "calf_l", "foot_l", "ball_l"]),
)


def guide_image(render, rig, reference=None):
    result = Image.new("RGBA", render.size, PANEL)
    if reference:
        result.alpha_composite(reference)
        overlay = render.copy()
        overlay.putalpha(overlay.getchannel("A").point(lambda alpha: round(alpha * .45)))
        result.alpha_composite(overlay)
    else:
        result.alpha_composite(render)
    labels = ImageDraw.Draw(result)
    for color, chain in CHAINS:
        for name in chain:
            bone = rig[name]
            head, tail = tuple(bone["head"][:2]), tuple(bone["tail"][:2])
            labels.line([head, tail], fill="#141928", width=8)
            labels.line([head, tail], fill=color, width=4)
            if name in ("clavicle_l", "clavicle_r", "thigh_l", "thigh_r", "calf_l"):
                # Hollow center denotes a point inferred beneath the dress.
                labels.ellipse((head[0] - 9, head[1] - 9, head[0] + 9, head[1] + 9), outline=color, width=4)
            else:
                labels.ellipse((head[0] - 7, head[1] - 7, head[0] + 7, head[1] + 7),
                               fill=color, outline="#141928", width=2)
    return result


def compare(rigs, capture):
    samples = capture["samples"]
    peak_arm = samples["arm"][len(samples["arm"]) // 2]["metrics"]["arm"]
    peak_knee = samples["knee"][len(samples["knee"]) // 2]["metrics"]["leg"]
    knee_arm = samples["knee"][len(samples["knee"]) // 2]["metrics"]["arm"]
    normal_arm = samples["arm"][0]["metrics"]["arm"]
    normal_knee = samples["knee"][0]["metrics"]["leg"]
    checks = {}
    for name, arm, leg in [("neutral", normal_arm, normal_knee), ("low-forearm", peak_arm, normal_knee),
                           ("front-knee", knee_arm, peak_knee)]:
        rig = rigs[name]["landmarks"]
        comparison = {"shoulder": (arm["shoulder"], "upperarm_l"), "elbow": (arm["elbow"], "lowerarm_l"),
                      "wrist": (arm["wrist"], "hand_l"), "frontKnee": (leg["knee"], "calf_r"),
                      "frontAnkle": (leg["ankle"], "foot_r")}
        checks[name] = {
            joint: {"dressed2d": coords, "body3dProjected": rig[bone]["head"][:2],
                    "deltaPx": math.dist(coords, rig[bone]["head"][:2])}
            for joint, (coords, bone) in comparison.items()
        }
    return checks


def main():
    font = {name: ImageFont.truetype(FONT, size) for name, size in FONT_SIZE.items()}
    projection = json.loads((REFERENCE / "projection.json").read_text())
    poses = projection["poses"]
    editable = PROJECT / "review/white-dragon-body.ora"
    if editable.is_file():
        with ZipFile(editable) as archive:
            original = decode_png(archive.read("mergedimage.png"))
    else:
        original = Image.open(ORIGINAL).convert("RGBA").crop((0, 21, 903, 1400))
    neutral = Image.open(REFERENCE / "neutral.png").convert("RGBA")
    arm = Image.open(REFERENCE / "low-forearm.png").convert("RGBA")
    leg = Image.open(REFERENCE / "front-knee.png").convert("RGBA")
    require(original.size == neutral.size == arm.size == leg.size == (903, 1379), "Different projection crop")
    target = Image.new("RGBA", (1240, 616), BG)
    draw = ImageDraw.Draw(target)
    draw.text((22, 13), "Astra 白龙 · 同视角人体标定", font=font["title"], fill=INK)
    draw.text((22, 52), "实心为主要动作锚点，空心为衣下推定连接。四列沿用同一画幅与投影。", font=font["label"], fill="#bdc9db")
    panels = [("原画", original), ("原画叠合", guide_image(neutral, poses["neutral"]["landmarks"], original)),
              ("低位屈肘", guide_image(arm, poses["low-forearm"]["landmarks"])),
              ("前腿弯膝", guide_image(leg, poses["front-knee"]["landmarks"]))]
    for i, (title, image) in enumerate(panels):
        x = 8 + i * 308
        draw.text((x + 12, 85), title, font=font["column"], fill=INK)
        draw.rounded_rectangle((x, 115, x + 300, 603), radius=8, fill=PANEL)
        place(target, image, (x, 117), (300, 483))
    target.convert("RGB").save(PROJECT / "same-view-body-overlay.png")
    capture = PROJECT / "review/capture.json"
    if capture.is_file():
        registration = compare(poses, json.loads(capture.read_text()))
        (PROJECT / "registration-check.json").write_text(json.dumps(registration, indent=2) + "\n")
        print("Maximum dressed-to-reference joint deviation in source pixels:",
              max(v["deltaPx"] for pose in registration.values() for v in pose.values()))


if __name__ == "__main__":
    main()
