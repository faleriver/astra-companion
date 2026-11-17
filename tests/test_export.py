import hashlib
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from unittest import TestCase, mock, skipUnless

from PIL import Image

from factory.export import PACKAGE, ExportError, export_package


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class ExportTest(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.package = self.root / PACKAGE
        self.plan = []
        self.jobs = []
        self.attempts = []
        self.frames = []
        self.events = []
        self.approval(False)
        source = self.write("00_IDENTITY/source/canonical.png", b"supplied original")
        project = self.write("00_IDENTITY/source/original.ora", b"source layers")
        files = {
            path.name: {"path": str(path.relative_to(self.root)), "sha256": digest(path)}
            for path in (source, project)
        }
        self.write_json("00_IDENTITY/SOURCE_AUDIT.json", {"files": files})
        self.write_json("00_IDENTITY/IDENTITY_LOCK.json", {"canonical_source": files[source.name]})
        self.write_json("motion_design/actions.json", {
            "actions": [{"id": "TEST", "title": "测试动作", "delivery_dir": "02_TEST_002", "frame_count": 2}],
        })
        self.write_json("config/production.json", {"canvas": {"width": 32, "height": 48}})
        self.write_json("config/generation.json", {})
        for index, role in enumerate(("key", "breakdown")):
            item = {
                "frame_id": f"TEST_F{index:04d}", "action_id": "TEST", "frame_index": index, "fps": 24,
                "role": role, "pose_phase": "pose", "depends_on": [] if index == 0 else ["TEST_F0000"],
            }
            self.plan.append(item)
            self.jobs.append(dict(item, state="held", output_hash=None, output_path=None, output_attempt=None))
            self.frames.append(dict(item, visual_status="UNVERIFIED", phase="pose", queue_state="held", output_path=None,
                                    quality={"runtime_status": "UNVERIFIED", "alpha_verified": False,
                                             "output_hash": None, "source_identity_issues": []}))
        self.write("generation/jobs/batch01.jsonl", "".join(json.dumps(item) + "\n" for item in self.plan).encode())
        queue = mock.Mock(snapshot=self.snapshot)
        self.patch = mock.patch("factory.export.Review", return_value=mock.Mock(queue=queue, export=self.review))
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def write(self, relative, data):
        file = self.root / relative
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)
        return file

    def write_json(self, relative, data):
        return self.write(relative, json.dumps(data).encode())

    def approval(self, approved):
        masters = []
        if approved:
            for role in ("MASTER_00", "MASTER_01"):
                path = self.write(f"00_IDENTITY/{role}/approved.png", role.encode())
                masters.append({"path": str(path.relative_to(self.root)), "role": role, "sha256": digest(path)})
        self.write_json("00_IDENTITY/APPROVAL.json", {
            "approved": approved, "visual_direction_confirmed": True, "masters": masters,
        })

    def snapshot(self):
        return {"jobs": self.jobs, "attempts": self.attempts, "events": [],
                "billing": {"api_submissions": len(self.attempts), "reported_cost_nano_usd": 0}}

    def review(self):
        return {
            "planned_frames": len(self.frames),
            "frames_with_outputs": sum(bool(item["output_path"]) for item in self.frames),
            "review_status_counts": {"PASS": sum(item["visual_status"] == "PASS" for item in self.frames)},
            "frames": self.frames, "review_events": self.events,
        }

    def generate(self, index, *, decision="PASS", queue_state="approved", alpha_verified=True):
        job = self.jobs[index]
        frame_id = job["frame_id"]
        relative = f"frames/TEST/{frame_id}/attempt-0001.png"
        file = self.root / relative
        file.parent.mkdir(parents=True)
        image = Image.new("RGBA", (32, 48))
        image.paste((196, 30, 16, 255) if index == 0 else (101, 122, 139, 255), (4 + index, 6, 25, 42))
        image.save(file)
        identity = digest(file)
        job.update(state=queue_state, output_hash=identity, output_attempt=1, output_path=relative)
        self.frames[index].update(visual_status=decision, queue_state=queue_state, output_path=relative,
                                  quality={"runtime_status": "PASS", "alpha_verified": alpha_verified,
                                           "output_hash": identity, "source_identity_issues": []})
        self.events.append({"id": index + 1, "frame_id": frame_id, "decision": decision, "sync_state": "SYNCED",
                            "output_hash": identity, "output_path": relative})
        client_id = f"client-{index}"
        self.attempts.append({"frame_id": frame_id, "number": 1, "state": "complete", "client_request_id": client_id,
                              "output_path": relative, "output_hash": identity})
        self.write_json(relative.replace(".png", ".receipt.json"), {"client_request_id": client_id})
        return file

    def action_pngs(self):
        return sorted(path.relative_to(self.package).as_posix()
                      for path in (self.package / "02_TEST_002").rglob("*.png"))

    def test_empty_delivery_preserves_final_report_and_checksums(self):
        narrative = self.write(f"{PACKAGE}/FINAL_REPORT.md", b"provided narrative")
        summary = export_package(self.root, video=True)
        self.assertEqual(summary["eligible_frames"], 0)
        self.assertEqual(summary["actions"][0]["state"], "empty")
        self.assertEqual(self.action_pngs(), [])
        self.assertEqual(list(self.package.rglob("*.webm")), [])
        self.assertEqual(narrative.read_bytes(), b"provided narrative")
        self.assertEqual((self.package / "08_EDITABLE_SOURCE/original.ora").read_bytes(), b"source layers")
        for line in (self.package / "12_HASHES/SHA256SUMS.txt").read_text().splitlines():
            checksum, file = line.split("  ", 1)
            self.assertEqual(checksum, digest(self.package / file))

    def test_only_visual_and_technical_pass_copies_matching_bytes(self):
        self.approval(True)
        first = self.generate(0)
        self.generate(1, decision="REWORK", queue_state="rework")
        summary = export_package(self.root, video=True)
        self.assertEqual(summary["eligible_frames"], 1)
        self.assertEqual(summary["complete_actions"], 0)
        self.assertEqual(summary["actions"][0]["state"], "partial")
        self.assertEqual(self.action_pngs(), ["02_TEST_002/KEYFRAMES/TEST_F0000.png"])
        self.assertEqual((self.package / self.action_pngs()[0]).read_bytes(), first.read_bytes())
        self.assertEqual(list(self.package.rglob("*.webm")), [])
        attempts = (self.package / "10_QA/attempts.jsonl").read_text().splitlines()
        self.assertEqual(len(attempts), 2)
        self.assertEqual(len(list(self.package.rglob("*.receipt.json"))), 2)

    def test_a_stale_digest_and_alpha_failure_are_both_excluded(self):
        self.approval(True)
        first = self.generate(0)
        first.write_bytes(b"unreviewed replacement")
        self.generate(1, alpha_verified=False)
        result = export_package(self.root)
        self.assertEqual(result["eligible_frames"], 0)
        warnings = json.loads((self.package / "10_QA/export_exclusions.json").read_text())["frames"]
        self.assertIn("digest", warnings[0]["reason"])
        self.assertIn("technical", warnings[1]["reason"])

    def test_latest_synced_veto_overrides_previous_pass(self):
        self.approval(True)
        self.generate(0)
        self.events.append(dict(self.events[0], id=3, decision="REJECT"))
        result = export_package(self.root)
        self.assertEqual(result["eligible_frames"], 0)

    def test_complete_sequence_preserves_frame_order_and_roles(self):
        self.approval(True)
        self.generate(0)
        self.generate(1)
        summary = export_package(self.root)
        self.assertEqual(summary["complete_actions"], 1)
        playback = json.loads((self.package / "13_RUNTIME_PREVIEW/PLAYBACK.json").read_text())["complete_sequences"]
        self.assertEqual(playback[0]["frames"], [
            "02_TEST_002/KEYFRAMES/TEST_F0000.png", "02_TEST_002/INBETWEENS/TEST_F0001.png",
        ])
        self.assertTrue((self.package / "09_CONTACT_SHEETS/TEST.png").is_file())

    def test_source_tampering_preserves_previous_delivery(self):
        first = export_package(self.root)
        self.write("00_IDENTITY/source/original.ora", b"modified")
        with self.assertRaisesRegex(ExportError, "digest"):
            export_package(self.root)
        actual = json.loads((self.package / "11_MANIFEST/SUMMARY.json").read_text())
        self.assertEqual(actual, first)

    @skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "video tools not installed")
    def test_verified_video_is_made_only_for_complete_sequence(self):
        self.approval(True)
        self.generate(0)
        self.generate(1)
        summary = export_package(self.root, video=True)
        self.assertEqual(summary["actions"][0]["video"], "13_RUNTIME_PREVIEW/TEST.webm")
        self.assertGreater((self.package / "13_RUNTIME_PREVIEW/TEST.webm").stat().st_size, 0)
