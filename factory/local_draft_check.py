"""Verify local draft PNGs, exact-pixel reuse, and media timing against the plan."""

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess

from PIL import Image

from .quality import inside, load_plan, sha256, write_json


def inspect_png(path, checksum, dimensions):
    if sha256(path) != checksum:
        raise ValueError(f"SHA-256 mismatch: {path}")
    with Image.open(path, formats=["PNG"]) as image:
        if image.mode != "RGBA" or image.size != dimensions or image.n_frames != 1:
            raise ValueError(f"Unexpected PNG format: {path}")
        image.load()
        alpha = image.getchannel("A")
        if alpha.getextrema() != (0, 255):
            raise ValueError(f"PNG fails transparent/opaque pixel requirement: {path}")
        box = alpha.point(lambda a: 255 if a >= 128 else 0).getbbox()
        width, height = dimensions
        margin = min(box[0], box[1], width - box[2], height - box[3])
        # Transparent RGB padding has no visual information and must not
        # distinguish two otherwise identical full-canvas drawings.
        outside = alpha.point([255] + [0] * 255)
        image.paste((0, 0, 0, 0), mask=outside)
        return hashlib.sha256(image.tobytes()).hexdigest(), margin


def inspect_video(path, checksum, exposures):
    if sha256(path) != checksum:
        raise ValueError(f"Video SHA-256 mismatch: {path}")
    probe = subprocess.check_output(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
        "-show_entries", "stream=avg_frame_rate,nb_read_frames,duration", "-of", "json", str(path)], text=True)
    stream, = json.loads(probe)["streams"]
    if (stream["avg_frame_rate"], int(stream["nb_read_frames"])) != ("24/1", exposures):
        raise ValueError(f"Incorrect video framing or duration: {path}")
    return float(stream["duration"])


def frame_path(draft, row):
    name = row["file"]
    path = inside(draft, name)
    return path if path.is_file() else inside(draft, f"rgba/{name}")


def verify(root):
    config = json.loads((root / "config/production.json").read_text())
    canvas = config["canvas"]
    dimensions = canvas["width"], canvas["height"]
    paths = json.loads((root / "config/local-drafts.json").read_text())
    grouped = defaultdict(list)
    for item in load_plan(root):
        grouped[item["action_id"]].append(item["frame_id"])
    if set(grouped) != set(paths):
        raise ValueError("Draft and planning action IDs differ")
    unique = {}
    overview = []
    with ThreadPoolExecutor(max_workers=3) as executor:
        for action, relative in paths.items():
            manifest_path = inside(root, relative)
            manifest = json.loads(manifest_path.read_text())
            draft = manifest_path.parent
            frames = manifest["frames"]
            if manifest["action_id"] != action or manifest["fps"] != 24:
                raise ValueError(f"Draft metadata differs from its plan: {action}")
            if any(manifest.get(key, 0) != 0 for key in ("provider_calls", "image_api_requests", "remote_requests")):
                raise ValueError(f"Draft was not made offline: {action}")
            if [item["frame_id"] for item in frames] != grouped[action]:
                raise ValueError(f"Draft frame IDs do not match the planned timeline: {action}")
            filenames = {}
            for frame in frames:
                image = frame_path(draft, frame)
                checksum = frame["sha256"]
                if image in filenames and filenames[image][0] != checksum:
                    raise ValueError(f"Repeated exposure declared a different hash: {image}")
                if image not in filenames:
                    filenames[image] = checksum, executor.submit(inspect_png, image, checksum, dimensions)
            hashes, margins = [], []
            for frame in frames:
                image = frame_path(draft, frame)
                fingerprint, minimum_margin = filenames[image][1].result()
                hashes.append(fingerprint)
                margins.append(minimum_margin)
                unique.setdefault(fingerprint, []).append(frame["frame_id"])
            video = manifest.get("video") or manifest["preview"]
            file = inside(draft, video.get("file") or video["path"])
            duration = inspect_video(file, video["sha256"], len(frames))
            overview.append({"action_id": action, "manifest": relative, "manifest_sha256": sha256(manifest_path),
                             "exposures": len(frames), "unique_rgba_files": len(filenames),
                             "unique_visual_rgba_pixels": len(set(hashes)), "duration_seconds": duration,
                             "minimum_visible_margin_px": min(margins), "sha256_verified_pngs": len(filenames),
                             "video": file.relative_to(root).as_posix(), "video_sha256": video["sha256"]})
    report = {"stage": "draft", "approval": "UNKNOWN", "fps": 24, "canvas": list(dimensions),
              "exposures": sum(len(ids) for ids in grouped.values()), "unique_visual_rgba_pixels": len(unique),
              "formal_passes": 0, "duplicate_exposure_frame_ids": [ids for ids in unique.values() if len(ids) > 1],
              "actions": overview}
    write_json(root / "reports/LOCAL_DRAFT_VALIDATION.json", report)
    return report


if __name__ == "__main__":
    result = verify(Path.cwd())
    print({k: result[k] for k in ("stage", "exposures", "unique_visual_rgba_pixels", "formal_passes")})
