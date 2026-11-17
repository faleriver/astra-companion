"""Import one real built-in drawing with recorded references into the local review queue."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from .builtin_assembly import _file, _read_json, _sha, _write_json
from .quality import Quality
from .queue import Queue


def import_builtin(root: Path, manifest_path: Path, frame_id: str) -> dict:
    root = root.resolve()
    manifest = (root / manifest_path).resolve(strict=True)
    _file(root, manifest)
    row = next((row for row in _read_json(manifest)["frames"] if row["frame_id"] == frame_id), None)
    if row is None or row["source_kind"] != "builtin_generated" or row["duplicate_source_of"]:
        raise ValueError("frame is missing or is not an independent built-in drawing")
    if row["foreground_may_be_clipped_by_placement"]:
        raise ValueError("registered drawing may be clipped")
    source = {key: (root / file["path"]).resolve(strict=True) for key, file in row["source_files"].items()}
    for key, path in source.items():
        if _file(root, path)["sha256"] != row["source_files"][key]["sha256"]:
            raise ValueError(f"recorded {key} hash no longer matches")
    raw, prompt, metadata = (source[key] for key in ("raw", "prompt", "metadata"))
    receipt = _read_json(metadata)
    if receipt.get("tool") != "ChatGPT built-in image_gen" or receipt.get("frame_id", receipt.get("id")) != frame_id:
        raise ValueError("receipt does not describe this built-in drawing")
    if receipt.get("raw_sha256") != _sha(raw) or receipt.get("prompt_sha256") != _sha(prompt):
        raise ValueError("receipt does not match the original PNG and prompt")
    lock = metadata.with_name("generation-reference-lock.json")
    evidence = _read_json(lock)
    queue = Queue(root)
    queue.initialize()
    references = queue.local_references(frame_id)
    digest_by_role = {row["role"]: row["sha256"] for row in references}
    if (evidence.get("frame_id") != frame_id or evidence.get("references") != references
            or evidence.get("reference_sha256") != digest_by_role):
        raise ValueError("generation reference lock differs from the current verified references")
    used = set()
    for ref in receipt["input_references"]:
        path = (root / ref["path"]).resolve(strict=True)
        record = _file(root, path)
        if record["sha256"] != ref["sha256"]:
            raise ValueError(f"actual input reference no longer matches {path.name}")
        used.add((record["path"], record["sha256"]))
    expected = {(ref["path"], ref["sha256"]) for ref in references}
    if not expected.issubset(used):
        raise ValueError("generation receipt does not include all locked references")

    png = (manifest.parent / row["registered_path"]).resolve(strict=True)
    if not png.is_relative_to(manifest.parent) or _sha(png) != row["registered_sha256"]:
        raise ValueError("registered drawing no longer matches the assembly manifest")
    inspection = Quality(root).inspect([{
        "action_id": frame_id.rsplit("_F", 1)[0], "frame_id": frame_id,
        "frame_index": row["frame_index"], "output_path": str(png.relative_to(root)),
        "output_hash": row["registered_sha256"],
    }])[0]
    if inspection["runtime_status"] != "PASS":
        raise ValueError(f"registered drawing failed Q5: {inspection['checks'].get('issues')}")

    sources = [raw, prompt, metadata, lock, manifest]
    placement = row["placement"].get("placement_record")
    if placement:
        path = (root / placement["path"]).resolve(strict=True)
        if _file(root, path)["sha256"] != placement["sha256"]:
            raise ValueError("registered drawing's placement record no longer matches")
        sources.append(path)
    provenance = {
        "schema": 1, "frame_id": frame_id, "png_sha256": row["registered_sha256"],
        "tool": receipt["tool"], "reference_sha256": digest_by_role,
        "method": "Independently generated whole-body PNG, locally cleaned and registered to the shared canvas. Visual QA pending.",
        "source_files": [{"path": str(path.resolve()), "sha256": _sha(path)} for path in sources],
    }
    target = metadata.with_name("local-import.json")
    if target.exists():
        if _read_json(target) != provenance:
            raise ValueError("this attempt already has a different import provenance record")
    else:
        _write_json(target, provenance)
    return queue.import_local(frame_id, png, target)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("frames", nargs="+")
    parser.add_argument("--root", type=Path, default=Path.cwd())
    args = parser.parse_args()
    failed = False
    for frame in args.frames:
        try:
            print(json.dumps(import_builtin(args.root, args.manifest, frame), ensure_ascii=False))
        except (OSError, KeyError, TypeError, ValueError) as error:
            failed = True
            print(json.dumps({"frame_id": frame, "error": str(error)}, ensure_ascii=False))
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
