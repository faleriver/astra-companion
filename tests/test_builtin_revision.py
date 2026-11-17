import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, mock

from PIL import Image

from factory.builtin_assembly import MASTER_A, assemble
from factory.builtin_revision import prepare_revision


class BuiltinRevisionTest(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.action = "WINGS_001"
        self._json("config/production.json", {
            "canvas": {"width": 64, "height": 96, "fps": 24, "safe_inset_px": 4},
        })
        self._json("motion_design/actions.json", {
            "actions": [{"id": self.action, "title": "展翼", "frame_count": 8}],
        })
        plan = self.root / "generation/jobs/batch01.jsonl"
        plan.parent.mkdir(parents=True)
        plan.write_text("".join(json.dumps({
            "frame_id": self._id(index), "frame_index": index, "action_id": self.action, "fps": 24,
            "pose_phase": "WING_BONES_OPEN", "role": "key",
            "foot_contacts": {
                "sl": {"mode": "air", "canvas_xy": [30, 70 - index]},
                "sr": {"mode": "air", "canvas_xy": [42, 64 - index]},
            },
        }) + "\n" for index in range(8)), encoding="utf-8")
        self._art(self.root / MASTER_A, (60, 100, 140, 255), (10, 8, 54, 85), size=(64, 96))

    def _id(self, index):
        return f"{self.action}_F{index:04d}"

    def _json(self, path, obj):
        file = self.root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(json.dumps(obj), encoding="utf-8")
        return file

    @staticmethod
    def _art(path, color, box, *, size=(64, 96)):
        path.parent.mkdir(parents=True, exist_ok=True)
        image = Image.new("RGBA", size)
        image.paste(color, box)
        image.save(path)

    def _drawing(self, source, index, *, color=(40, 88, 175, 255), size=(64, 96), box=(10, 8, 54, 85)):
        folder = self.root / source / self._id(index)
        png = folder / "raw.png"
        self._art(png, color, box, size=size)
        (folder / "prompt.txt").write_text("fixture prompt", encoding="utf-8")
        self._json(folder / "metadata.json", {"frame_id": self._id(index)})
        return png

    def _prior(self):
        source = Path("generated/original")
        image = self._drawing(source, 2)
        raw_sha = hashlib.sha256(image.read_bytes()).hexdigest()
        self._json(f"old-placements/{self._id(2)}.json", {
            "schema": 1, "frame_id": self._id(2), "source_sha256": raw_sha,
            "scale": 1.0, "offset_x": 0, "offset_y": 0, "method": "measured input",
        })
        self._drawing(source, 4)
        out = Path("draft/previous")
        assemble(self.root, self.action, source, out, placements_dir=Path("old-placements"), render_video=False)
        return out / "manifest.json", image

    def test_previous_placement_is_reused_only_for_the_selected_raw_sha(self):
        prior, original = self._prior()
        old_raw = original.read_bytes()
        source = Path("generated/new")
        revised = self._drawing(source, 4, color=(155, 40, 70, 255))
        new = self._drawing(source, 5)
        out = Path("revision/second")
        report = prepare_revision(self.root, self.action, out, previous=prior, sources=[source])
        selection = json.loads((self.root / out / "selection.json").read_text())
        self.assertEqual(selection[self._id(2)], str(original.parent.relative_to(self.root)))
        self.assertEqual(selection[self._id(4)], str(revised.parent.relative_to(self.root)))
        self.assertEqual(selection[self._id(5)], str(new.parent.relative_to(self.root)))
        self.assertEqual(report["frames"][self._id(2)]["placement_status"], "manually recorded")
        self.assertEqual(report["frames"][self._id(4)]["change"], "replacement")
        self.assertEqual(report["frames"][self._id(4)]["placement_status"], "provisional")
        self.assertEqual(original.read_bytes(), old_raw)
        result = assemble(self.root, self.action, source, Path("draft/current"),
                          selection_path=out / "selection.json", placements_dir=out / "placements", render_video=False)
        self.assertEqual(result["provided_key_drawings"], 3)

    def test_fixed_scale_reports_wide_wings_instead_of_silently_shrinking(self):
        source = Path("generated/new")
        image = self._drawing(source, 4, size=(90, 96), box=(2, 8, 88, 85))
        seed = self._json("shoe.json", {self._id(4): {
            "raw_sha256": hashlib.sha256(image.read_bytes()).hexdigest(), "near": [32, 84],
        }})
        output = Path("revision/fixed")
        with mock.patch("factory.builtin_revision.NEAR_SHOE_ROI_A", (28, 80, 45, 90)):
            report = prepare_revision(self.root, self.action, output, sources=[source], measurements=seed, scale=1.0)
        self.assertEqual(report["a_shoe_anchor"]["visible_tip_xy"], [36, 84])
        self.assertFalse(report["frames"][self._id(4)]["within_canvas"])
        self.assertFalse(report["ground_verified"])
        sidecar = json.loads((self.root / output / "placements" / f"{self._id(4)}.json").read_text())
        self.assertEqual([sidecar["scale"], sidecar["offset_x"], sidecar["offset_y"]], [1.0, 4.0, 0.0])

    def test_replaced_source_cannot_reproduce_a_prior_selection(self):
        prior, original = self._prior()
        self._art(original, (88, 67, 122, 255), (10, 8, 54, 85))
        with self.assertRaisesRegex(ValueError, "no longer matches"):
            prepare_revision(self.root, self.action, Path("revision/changed"), previous=prior)

    def test_timeline_placement_preserves_airborne_target_and_reports_other_shoe(self):
        source = Path("generated/new")
        image = self._drawing(source, 4)
        seed = self._json("shoe.json", {self._id(4): {
            "raw_sha256": hashlib.sha256(image.read_bytes()).hexdigest(),
            "anchor": "far", "near": [30, 72], "far": [41, 70],
        }})
        output = Path("revision/airborne")
        report = prepare_revision(self.root, self.action, output, sources=[source],
                                  measurements=seed, scale=1.0, follow_plan=True)
        tracking = report["frames"][self._id(4)]["timeline_tracking"]
        self.assertEqual(tracking["projected_shoe_points"]["far"], [42, 60])
        self.assertEqual(tracking["delta_from_plan_xy"]["near"], [1, -4])
        self.assertEqual(tracking["planned_contacts"]["far"]["mode"], "air")
        self.assertFalse(report["ground_verified"])
        centered = prepare_revision(self.root, self.action, Path("revision/centered"), sources=[source],
                                    measurements=seed, scale=1.0, follow_plan=True, center_x=True)
        tracked = centered["frames"][self._id(4)]["timeline_tracking"]
        self.assertEqual(tracked["delta_from_plan_xy"], {"near": [0, -4], "far": [-1, 0]})
