import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

from factory.quality import Quality, sha256


class QualityTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        (self.root / "config").mkdir()
        (self.root / "00_IDENTITY").mkdir()
        config = json.loads((Path(__file__).resolve().parents[1] / "config/quality.json").read_text())
        config["canvas"] = {"width": 100, "height": 150}
        config["minimum_clear_border_px"] = 5
        (self.root / "config/quality.json").write_text(json.dumps(config))
        source = self.save("source.png", 22, 14)
        lock = {"canonical_source": {"path": source.name, "sha256": sha256(source)}}
        (self.root / "00_IDENTITY/IDENTITY_LOCK.json").write_text(json.dumps(lock))
        self.quality = Quality(self.root)

    def save(self, name, left, top, *, variant=False, mirror=False):
        image = Image.new("RGBA", (100, 150))
        draw = ImageDraw.Draw(image)
        draw.rectangle((left, top, left + 22, top + 62), fill=(155, 92, 202, 255))
        draw.ellipse((left + 2, top + 6, left + 7, top + 13), fill=(13, 21, 27, 255))
        if variant:
            draw.rectangle((left + 10, top + 28, left + 22, top + 44), fill=(220, 160, 10, 255))
        if mirror:
            image = image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        path = self.root / name
        image.save(path)
        return path

    def row(self, index, output=None, digest=None):
        return {
            "frame_id": f"TEST_{index:04d}",
            "action_id": "TEST", "frame_index": index,
            "output_path": output.name if output else None,
            "output_hash": digest or (sha256(output) if output else None),
        }

    def test_alpha_and_valid_frame_without_visual_approval(self):
        image = self.save("a.png", 22, 14, variant=True)
        first, second = self.quality.inspect([self.row(0, image), self.row(1)])
        self.assertEqual(first["runtime_status"], "PASS")
        self.assertEqual(first["identity_status"], "UNKNOWN")
        self.assertEqual(first["visual_status"], "UNKNOWN")
        self.assertTrue(first["alpha_verified"])
        self.assertIn("face", first["similarity_crop_mae"])
        self.assertEqual(second["runtime_status"], "UNKNOWN")
        self.assertFalse(second["alpha_verified"])

    def test_duplicate_mirrored_and_shifted_pixel_hashes(self):
        first = self.save("a.png", 21, 14)
        second = self.save("b.png", 27, 19)
        third = self.save("flip.png", 21, 14, mirror=True)
        report = self.quality.inspect([self.row(0, first), self.row(1, second), self.row(2, third)])
        self.assertEqual(report[0]["runtime_status"], "REWORK")
        self.assertEqual(
            [duplicate["kind"] for duplicate in report[0]["duplicate_frames"]],
            ["same_foreground_pixels_including_shifted", "mirrored_pixels"],
        )
        self.assertTrue(any(
            alert["signal"] == "near_duplicate_or_rescale" for alert in report[0]["neighbor_warnings"]
        ))

    def test_out_of_bounds_and_hash_mismatch(self):
        image = self.save("edge.png", 0, 4)
        report, = self.quality.inspect([self.row(0, image, "a" * 64)])
        self.assertEqual(report["runtime_status"], "REWORK")
        self.assertIn("foreground_near_or_crosses_canvas_edge", report["checks"]["issues"])
        self.assertIn("hash_mismatch", report["checks"]["issues"])

    def test_opaque_wrong_size_and_unreadable(self):
        solid = self.root / "solid.png"
        Image.new("RGBA", (100, 150), (255, 255, 255, 255)).save(solid)
        small = self.root / "small.png"
        Image.new("RGBA", (1, 1)).save(small)
        invalid = self.root / "invalid.png"
        invalid.write_bytes(b"bad")
        report = self.quality.inspect([self.row(0, solid), self.row(1, small), self.row(2, invalid)])
        self.assertFalse(report[0]["alpha_verified"])
        self.assertIn("canvas_dimensions", report[1]["checks"]["issues"])
        self.assertIn("png_unreadable", report[2]["checks"]["issues"])


if __name__ == "__main__":
    unittest.main()
