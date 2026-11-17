"""Render the offline 24 FPS wing study from the registered source painting."""

import hashlib
from functools import lru_cache
import json
from pathlib import Path
import subprocess

from PIL import Image, ImageChops, ImageDraw

from .quality import load_plan, sha256, write_json


ACTION = "WINGS_001"
# The closeout paint extraction stops before the original left tip. Extend
# ownership only through the visible outer lobe. The proximal edge is fixed.
OUTER_LEFT_WING = [(26, 698), (24, 646), (31, 599), (65, 549), (106, 518),
                   (146, 477), (159, 464), (173, 476), (175, 572), (164, 613),
                   (146, 610), (125, 620), (105, 640), (80, 679), (65, 716),
                   (59, 745), (42, 747)]


def rgba(path):
    with Image.open(path) as image:
        if image.size != (903, 1379) or image.mode != "RGBA":
            raise ValueError(f"Unexpected historical source format: {path}")
        return image.copy()


def painted_plates(project):
    archive = project / "output/astra-batch04-closeout"
    previous = archive / "HAPPY_BOUNCE_POLISH"
    record = json.loads((previous / "air-follow-ownership.json").read_text())
    base_path = archive / "BODY_MASTER/normalized-renderer.png"
    if sha256(base_path) != record["canonicalSourceSha256"]:
        raise ValueError("The previous painting differs from its archived ownership record")
    source = rgba(base_path)
    plates, records = [], []
    for side in ("left", "right"):
        name = f"screen-{side}-wing-membrane"
        entry = next(item for item in record["materials"] if item["id"] == name)
        path = previous / "visible-materials" / f"{name}.png"
        if sha256(path) != entry["sha256"]:
            raise ValueError(f"Previous layer checksum mismatch: {side}")
        owner = rgba(path).getchannel("A").point(lambda a: 255 if a else 0)
        if side == "left":
            ImageDraw.Draw(owner).polygon(OUTER_LEFT_WING, fill=255)
        plate = Image.new("RGBA", source.size)
        plate.paste(source, mask=owner)
        if plate.getchannel("A").getbbox() is None:
            raise ValueError(f"No visible wing pixels: {side}")
        plates.append(plate)
        records.append({"role": name, "path": str(path), "sha256": entry["sha256"],
                        "visible_bounds_after_tip_recovery": plate.getchannel("A").getbbox()})
    body = source.copy()
    for plate in plates:
        owner = plate.getchannel("A").point(lambda a: 255 if a else 0)
        body.paste((0, 0, 0, 0), mask=owner)
    rejoined = Image.alpha_composite(Image.alpha_composite(plates[0], plates[1]), body)
    difference = ImageChops.difference(source, rejoined)
    check = ImageChops.multiply(difference.convert("RGB"), Image.merge("RGB", [source.getchannel("A")] * 3))
    if difference.getchannel("A").getbbox() or check.getbbox():
        raise ValueError("Disjoint source layers failed to reproduce the visible original pose")
    return source, body, plates, [{"role": "original_pose_plate", "path": str(base_path),
                                   "sha256": sha256(base_path)}, *records]


def ease(value):
    amount = max(0.0, min(1.0, value))
    return amount * amount * (3 - 2 * amount)


def wing_warp(plate, direction, extension, delayed):
    if extension == 0 and delayed == 0:
        return plate
    pivot = 218 if direction < 0 else 620
    span = 175 if direction < 0 else 224
    width, height = plate.size

    def span_at(x):
        return ease(((x - pivot) * direction - (45 if direction < 0 else 32)) / (span - 43))

    def x_pos(source):
        return source + direction * (13.0 * extension * span_at(source) + 5.0 * delayed * span_at(source) ** 2)

    @lru_cache(maxsize=None)
    def sample_x(x):
        low, high = x - 28.0, x + 28.0
        for _ in range(24):
            center = (low + high) * 0.5
            if x_pos(center) < x:
                low = center
            else:
                high = center
        return (low + high) * 0.5

    def source_xy(x, y):
        sx = sample_x(x)
        weight = span_at(sx)
        lift = 27 * extension * weight + 47 * delayed * weight ** 2
        length = 1 - .10 * extension * weight + .04 * delayed * weight ** 2
        hinge_y = 462 if direction < 0 else 420
        return sx, hinge_y + (y + lift - hinge_y) / length

    mesh = []
    for left in range(0, width, 8):
        right = min(width, left + 8)
        quad = (*source_xy(left, 0), *source_xy(left, height), *source_xy(right, height), *source_xy(right, 0))
        mesh.append(((left, 0, right, height), quad))
    return plate.transform(plate.size, Image.Transform.MESH, mesh, resample=Image.Resampling.BICUBIC)


def chest_follow(image, amount):
    # Raise the ribcage and shoulder band together with both attachment zones.
    # Head, pelvis and grounded shoes lie outside this shared deformation.
    if amount == 0:
        return image
    width, height = image.size

    def local(y):
        return y + amount * ease((y - 218) / 155) * (1 - ease((y - 425) / 248))

    mesh = []
    for top in range(0, height, 12):
        bottom = min(height, top + 12)
        a, b = local(top), local(bottom)
        mesh.append(((0, top, width, bottom), (0, a, 0, b, width, b, width, a)))
    return image.transform(image.size, Image.Transform.MESH, mesh, resample=Image.Resampling.BICUBIC)


def register(image, canvas):
    mapping = canvas["source_mapping"]
    scale = mapping["scale"]
    offset = (mapping["offset_x"], round(mapping["offset_y"] + 21 * scale))
    full = Image.new("RGBA", (canvas["width"], canvas["height"]))
    tile = image.resize((round(image.width * scale), round(image.height * scale)), Image.Resampling.LANCZOS)
    full.paste(tile, offset)
    return full


def preview_tile(image):
    tile = image.resize((512, 768), Image.Resampling.LANCZOS)
    backdrop = Image.new("RGBA", tile.size, "#222839")
    backdrop.alpha_composite(tile)
    return backdrop.convert("RGB")


def build(root, project):
    source, body, wings, materials = painted_plates(project)
    config = json.loads((root / "config/production.json").read_text())
    canvas = config["canvas"]
    rows = [row for row in load_plan(root) if row["action_id"] == ACTION]
    if len(rows) != 72 or {row["fps"] for row in rows} != {24}:
        raise ValueError("The wing study must use the exact 72-frame design sequence")
    draft = root / "drafts" / ACTION
    artwork = draft / "artwork"
    artwork.mkdir(parents=True, exist_ok=True)
    temp_video = draft / ".wing-preview.partial.mp4"
    encode = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo",
              "-pix_fmt", "rgb24", "-video_size", "512x768", "-framerate", "24", "-i", "pipe:0",
              "-an", "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p",
              "-movflags", "+faststart", str(temp_video)]
    sample_indices = (0, 8, 16, 24, 34, 42, 50, 58, 65, 71)
    sheet = Image.new("RGB", (5 * 248, 2 * 396), "#171d2a")
    draw = ImageDraw.Draw(sheet)
    seen, frames = {}, []
    with subprocess.Popen(encode, stdin=subprocess.PIPE) as encoder:
        for index, row in enumerate(rows):
            pose = row["design_pose"]
            angles = [pose[name] for name in ("sl_wing_open_deg", "sr_wing_open_deg")]
            previous = rows[max(0, index - 4)]["design_pose"]
            late = [previous[name] for name in ("sl_wing_open_deg", "sr_wing_open_deg")]
            chest = max(-2.0, min(10.5, (923 - pose["chest_xy"][1]) / 3.4))
            if index in (0, 71):
                image = source
            else:
                moved = [wing_warp(plate, side, angle / 38.0, delay / 38.0)
                         for plate, side, angle, delay in zip(wings, (-1, 1), angles, late, strict=True)]
                image = chest_follow(Image.alpha_composite(Image.alpha_composite(*moved), body), chest)
            full = register(image, canvas)
            alpha = full.getchannel("A")
            box = alpha.point(lambda value: 255 if value >= 128 else 0).getbbox()
            safe = min(box[0], box[1], full.width - box[2], full.height - box[3])
            if alpha.getextrema() != (0, 255) or safe < canvas["safe_inset_px"]:
                raise ValueError(f"Output failed alpha or clearance at frame {index}")
            digest = hashlib.sha256(full.tobytes()).hexdigest()
            file = seen.get(digest)
            if file is None:
                file = artwork / f"{row['frame_id']}.png"
                full.save(file, compress_level=2)
                seen[digest] = file
            tile = preview_tile(full)
            encoder.stdin.write(tile.tobytes())
            if index in sample_indices:
                sample = sample_indices.index(index)
                x, y = (sample % 5) * 248, (sample // 5) * 396
                draw.text((x + 14, y + 8), f"F{index:03d} {row['pose_phase']}", fill="white")
                sheet.paste(tile.resize((228, 342), Image.Resampling.LANCZOS), (x + 10, y + 34))
            frames.append({"frame_id": row["frame_id"], "index": index, "file": file.relative_to(draft).as_posix(),
                           "sha256": sha256(file), "pixel_sha256": digest, "alpha_verified": True, "clearance_px": safe,
                           "phase": row["pose_phase"], "opening_deg_design": angles, "tip_delay_deg_design": late,
                           "source_chest_follow_px": chest if index not in (0, 71) else 0,
                           "visual_status": "UNKNOWN"})
        encoder.stdin.close()
        if encoder.wait() != 0:
            raise RuntimeError("FFmpeg failed to encode the draft")
    probe = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=r_frame_rate,nb_frames", "-of", "json", str(temp_video)], text=True)
    info = json.loads(probe)["streams"][0]
    if (info["r_frame_rate"], int(info["nb_frames"])) != ("24/1", len(rows)):
        raise ValueError("Saved preview frame rate or count differs from the design")
    video = draft / "wing-preview.mp4"
    temp_video.replace(video)
    sheet.save(draft / "contact-sheet.png")
    report = {"action_id": ACTION, "kind": "offline full-canvas movement study", "fps": 24,
              "exposures": len(rows), "distinct_full_rgba_drawings": len(seen), "formal_passes": 0,
              "remote_requests": 0, "artwork_validation": "UNKNOWN", "source_materials": materials,
              "method": "Disjoint visible source plates, per-span wing deformation with delayed tips and shared chest motion",
              "limits": ["The root behind the sleeve is still the original visible attachment with no new hidden paint.",
                         "The feet and dress below the ribcage stay planted. No new hand gesture or tail follow is drawn.",
                         "The returned pose is the former normalized render of the identity source."],
              "minimum_clearance_px": min(frame["clearance_px"] for frame in frames),
              "preview": {"file": video.name, "sha256": sha256(video), "container_frames": int(info["nb_frames"]),
                          "container_fps": info["r_frame_rate"], "background": "solid dark for inspection"}, "frames": frames}
    write_json(draft / "manifest.json", report)
    (draft / "SHA256SUMS.txt").write_text("".join(f"{sha256(path)}  {path.relative_to(draft)}\n"
            for path in sorted([*seen.values(), video, draft / "contact-sheet.png", draft / "manifest.json"])))
    return report


if __name__ == "__main__":
    workspace = Path.cwd()
    result = build(workspace, workspace.parent.parent)
    print({k: result[k] for k in ("exposures", "distinct_full_rgba_drawings", "minimum_clearance_px", "formal_passes")})
