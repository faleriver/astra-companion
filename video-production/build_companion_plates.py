#!/usr/bin/env python3
"""Build pixel-exact equal-height, sole-aligned #00B140 green-screen plates.

Supports both:
- 9:16 (1080x1920) / 4:3 (1440x1080) plates for dual-keyframe vertical tools (Kling / Jimeng).
- 16:9 (1920x1080) high-fill (~87% height) centered plates for fixed-16:9 single-image tools.
"""

import argparse
import json
import os
import numpy as np
from PIL import Image, ImageDraw

ROOT = "/home/s/Projects/astra-companion"
PUBLIC = os.path.join(ROOT, "apps/desktop/src/renderer/public/characters")
PUBLIC_ROOT = os.path.join(ROOT, "apps/desktop/src/renderer/public")
PLATES = os.path.join(ROOT, "video-production/plates")
SCRATCH = "/home/s/.gemini/antigravity/brain/e917de05-2f22-4c7b-8aa4-6523dc2a8ec7/scratch/plates-qa"

GREEN_RGB = (0, 177, 64)
STAND_W, STAND_H = 1080, 1920
STAND_TARGET_H = 1240
BOW_TARGET_H = 1202
STAND_SOLE_Y = 1749
STAND_CENTER_X = 540
STAND_MARGIN_X = 64

SIT_W, SIT_H = 1440, 1080
SIT_MAX_W = 1160
SIT_MAX_H = 780
SIT_BOTTOM_Y = 963

# 16:9 (1920x1080) high-fill centered spec (~87.0% standing height -> ~627px on 720p exports,
# leaving generous pure green on both sides and ~73px top / ~68px bottom safety margin).
WIDE_W, WIDE_H = 1920, 1080
WIDE_STAND_TARGET_H = 940
WIDE_BOW_TARGET_H = 912
WIDE_STAND_SOLE_Y = 1012
WIDE_CENTER_X = 960
WIDE_MARGIN_X = 240
WIDE_SIT_MAX_W = 1440
WIDE_SIT_MAX_H = 900
WIDE_SIT_BOTTOM_Y = 1002

# Map target plate filename -> (source png under characters/<char>/, kind)
PLATE_SPECS = [
    ("01_idle_front.png", "front.png", "stand"),
    ("02_heart.png", "heart-pose.png", "stand"),
    ("03_bow.png", "elegant-bow.png", "bow"),
    ("04_wing_dance.png", "wing-dance.png", "stand"),
    ("05_side_smile.png", "side-turn.png", "stand"),
    ("06_look_back.png", "look-back.png", "stand"),
    ("07_sit_floor.png", "sit.png", "sit"),
]

# Explicit transparent RGBA sources for White Dragon 16:9 high-fill plates:
# (plate_name, src_path, kind, optional sole_x_rel override so long dress trains don't skew centering)
WHITE_DRAGON_16X9_SPECS = [
    ("01_idle_front.png", os.path.join(PLATES, "master_idle_transparent.png"), "stand", 0.48),
    ("02_heart.png", os.path.join(PUBLIC_ROOT, "astra-desktop-life/heart-2k.png"), "stand", 0.48),
    ("04_wing_dance.png", os.path.join(PUBLIC_ROOT, "astra-desktop-life/wing-dance-2k.png"), "stand", 0.48),
    ("07_sit_floor.png", os.path.join(PUBLIC_ROOT, "astra-desktop-life/sit.png"), "sit", None),
]


def crop_tight_rgba(im: Image.Image, alpha_thresh: int = 16):
    arr = np.array(im.convert("RGBA"))
    mask = arr[..., 3] > alpha_thresh
    ys, xs = np.where(mask)
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    # Measure bottom-2.5% sole x centroid in tight-crop coordinates
    band = mask & (np.arange(arr.shape[0])[:, None] >= y1 - max(6, int((y1 - y0) * 0.025)))
    _, bxs = np.where(band)
    sole_x_rel = (float(bxs.mean()) - x0) / max(1, (x1 - x0 + 1)) if len(bxs) else 0.5
    return im.crop((x0, y0, x1 + 1, y1 + 1)), sole_x_rel


def compose_on_green(im_rgba: Image.Image, canvas_w: int, canvas_h: int, paste_x: int, paste_y: int) -> Image.Image:
    bg = Image.new("RGBA", (canvas_w, canvas_h), (*GREEN_RGB, 255))
    bg.alpha_composite(im_rgba, (paste_x, paste_y))
    return bg.convert("RGB")


def build_character(char: str):
    src_dir = os.path.join(PUBLIC, char)
    out_dir = os.path.join(PLATES, f"{char}-9x16-green")
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(SCRATCH, exist_ok=True)

    # Ensure matching raw/ and webm/ subdirectories exist for clean batching
    os.makedirs(os.path.join(ROOT, "video-production/raw", char), exist_ok=True)
    os.makedirs(os.path.join(ROOT, "video-production/webm", char), exist_ok=True)

    # Save master transparent idle reference inside plate folder? Keep alongside like white dragon
    metrics = {}
    qa_stand = []

    for plate_name, src_file, kind in PLATE_SPECS:
        src_path = os.path.join(src_dir, src_file)
        if not os.path.isfile(src_path):
            continue
        im = Image.open(src_path).convert("RGBA")
        tight, sole_x_rel = crop_tight_rgba(im)
        tw, th = tight.size

        if kind in ("stand", "bow"):
            target_h = BOW_TARGET_H if kind == "bow" else STAND_TARGET_H
            max_w = STAND_W - STAND_MARGIN_X * 2
            scale = min(target_h / th, max_w / tw)
            nw = max(1, int(round(tw * scale)))
            nh = max(1, int(round(th * scale)))
            resized = tight.resize((nw, nh), Image.Resampling.LANCZOS)

            # Align sole_x to STAND_CENTER_X (540), gently clamping so hair/skirt stays inside margin
            sole_px = int(round(sole_x_rel * nw))
            px = STAND_CENTER_X - sole_px
            px = max(STAND_MARGIN_X, min(STAND_W - STAND_MARGIN_X - nw, px))
            py = STAND_SOLE_Y - nh + 1

            plate = compose_on_green(resized, STAND_W, STAND_H, px, py)
            out_path = os.path.join(out_dir, plate_name)
            plate.save(out_path, optimize=True)

            actual_sole_x = px + sole_px
            metrics[plate_name] = {
                "width": STAND_W,
                "height": STAND_H,
                "bounds": [px, py, nw, nh],
                "sole": [actual_sole_x, STAND_SOLE_Y],
                "aspect": "9:16",
                "source": src_file,
            }
            print(f"[{char}] {plate_name:20s} 1080x1920  x=[{px:3d},{px+nw-1:4d}] (w={nw:3d})  y=[{py:3d},{py+nh-1:4d}] (h={nh:4d})  sole=({actual_sole_x},{STAND_SOLE_Y})")

            # Build QA thumbnail with cyan guide lines at y=510 (crown) & y=1749 (sole) & x=540 (center)
            thumb = plate.copy()
            d = ImageDraw.Draw(thumb)
            d.line([(0, STAND_SOLE_Y - STAND_TARGET_H + 1), (STAND_W, STAND_SOLE_Y - STAND_TARGET_H + 1)], fill=(0, 255, 255), width=3)
            d.line([(0, STAND_SOLE_Y), (STAND_W, STAND_SOLE_Y)], fill=(255, 255, 0), width=4)
            d.line([(STAND_CENTER_X, 420), (STAND_CENTER_X, 1810)], fill=(255, 120, 255), width=2)
            d.text((24, 24), f"{char} / {plate_name} ({nw}x{nh})", fill=(255, 255, 255))
            qa_stand.append(thumb.resize((270, 480), Image.Resampling.LANCZOS))
        else:
            scale = min(SIT_MAX_W / tw, SIT_MAX_H / th)
            nw = max(1, int(round(tw * scale)))
            nh = max(1, int(round(th * scale)))
            resized = tight.resize((nw, nh), Image.Resampling.LANCZOS)
            px = (SIT_W - nw) // 2
            py = SIT_BOTTOM_Y - nh + 1
            plate = compose_on_green(resized, SIT_W, SIT_H, px, py)
            out_path = os.path.join(out_dir, plate_name)
            plate.save(out_path, optimize=True)
            metrics[plate_name] = {
                "width": SIT_W,
                "height": SIT_H,
                "bounds": [px, py, nw, nh],
                "sole": [SIT_W // 2, SIT_BOTTOM_Y],
                "aspect": "4:3",
                "source": src_file,
            }
            print(f"[{char}] {plate_name:20s} 1440x1080  x=[{px:3d},{px+nw-1:4d}] (w={nw:4d})  y=[{py:3d},{py+nh-1:4d}] (h={nh:3d})  bottom={SIT_BOTTOM_Y}")

    if qa_stand:
        strip = Image.new("RGB", (270 * len(qa_stand), 480), (20, 24, 34))
        for i, t in enumerate(qa_stand):
            strip.paste(t, (i * 270, 0))
        strip.save(os.path.join(SCRATCH, f"{char}_plates_qa.png"))

    with open(os.path.join(out_dir, "plate_metrics.json"), "w", encoding="utf-8") as f:
        json.dump(metrics, f, indent=2, ensure_ascii=False)
    return metrics


def build_character_16x9(char: str, specs=None):
    """Build 1920x1080 (16:9) high-fill centered #00B140 green-screen plates."""
    out_dir = os.path.join(PLATES, f"{char}-16x9-green")
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(SCRATCH, exist_ok=True)
    os.makedirs(os.path.join(ROOT, "video-production/raw", char), exist_ok=True)
    os.makedirs(os.path.join(ROOT, "video-production/webm", char), exist_ok=True)

    if specs is None:
        src_dir = os.path.join(PUBLIC, char)
        specs = [(name, os.path.join(src_dir, fn), kind, None) for name, fn, kind in PLATE_SPECS]

    metrics = {}
    qa_tiles = []

    for plate_name, src_path, kind, sole_x_override in specs:
        if not os.path.isfile(src_path):
            continue
        im = Image.open(src_path).convert("RGBA")
        tight, sole_x_rel = crop_tight_rgba(im)
        if sole_x_override is not None:
            sole_x_rel = sole_x_override
        tw, th = tight.size
        src_label = os.path.basename(src_path)

        if kind in ("stand", "bow"):
            target_h = WIDE_BOW_TARGET_H if kind == "bow" else WIDE_STAND_TARGET_H
            max_w = WIDE_W - WIDE_MARGIN_X * 2
            scale = min(target_h / th, max_w / tw)
            nw = max(1, int(round(tw * scale)))
            nh = max(1, int(round(th * scale)))
            resized = tight.resize((nw, nh), Image.Resampling.LANCZOS)

            sole_px = int(round(sole_x_rel * nw))
            px = WIDE_CENTER_X - sole_px
            px = max(WIDE_MARGIN_X, min(WIDE_W - WIDE_MARGIN_X - nw, px))
            py = WIDE_STAND_SOLE_Y - nh + 1
            actual_sole_x = px + sole_px
            sole_y = WIDE_STAND_SOLE_Y
        else:
            scale = min(WIDE_SIT_MAX_W / tw, WIDE_SIT_MAX_H / th)
            nw = max(1, int(round(tw * scale)))
            nh = max(1, int(round(th * scale)))
            resized = tight.resize((nw, nh), Image.Resampling.LANCZOS)

            px = (WIDE_W - nw) // 2
            py = WIDE_SIT_BOTTOM_Y - nh + 1
            actual_sole_x = WIDE_CENTER_X
            sole_y = WIDE_SIT_BOTTOM_Y

        plate = compose_on_green(resized, WIDE_W, WIDE_H, px, py)
        out_path = os.path.join(out_dir, plate_name)
        plate.save(out_path, optimize=True)

        fill_pct = round(nh / WIDE_H * 100.0, 1)
        metrics[plate_name] = {
            "width": WIDE_W,
            "height": WIDE_H,
            "bounds": [px, py, nw, nh],
            "sole": [actual_sole_x, sole_y],
            "height_fill_pct": fill_pct,
            "aspect": "16:9",
            "kind": kind,
            "source": src_label,
        }
        print(
            f"[{char}:16x9] {plate_name:20s} 1920x1080  "
            f"x=[{px:3d},{px+nw-1:4d}] (w={nw:4d})  "
            f"y=[{py:3d},{py+nh-1:4d}] (h={nh:3d}, {fill_pct:4.1f}%)  "
            f"sole=({actual_sole_x},{sole_y})"
        )

        # Build QA tile with crown (cyan), sole (yellow), center (magenta), and watermark danger zone (red)
        thumb = plate.copy()
        d = ImageDraw.Draw(thumb)
        if kind in ("stand", "bow"):
            crown_y = WIDE_STAND_SOLE_Y - WIDE_STAND_TARGET_H + 1
            d.line([(0, crown_y), (WIDE_W, crown_y)], fill=(0, 255, 255), width=4)
        d.line([(0, sole_y), (WIDE_W, sole_y)], fill=(255, 255, 0), width=4)
        d.line([(WIDE_CENTER_X, 30), (WIDE_CENTER_X, WIDE_H - 30)], fill=(255, 120, 255), width=3)
        # Suggested 2:3 vertical crop window (720x1080 centered at x=960 -> maps to 480x720 at 720p)
        crop_half = 360 if nw <= 660 else min(WIDE_W // 2 - 120, (nw // 2) + 80)
        d.rectangle([(WIDE_CENTER_X - crop_half, 0), (WIDE_CENTER_X + crop_half, WIDE_H - 1)], outline=(255, 255, 255), width=3)
        d.rectangle([(WIDE_W - 180, WIDE_H - 150), (WIDE_W - 1, WIDE_H - 1)], outline=(255, 80, 80), width=4)
        d.text((28, 24), f"{char} 16:9 / {plate_name} ({nw}x{nh}, {fill_pct}%)", fill=(255, 255, 255))
        qa_tiles.append(thumb.resize((480, 270), Image.Resampling.LANCZOS))

    if qa_tiles:
        cols = min(3, len(qa_tiles))
        rows = (len(qa_tiles) + cols - 1) // cols
        grid = Image.new("RGB", (480 * cols, 270 * rows), (20, 24, 34))
        for i, t in enumerate(qa_tiles):
            grid.paste(t, ((i % cols) * 480, (i // cols) * 270))
        grid.save(os.path.join(SCRATCH, f"{char}_16x9_plates_qa.png"))

    with open(os.path.join(out_dir, "plate_metrics.json"), "w", encoding="utf-8") as f:
        json.dump(metrics, f, indent=2, ensure_ascii=False)
    return metrics


def main():
    parser = argparse.ArgumentParser(description="Build #00B140 green-screen companion video plates.")
    parser.add_argument(
        "--format",
        choices=("all", "9x16", "16x9"),
        default="all",
        help="Plate layout to generate (default: all).",
    )
    parser.add_argument(
        "--chars",
        nargs="+",
        choices=("grok", "gemini", "white-dragon"),
        default=["grok", "gemini", "white-dragon"],
        help="Characters to build (9x16 applies to grok/gemini; 16x9 supports all three).",
    )
    args = parser.parse_args()

    for char in args.chars:
        if args.format in ("all", "9x16") and char in ("grok", "gemini"):
            build_character(char)
        if args.format in ("all", "16x9"):
            specs = WHITE_DRAGON_16X9_SPECS if char == "white-dragon" else None
            build_character_16x9(char, specs=specs)
    print("Green-screen plates built successfully!")


if __name__ == "__main__":
    main()
