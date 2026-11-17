import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from PIL import Image

from factory.builtin_assembly import MASTER_A, assemble
from factory.builtin_continuity import compare


class BuiltinContinuityTest(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.fps = 24
        self._json("config/production.json", {"canvas": {"width": 64, "height": 96, "fps": self.fps}})
        self._json("config/quality.json", {"compare_regions": {
            "face": [.15, .02, .55, .37], "hands": [.11, .27, .88, .65], "costume": [.14, .32, .90, .97],
        }})
        self._json("motion_design/actions.json", {
            "actions": [{"id": "HEART_001", "title": "双手比心", "frame_count": 12}],
        })
        path = self.root / "generation/jobs/batch01.jsonl"
        path.parent.mkdir(parents=True)
        path.write_text("".join(json.dumps({
            "frame_id": self.frame(index), "frame_index": index, "action_id": "HEART_001",
            "fps": self.fps, "pose_phase": "PREPARE" if index < 5 else "CONTACT", "role": "key",
        }) + "\n" for index in range(12)), encoding="utf-8")
        self._make_plate(self.root / MASTER_A, (240, 230, 220, 255), (100, 85, 66, 255))
        self.a = self._draft("before", [(2, 82, 127), (8, 100, 175)])
        self.b = self._draft("after", [(2, 82, 127), (5, 90, 141), (8, 100, 175)])

    @staticmethod
    def frame(index):
        return f"HEART_001_F{index:04d}"

    def _json(self, path, data):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(data), encoding="utf-8")

    @staticmethod
    def _make_plate(path, face, costume):
        path.parent.mkdir(parents=True, exist_ok=True)
        image = Image.new("RGBA", (64, 96))
        image.paste(costume, (10, 12, 56, 90))
        image.paste(face, (17, 15, 42, 37))
        image.save(path)

    def _draft(self, name, drawings):
        source = Path("generated") / name
        for index, face, cloth in drawings:
            folder = source / self.frame(index)
            raw = self.root / folder / "raw.png"
            self._make_plate(raw, (face, face, face, 255), (cloth, cloth, cloth, 255))
            (self.root / folder / "prompt.txt").write_text("fixture prompt", encoding="utf-8")
            self._json(folder / "metadata.json", {"frame_id": self.frame(index)})
        out = Path("draft") / name
        assemble(self.root, "HEART_001", source, out, rest_anchor=MASTER_A, render_video=False)
        return out / "manifest.json"

    def test_counts_distinct_drawings_without_mistaking_reference_or_hold(self):
        report = compare(self.root, self.a, self.b)
        self.assertEqual(report["added_drawing_indices"], [5])
        self.assertEqual(report["before"]["provided_distinct_source_drawings"], 2)
        self.assertEqual(report["after"]["provided_distinct_source_drawings"], 3)
        self.assertEqual(report["before"]["exposures_by_kind"]["reference_exposures"]["count"], 3)
        self.assertEqual(report["before"]["exposures_by_kind"]["held_generated_exposures"]["count"], 7)
        self.assertEqual(report["after"]["exposures_by_kind"]["held_generated_exposures"]["count"], 6)
        self.assertEqual(report["before"]["drawing_intervals"]["max_frames"], 6)
        self.assertEqual(report["after"]["drawing_intervals"]["max_frames"], 3)
        self.assertEqual(report["before"]["longest_same_generated_display"]["exposures"], 6)
        self.assertEqual(report["after"]["longest_same_generated_display"]["exposures"], 3)
        for name in ("face", "costume"):
            peak = report["before"]["peaks_between_new_drawings"][name]
            self.assertEqual([peak["from_frame"], peak["to_frame"]], [2, 8])
            self.assertEqual(peak["adjacent_display_exposures"], [7, 8])

    def test_rejects_hold_mislabeled_as_an_additional_drawing(self):
        target = self.root / self.b
        payload = json.loads(target.read_text())
        payload["exposures"][3]["provided_key_drawing"] = True
        self._json(self.b, payload)
        with self.assertRaisesRegex(ValueError, "undeclared image or timing"):
            compare(self.root, self.a, self.b)

    def test_rejects_replaced_registered_image(self):
        target = self.root / self.b
        payload = json.loads(target.read_text())
        altered = target.parent / payload["frames"][0]["registered_path"]
        self._make_plate(altered, (250, 30, 80, 255), (0, 80, 70, 255))
        with self.assertRaisesRegex(ValueError, "recorded evidence"):
            compare(self.root, self.a, self.b)
