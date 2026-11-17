import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

from factory.quality import sha256
from factory.review import EXPECTED_CHECKS, Review, ReviewError, collect_drafts, draft_sequence


class QueueFixture:
    def __init__(self, job):
        self.job = job

    def snapshot(self):
        return {"jobs": [self.job.copy()]}

    def review(self, frame_id, decision, note, *, expected_output_sha256):
        assert self.job["frame_id"] == frame_id
        if self.job["output_hash"] != expected_output_sha256:
            raise ValueError("图像版本已变化")
        self.job["state"] = {"approve": "approved", "rework": "rework", "reject": "rejected"}[decision]

    def rework(self, frame_id, defect, *, expected_output_sha256):
        assert expected_output_sha256 == self.job["output_hash"]
        assert self.job["frame_id"] == frame_id
        self.job["state"] = "queued"
        self.job["defect"] = defect


class ReviewTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        config = json.loads((Path(__file__).resolve().parents[1] / "config/quality.json").read_text())
        config["canvas"] = {"width": 100, "height": 150}
        config["minimum_clear_border_px"] = 5
        (self.root / "config").mkdir()
        (self.root / "config/quality.json").write_text(json.dumps(config), encoding="utf-8")
        (self.root / "00_IDENTITY").mkdir()
        (self.root / "generation/jobs").mkdir(parents=True)
        self.image = Image.new("RGBA", (100, 150))
        ImageDraw.Draw(self.image).ellipse((30, 15, 70, 130), fill=(50, 150, 225, 255))
        self.image.save(self.root / "source.png")
        self.output = self.root / "generated.png"
        self.image.save(self.output)
        self.digest = sha256(self.output)
        lock = {"canonical_source": {"path": "source.png", "sha256": self.digest}}
        (self.root / "00_IDENTITY/IDENTITY_LOCK.json").write_text(json.dumps(lock), encoding="utf-8")
        self.plan = {
            "frame_id": "HEART_001_F0000", "action_id": "HEART_001", "frame_index": 0,
            "fps": 24, "pose_phase": "READY", "role": "key", "prompt": "None",
        }
        (self.root / "generation/jobs/batch01.jsonl").write_text(
            json.dumps(self.plan) + "\n", encoding="utf-8",
        )
        self.queue = QueueFixture(self.plan | {
            "state": "generated", "output_path": self.output.name, "output_hash": self.digest,
        })
        self.review = Review(self.root, queue=self.queue)

    def submit(self, decision, event_id=None, *, note="", checks=(), requeue=False):
        return self.review.submit({
            "frame_id": self.plan["frame_id"], "output_hash": self.digest,
            "last_event_id": event_id, "decision": decision, "note": note, "checks": list(checks),
        }, requeue=requeue)

    def test_can_approve_only_after_audit_and_keeps_review_hash(self):
        with self.assertRaises(ReviewError):
            self.submit("PASS")
        result = self.submit("PASS", checks=EXPECTED_CHECKS)
        self.assertEqual(result["job"]["state"], "approved")
        self.assertEqual(result["events"][0]["output_hash"], self.digest)
        self.assertEqual(self.review.export()["review_status_counts"]["PASS"], 1)
        Image.new("RGBA", (100, 150), (10, 20, 30, 255)).save(self.output)
        self.assertEqual(self.review.export()["review_status_counts"]["PASS"], 0)

    def test_stale_submission_rejected_and_rework_preserved(self):
        result = self.submit("REWORK", note="肩腋接缝还需调整")
        event_id = result["events"][0]["id"]
        with self.assertRaises(ReviewError):
            self.submit("REJECT", note="另一审核已改", event_id=None)
        result = self.submit("REQUEUE", event_id, requeue=True)
        self.assertEqual(result["job"]["state"], "queued")
        self.assertEqual([event["decision"] for event in result["events"]], ["REQUEUE", "REWORK"])
        self.assertEqual(sha256(self.output), self.digest)
        new_path = self.root / "next.png"
        self.image.putpixel((34, 50), (20, 30, 40, 255))
        self.image.save(new_path)
        self.queue.job.update(state="generated", output_path=new_path.name, output_hash=sha256(new_path))
        self.assertEqual(self.review.overview()["actions"][0]["frames"][0]["visual_status"], "UNKNOWN")
        self.assertEqual(self.review.media(self.plan["frame_id"], self.digest, history=True), self.output)

    def test_reject_retains_file_and_refuses_approval(self):
        result = self.submit("REJECT", note="翼尖被裁掉")
        self.assertEqual(result["job"]["state"], "rejected")
        with self.assertRaises(ReviewError):
            self.submit("PASS", result["events"][0]["id"], checks=EXPECTED_CHECKS)
        self.assertTrue(self.output.is_file())

    def test_preview_requires_matching_sha(self):
        preview = self.review.preview(self.plan["frame_id"], self.digest)
        with Image.open(preview) as thumbnail:
            self.assertEqual(thumbnail.mode, "RGBA")
        with self.assertRaises(ReviewError):
            self.review.media(self.plan["frame_id"], "0" * 64)


    def test_drafts_resolve_manifest_media_and_prevent_outside_reads(self):
        draft = self.root / "drafts/HEART_001/sample"
        draft.mkdir(parents=True)
        shot = draft / "contact-sheet.jpg"
        shot.write_bytes(b"placeholder")
        movie = draft / "preview.mp4"
        movie.write_bytes(b"placeholder")
        manifest = draft / "manifest.json"
        record = {"action_id": "HEART_001", "fps": 24, "exposure_count": 96,
                  "unique_rgba_frames": 95, "video": {"file": "preview.mp4"}}
        manifest.write_text(json.dumps(record))
        scan = collect_drafts(self.root)
        self.assertEqual(scan["HEART_001--sample"]["info"]["unique_rgba_frames"], 95)
        self.assertEqual(scan["HEART_001--sample"]["media"]["video"], movie)
        outside = self.root / "outside.mp4"
        outside.write_bytes(b"protected")
        movie.unlink()
        movie.symlink_to(outside)
        self.assertEqual(collect_drafts(self.root), {})

    def test_draft_sequence_resolves_only_declared_png_and_identifies_hold(self):
        registered = self.root / "registered"
        registered.mkdir()
        image = registered / "frame.png"
        image.write_bytes(self.output.read_bytes())
        relative = "registered/frame.png"
        manifest = {
            "frames": [{"registered_path": relative, "registered_sha256": self.digest}],
            "exposures": [
                {"frame_index": 0, "displayed_file": relative, "independent_key_drawing": True},
                {"frame_index": 1, "displayed_file": relative, "independent_key_drawing": False},
            ],
        }
        timeline, media = draft_sequence(self.root, manifest)
        self.assertEqual([frame["drawing"] for frame in timeline], [True, False])
        self.assertEqual(media, {"0": (image, self.digest), "1": (image, self.digest)})
        manifest["exposures"][1]["displayed_file"] = "registered/unlisted.png"
        self.assertEqual(draft_sequence(self.root, manifest), ([], {}))


if __name__ == "__main__":
    unittest.main()
