import hashlib
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless

from PIL import Image

from factory.builtin_assembly import assemble


class BuiltinAssemblyTest(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.source = Path("generated/HEART_001/test")
        self.out = Path("drafts/HEART_001/test")
        self.ids = [f"HEART_001_F{index:04d}" for index in range(8)]
        self._json("config/production.json", {
            "canvas": {"width": 100, "height": 150, "fps": 24, "source_mapping": {
                "source_width": 70, "source_height": 115, "scale": 1,
                "offset_x": 15, "offset_y": 15,
            }},
        })
        self._json("motion_design/actions.json", {
            "actions": [{"id": "HEART_001", "title": "双手比心", "frame_count": len(self.ids)}],
        })
        plan = self.root / "generation/jobs/batch01.jsonl"
        plan.parent.mkdir(parents=True)
        plan.write_text("".join(json.dumps({
            "frame_id": frame_id, "frame_index": index, "action_id": "HEART_001",
            "fps": 24, "pose_phase": "test pose", "role": "key" if index in (0, 2, 5) else "inbetween",
        }) + "\n" for index, frame_id in enumerate(self.ids)), encoding="utf-8")

    def _json(self, path, value):
        part = self.root / path
        part.parent.mkdir(parents=True, exist_ok=True)
        part.write_text(json.dumps(value), encoding="utf-8")
        return part

    def _raw(self, index, *, color=(80, 40, 160, 255), transparent=True, source=None):
        frame_id = self.ids[index]
        source = self.source if source is None else source
        folder = self.root / source / frame_id
        folder.mkdir(parents=True)
        png = Image.new("RGBA", (64, 96), (0, 0, 0, 0) if transparent else (200, 200, 200, 255))
        png.paste(color, (10, 8, 36, 92))
        path = folder / "raw.png"
        png.save(path)
        (folder / "prompt.txt").write_text("An actual recorded prompt", encoding="utf-8")
        self._json(source / frame_id / "metadata.json", {"frame_id": frame_id, "provider": "fixture"})
        return path

    def _assemble(self, **options):
        return assemble(self.root, "HEART_001", self.source, self.out, **options)

    def test_collects_only_present_drawings_and_records_exact_holds(self):
        first = self._raw(2)
        second = self._raw(5, color=(40, 120, 85, 255))
        original = {path: path.read_bytes() for path in (first, second)}
        pending = self.root / self.source / self.ids[0]
        pending.mkdir()
        (pending / "prompt.txt").write_text("scheduled", encoding="utf-8")
        proof = self._assemble(render_video=False)
        self.assertEqual(proof["provided_key_drawings"], 2)
        self.assertEqual(proof["unique_rgba_frames"], 2)
        self.assertEqual(proof["exposure_count"], 8)
        self.assertEqual(proof["held_exposures"], 4)
        self.assertEqual(proof["empty_lead_exposures"], 2)
        self.assertEqual([item["displayed_frame_id"] for item in proof["exposures"]],
                         [None, None, self.ids[2], self.ids[2], self.ids[2], self.ids[5], self.ids[5], self.ids[5]])
        self.assertEqual(proof["pending_source_folders"], [{"frame_id": self.ids[0], "missing": ["raw.png", "metadata.json"]}])
        self.assertEqual(proof["interpolated_frames"], 0)
        self.assertEqual(proof["frames_contributed_to_batch01"], 0)
        self.assertEqual(proof["frames"][0]["placement"]["source_shoe_points"], {})
        self.assertFalse(proof["ground_verified"])
        for path, source in original.items():
            self.assertEqual(path.read_bytes(), source)
        self.assertFalse((self.root / "generation/queue.sqlite3").exists())

    def test_manual_shoe_points_are_projected_and_never_ground_verified(self):
        raw = self._raw(2)
        self._json(raw.parent / "placement.json", {
            "schema": 1, "frame_id": self.ids[2], "source_sha256": hashlib.sha256(raw.read_bytes()).hexdigest(),
            "scale": 1.5, "offset_x": 5, "offset_y": 8,
            "method": "manually pointed shoe tip", "shoe_points": {"near": [10, 40]},
        })
        proof = self._assemble(render_video=False)
        record = proof["frames"][0]["placement"]
        self.assertEqual(record["projected_shoe_points"], {"near": [20.0, 68.0]})
        self.assertFalse(record["ground_verified"])

    def test_wrong_manual_source_hash_refuses_output(self):
        raw = self._raw(2)
        self._json(raw.parent / "placement.json", {
            "schema": 1, "frame_id": self.ids[2], "source_sha256": "0" * 64,
        })
        with self.assertRaisesRegex(ValueError, "actual raw image"):
            self._assemble(render_video=False)
        self.assertFalse((self.root / self.out).exists())

    def test_identical_source_pixels_are_not_double_counted(self):
        self._raw(0)
        self._raw(2)
        proof = self._assemble(render_video=False)
        self.assertEqual(proof["provided_key_drawings"], 2)
        self.assertEqual(proof["unique_rgba_frames"], 1)
        self.assertEqual(proof["frames"][1]["duplicate_source_of"], self.ids[0])
        self.assertFalse(proof["exposures"][2]["independent_key_drawing"])

    def test_opaque_input_remains_visible_with_explicit_alpha_diagnostic(self):
        self._raw(0, transparent=False)
        proof = self._assemble(render_video=False)
        self.assertFalse(proof["frames"][0]["source_has_true_alpha"])
        self.assertTrue((self.root / self.out / proof["frames"][0]["registered_path"]).is_file())

    def test_selection_uses_the_retake_and_preserves_original_bytes(self):
        existing = self._raw(2)
        original = existing.read_bytes()
        replacement = self._raw(2, color=(110, 50, 23, 255), source=Path("retakes"))
        new_key = self._raw(5, color=(90, 70, 160, 255), source=Path("retakes"))
        selection = self._json("selection.json", {
            self.ids[2]: str(replacement.parent.relative_to(self.root)),
            self.ids[5]: str(new_key.parent.relative_to(self.root)),
        })
        proof = self._assemble(selection_path=selection, render_video=False)
        self.assertEqual(proof["provided_key_drawings"], 2)
        self.assertEqual(proof["selection_record"]["path"], "selection.json")
        self.assertEqual(proof["frames"][0]["source_files"]["raw"]["sha256"], hashlib.sha256(replacement.read_bytes()).hexdigest())
        self.assertEqual(existing.read_bytes(), original)

    def test_incomplete_explicit_retake_does_not_fall_back_to_old_art(self):
        self._raw(2)
        selection = self._json("selection.json", {self.ids[2]: "awaiting-retake"})
        with self.assertRaisesRegex(ValueError, "selected source.*incomplete"):
            self._assemble(selection_path=selection, render_video=False)

    def test_rest_anchor_keeps_reference_exposures_separate(self):
        self._raw(2)
        anchor = self.root / "rest.png"
        image = Image.new("RGBA", (100, 150))
        image.paste((30, 75, 101, 255), (18, 16, 80, 130))
        image.save(anchor)
        proof = self._assemble(rest_anchor=anchor, render_video=False)
        self.assertEqual(proof["unique_rgba_frames"], 1)
        self.assertEqual(proof["provided_key_drawings"], 1)
        self.assertEqual(proof["held_exposures"], 4)
        self.assertEqual(proof["reference_exposures"], 3)
        self.assertEqual(proof["empty_lead_exposures"], 0)
        self.assertEqual([row["frame_index"] for row in proof["reference_frames"]], [0, 7])
        for index in (0, 1, 7):
            self.assertEqual(proof["exposures"][index]["source_kind"], "identity_reference")
            self.assertFalse(proof["exposures"][index]["independent_key_drawing"])
        copied = self.root / self.out / proof["reference_frames"][0]["registered_path"]
        self.assertEqual(copied.read_bytes(), anchor.read_bytes())

    @skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "local video tools unavailable")
    def test_video_uses_exact_original_frame_clock(self):
        self._raw(2)
        self._raw(5, color=(90, 40, 112, 255))
        proof = self._assemble()
        self.assertEqual(proof["preview"]["ffprobe"]["avg_frame_rate"], "24/1")
        self.assertEqual(proof["preview"]["ffprobe"]["nb_read_frames"], "8")
        self.assertTrue((self.root / self.out / proof["preview"]["file"]).is_file())
