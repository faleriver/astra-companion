"""Bake the retimed local crossed-arms study for the 24 FPS factory canvas."""

import hashlib
import json
from pathlib import Path
import subprocess

from PIL import Image, ImageChops, ImageDraw

from .local_wings import ease, preview_tile, register, rgba
from .quality import load_plan, sha256, write_json


ACTION = "ARMS_CROSSED_001"
RETIME = ((0, 0), (12, 14), (24, 34), (36, 65), (48, 94),
          (60, 110), (71, 129), (83, 178), (95, 210))


def from_track(index):
    for (left, start), (right, finish) in zip(RETIME, RETIME[1:]):
        if left <= index <= right:
            return round(start + (finish - start) * (index - left) / (right - left))
    raise ValueError(f"Frame outside the source timing map: {index}")


def guided_weight_shift(image, body_x, chest_lift):
    if body_x == 0 and chest_lift == 0:
        return image
    width, height = image.size

    def source(y):
        shifted = body_x * ease((y - 192) / 182) * (1 - ease((y - 725) / 500))
        lift = chest_lift * ease((y - 208) / 138) * (1 - ease((y - 458) / 280))
        return shifted, y + lift

    mesh = []
    for top in range(0, height, 12):
        bottom = min(height, top + 12)
        x1, y1 = source(top)
        x2, y2 = source(bottom)
        mesh.append(((0, top, width, bottom), (x1, y1, x2, y2, width + x2, y2, width + x1, y1)))
    return image.transform(image.size, Image.Transform.MESH, mesh, resample=Image.Resampling.BICUBIC)


def build(root, project):
    atlas = project / ".runtime/astra-action-polish-v1.1-arm-atlas"
    table = atlas / "motion.json"
    data = json.loads(table.read_text())
    track = next(row for row in data["actions"] if row["id"] == "cross")
    baseline = project / "output/astra-batch04-closeout/BODY_MASTER/normalized-renderer.png"
    base = rgba(baseline)
    box = data["bounds"]
    baseline_rect = (box["left"], box["top"], box["left"] + box["width"], box["top"] + box["height"])
    original = base.crop(baseline_rect)
    base_tile = atlas / track["base"]
    with Image.open(base_tile) as anchor:
        difference = ImageChops.difference(original, anchor)
    a = Image.merge("RGB", [original.getchannel("A")] * 3)
    visible_delta = ImageChops.multiply(difference.convert("RGB"), a)
    if any(channel.getextrema()[1] > 1 or sum(channel.histogram()[1:]) > 1 for channel in visible_delta.split()):
        raise ValueError("Arm-atlas source does not match its normalized full-body plate")

    contract = json.loads((root / "config/production.json").read_text())
    canvas = contract["canvas"]
    rows = [row for row in load_plan(root) if row["action_id"] == ACTION]
    if len(rows) != 96 or {row["fps"] for row in rows} != {24} or track["fps"] != 60:
        raise ValueError("Unexpected local timing source")
    draft = root / "drafts" / ACTION
    artwork = draft / "artwork"
    artwork.mkdir(parents=True, exist_ok=True)
    video = draft / "cross-preview.mp4"
    temp = draft / ".cross-preview.partial.mp4"
    command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo",
               "-pix_fmt", "rgb24", "-video_size", "512x768", "-framerate", "24", "-i", "pipe:0",
               "-an", "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p",
               "-movflags", "+faststart", str(temp)]
    anchors = (0, 16, 24, 37, 48, 59, 70, 79, 88, 95)
    sheet = Image.new("RGB", (5 * 248, 2 * 396), "#171d2a")
    draw = ImageDraw.Draw(sheet)
    seen, frames = {}, []
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        for index, row in enumerate(rows):
            sample = from_track(index)
            entry = track["files"][sample]
            formed = base.copy()
            source_tile = None
            tile_hash = None
            if entry is not None:
                rectangle = track["frameRects"][sample]
                source_tile = atlas / entry
                tile_hash = sha256(source_tile)
                with Image.open(source_tile) as tile:
                    if tile.mode != "RGBA" or tile.size != (rectangle["width"], rectangle["height"]):
                        raise ValueError(f"Invalid registered arm tile: {source_tile}")
                    formed.paste(tile, (box["left"] + rectangle["left"], box["top"] + rectangle["top"]))
            pose = row["design_pose"]
            body_x = (1015 - pose["pelvis_xy"][0]) * .21
            lift = (923 - pose["chest_xy"][1]) * .27
            if index in (0, 95):
                body_x = lift = 0
            composed = register(guided_weight_shift(formed, body_x, lift), canvas)
            alpha = composed.getchannel("A")
            bounds = alpha.point(lambda a: 255 if a >= 128 else 0).getbbox()
            inset = min(bounds[0], composed.width - bounds[2], bounds[1], composed.height - bounds[3])
            if alpha.getextrema() != (0, 255) or inset < canvas["safe_inset_px"]:
                raise ValueError(f"Alpha or canvas clearance failed for {row['frame_id']}")
            fingerprint = hashlib.sha256(composed.tobytes()).hexdigest()
            file = seen.get(fingerprint)
            if file is None:
                file = artwork / f"{row['frame_id']}.png"
                composed.save(file, compress_level=2)
                seen[fingerprint] = file
            preview = preview_tile(composed)
            encoder.stdin.write(preview.tobytes())
            if index in anchors:
                item = anchors.index(index)
                x, y = (item % 5) * 248, (item // 5) * 396
                draw.text((x + 14, y + 8), f"F{index:03d} {row['pose_phase']}", fill="white")
                sheet.paste(preview.resize((228, 342), Image.Resampling.LANCZOS), (x + 10, y + 34))
            frames.append({"frame_id": row["frame_id"], "index": index, "phase": row["pose_phase"],
                           "source_60fps_index": sample, "source_patch": entry, "source_patch_sha256": tile_hash,
                           "source_pelvis_shift_px": body_x, "source_chest_lift_px": lift,
                           "file": file.relative_to(draft).as_posix(), "sha256": sha256(file),
                           "pixel_sha256": fingerprint, "alpha_verified": True, "visual_status": "UNKNOWN"})
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError("FFmpeg failed to encode the crossed-arms draft")
    probe = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
        "stream=r_frame_rate,nb_frames", "-of", "json", str(temp)], text=True)
    stream = json.loads(probe)["streams"][0]
    if (stream["r_frame_rate"], int(stream["nb_frames"])) != ("24/1", len(rows)):
        raise ValueError("Saved preview timing differs from the design")
    temp.replace(video)
    sheet.save(draft / "contact-sheet.png")
    manifest = {"action_id": ACTION, "kind": "offline full-canvas timing and weight-shift study", "fps": 24,
                "exposures": len(rows), "distinct_full_rgba_drawings": len(seen), "formal_passes": 0,
                "remote_requests": 0, "artwork_validation": "UNKNOWN", "source_manifest": str(table),
                "source_manifest_sha256": sha256(table), "source_full_body": str(baseline),
                "source_full_body_sha256": sha256(baseline), "historical_art_approval": track["art_approved"],
                "limits": ["Hands, arms and sleeves use the historical registered action artwork.",
                           "The new shared chest and hip field keeps both shoe positions fixed.",
                           "Contacts, depth of the crossed hands, and shoulders remain to be visually approved."],
                "preview": {"file": video.name, "sha256": sha256(video), "container_frames": len(rows)},
                "frames": frames}
    write_json(draft / "manifest.json", manifest)
    (draft / "SHA256SUMS.txt").write_text("".join(f"{sha256(path)}  {path.relative_to(draft)}\n"
            for path in sorted([*seen.values(), video, draft / "contact-sheet.png", draft / "manifest.json"])))
    return manifest


if __name__ == "__main__":
    workspace = Path.cwd()
    publication = build(workspace, workspace.parent.parent)
    print({key: publication[key] for key in ("exposures", "distinct_full_rgba_drawings", "formal_passes")})
