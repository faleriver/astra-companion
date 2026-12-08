#!/usr/bin/env python3
"""
Astra Video Polish B (default strength=1.0) for keyed transparent RGBA frames.

Applies lightweight anime cel-style harmonization strictly on foreground (alpha > 0) pixels
while leaving the alpha channel untouched:
  1. Softens & tints dark black cel outlines toward local non-outline fill color,
     with neighborhood confidence gating to keep solid dark garments intact.
  2. Softly compresses localized high HSV saturation (S > 0.62).
  3. Gradient-gated LAB L-channel hair/eye micro-sharpening with eye highlight (V > 0.92) max-preservation.

Usable both as an importable library (`from polish_frames import polish_rgba`) and as a
multithreaded directory CLI invoked by `convert_greenscreen_to_webm.sh --polish`.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import glob
import os
import sys
import cv2
import numpy as np
from PIL import Image


def _smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / max(1e-6, (e1 - e0)), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def polish_rgba(rgba: np.ndarray, strength: float = 1.0) -> np.ndarray:
    """Apply Polish B harmonization to an HxWx4 uint8 RGBA image without modifying alpha."""
    if strength <= 1e-4:
        return rgba.copy()

    out = rgba.copy()
    alpha = out[:, :, 3].astype(np.float32)
    fg = alpha > 8.0
    if not np.any(fg):
        return out
    fg_w = np.where(alpha > 16.0, alpha / 255.0, 0.0).astype(np.float32)

    rgb = out[:, :, :3].astype(np.float32)
    rgb_u8 = out[:, :, :3]
    luma = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]

    hsv = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2HSV).astype(np.float32)
    sat = hsv[:, :, 1] / 255.0
    val_orig = hsv[:, :, 2] / 255.0

    # 1) Dark black-ish cel-outline mask: luma < 70 & S < 0.35, feathered on luma 50->80
    luma_feather = 1.0 - _smoothstep(50.0, 80.0, luma)
    sat_feather = 1.0 - _smoothstep(0.30, 0.38, sat)
    outline_mask = np.where(fg, luma_feather * sat_feather, 0.0).astype(np.float32)

    # 7px radius neighborhood (~15x15 Gaussian sigma=2.3) non-outline color
    w_non = fg_w * (1.0 - outline_mask)
    blur_w = cv2.GaussianBlur(w_non, (15, 15), sigmaX=2.3, borderType=cv2.BORDER_REPLICATE)
    blur_rgb = cv2.GaussianBlur(rgb * w_non[:, :, None], (15, 15), sigmaX=2.3, borderType=cv2.BORDER_REPLICATE)
    neighbor_rgb = blur_rgb / np.maximum(blur_w[:, :, None], 1e-4)

    # Confidence gate keeps solid dark garments (e.g. gothic dress interiors) untouched
    neighbor_conf = _smoothstep(0.14, 0.42, blur_w)
    tinted_stroke = np.clip(neighbor_rgb * 0.42, 0.0, 255.0)
    outline_mix = float(np.clip(0.55 * strength, 0.0, 0.85))
    blend_w = (outline_mask * neighbor_conf * outline_mix)[:, :, None]
    rgb_step1 = rgb * (1.0 - blend_w) + np.maximum(rgb, tinted_stroke) * blend_w

    # 2) Soft compress localized high saturation S > 0.62
    s_u8 = np.clip(np.round(rgb_step1), 0, 255).astype(np.uint8)
    hsv2 = cv2.cvtColor(s_u8, cv2.COLOR_RGB2HSV).astype(np.float32)
    sat2 = hsv2[:, :, 1] / 255.0
    sat_comp = np.where(
        (sat2 > 0.62) & fg,
        0.62 + (sat2 - 0.62) * (1.0 - 0.35 * strength),
        sat2,
    )
    hsv2[:, :, 1] = np.clip(sat_comp * 255.0, 0.0, 255.0)
    rgb_step2 = cv2.cvtColor(np.clip(np.round(hsv2), 0, 255).astype(np.uint8), cv2.COLOR_HSV2RGB).astype(np.float32)

    # 3) Gradient-gated LAB L-channel unsharp mask (sigma=1.0, amount=0.30*strength) + highlight max-preserve
    lab = cv2.cvtColor(np.clip(np.round(rgb_step2), 0, 255).astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    lum = lab[:, :, 0]
    blur_fg = cv2.GaussianBlur(fg_w, (0, 0), sigmaX=1.0, borderType=cv2.BORDER_REPLICATE)
    lum_blur = cv2.GaussianBlur(lum * fg_w, (0, 0), sigmaX=1.0, borderType=cv2.BORDER_REPLICATE) / np.maximum(
        blur_fg, 1e-4
    )
    gx = cv2.Sobel(lum, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(lum, cv2.CV_32F, 0, 1, ksize=3)
    grad = np.hypot(gx, gy)
    detail_mask = (1.0 - outline_mask) * _smoothstep(18.0, 65.0, grad) * _smoothstep(0.5, 0.9, blur_fg)
    lum_sharp = lum + (lum - lum_blur) * (0.30 * strength) * detail_mask

    lab_orig = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2LAB).astype(np.float32)
    lum_orig = lab_orig[:, :, 0]
    hi_mask = fg & (val_orig > 0.92)
    lum_sharp = np.where(hi_mask, np.maximum(lum_sharp, lum_orig), lum_sharp)

    lab[:, :, 0] = np.clip(lum_sharp, 0.0, 255.0)
    rgb_final = cv2.cvtColor(np.clip(np.round(lab), 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)
    rgb_final[alpha <= 0] = 0
    out[:, :, :3] = rgb_final
    return out


def _process_one(args: tuple[str, str, float]) -> None:
    in_path, out_path, strength = args
    arr = np.array(Image.open(in_path).convert("RGBA"))
    polished = polish_rgba(arr, strength=strength)
    Image.fromarray(polished, "RGBA").save(out_path, compress_level=1)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Apply Polish B harmonization to keyed RGBA PNG frames.")
    parser.add_argument("input_dir", help="Directory containing input PNG frames")
    parser.add_argument("output_dir", help="Directory to write polished PNG frames")
    parser.add_argument("--strength", type=float, default=1.0, help="Polish strength (default: 1.0 = Plan B)")
    parser.add_argument("--workers", type=int, default=min(8, max(2, os.cpu_count() or 4)), help="Worker threads")
    ns = parser.parse_args(argv)

    if not (0.0 <= ns.strength <= 1.5):
        print(f"Error: --strength must be between 0.0 and 1.5 (got {ns.strength})", file=sys.stderr)
        return 2

    os.makedirs(ns.output_dir, exist_ok=True)
    frames = sorted(glob.glob(os.path.join(ns.input_dir, "*.png")))
    if not frames:
        print(f"Error: no PNG frames found in {ns.input_dir}", file=sys.stderr)
        return 1

    jobs = [(fp, os.path.join(ns.output_dir, os.path.basename(fp)), ns.strength) for fp in frames]
    with ThreadPoolExecutor(max_workers=max(1, ns.workers)) as pool:
        list(pool.map(_process_one, jobs))
    print(f"    Polished {len(frames)} RGBA frames (Plan B strength={ns.strength:.2f})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
