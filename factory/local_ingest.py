"""Read a local drawing and its provenance without changing the source files."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import re
import stat

MAX_LOCAL_PNG = 64 * 1024 * 1024
MAX_PROVENANCE = 128 * 1024
SHA256 = re.compile(r"[a-f0-9]{64}\Z")


@dataclass(frozen=True)
class LocalArt:
    content: bytes
    provenance: dict


def _display(root: Path, path: Path) -> str:
    return str(path.relative_to(root) if path.is_relative_to(root) else path)


def _file(path: Path) -> Path:
    path = Path(path).expanduser().resolve(strict=True)
    if not stat.S_ISREG(path.stat().st_mode):
        raise ValueError(f"expected a regular local file: {path}")
    return path


def _read(path: Path, limit: int) -> bytes:
    with path.open("rb") as file:
        content = file.read(limit + 1)
    if len(content) > limit:
        raise ValueError(f"local input exceeds {limit} bytes: {path.name}")
    return content


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _text(value, field: str, limit: int) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > limit or "\x00" in value:
        raise ValueError(f"expected nonempty provenance field: {field}")
    return value.strip()


def _digest(value, field: str) -> str:
    if not isinstance(value, str) or not SHA256.fullmatch(value):
        raise ValueError(f"expected SHA-256 digest: {field}")
    return value


def read_art(root: Path, frame_id: str, png: Path, manifest: Path) -> LocalArt:
    png, manifest = _file(png), _file(manifest)
    if png.suffix.lower() != ".png":
        raise ValueError("local artwork must be a .png file")
    raw_manifest = _read(manifest, MAX_PROVENANCE)
    metadata = json.loads(raw_manifest)
    if (not isinstance(metadata, dict) or type(metadata.get("schema")) is not int
            or metadata["schema"] != 1 or metadata.get("frame_id") != frame_id):
        raise ValueError("local provenance must use schema 1 and identify the selected frame")
    content = _read(png, MAX_LOCAL_PNG)
    output_hash = _digest(metadata.get("png_sha256"), "png_sha256")
    if _sha(content) != output_hash:
        raise ValueError("local artwork does not match the recorded PNG digest")
    references = metadata.get("reference_sha256")
    if not isinstance(references, dict) or not references:
        raise ValueError("reference_sha256 must record the exact drawing references by role")
    for role, hash_value in references.items():
        _digest(hash_value, f"reference_sha256.{role}")
    records = metadata.get("source_files", [])
    if not isinstance(records, list) or len(records) > 64:
        raise ValueError("source_files must be a list of at most 64 editable inputs")
    provenance = {
        "schema": 1,
        "frame_id": frame_id,
        "input_path": _display(root, png),
        "input_sha256": output_hash,
        "manifest_path": _display(root, manifest),
        "manifest_sha256": _sha(raw_manifest),
        "tool": _text(metadata.get("tool"), "tool", 200),
        "method": _text(metadata.get("method"), "method", 3000),
        "reference_sha256": references,
        "source_files": [],
    }
    if "artist" in metadata:
        provenance["artist"] = _text(metadata["artist"], "artist", 150)
    for record in records:
        if not isinstance(record, dict):
            raise ValueError("source_files entries must contain path and sha256")
        source = _file(manifest.parent / _text(record.get("path"), "source_files.path", 4096))
        expected = _digest(record.get("sha256"), "source_files.sha256")
        with source.open("rb") as file:
            if hashlib.file_digest(file, "sha256").hexdigest() != expected:
                raise ValueError(f"editable source digest mismatch: {source.name}")
        provenance["source_files"].append({"path": _display(root, source), "sha256": expected})
    return LocalArt(content, provenance)
