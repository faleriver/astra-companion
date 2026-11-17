import base64
from datetime import datetime, timezone
from email.message import Message
import hashlib
import io
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread
from unittest import TestCase, mock
from urllib.error import HTTPError

from PIL import Image

from factory.provider import ImageRequest, ImageResult, OpenAIImageProvider, ProviderFailure, Reference
from factory.queue import Queue, QueueError


def picture(color=(128, 5, 18, 255), *, size=(1024, 1024), transparent=True):
    image = Image.new("RGBA", size, (0, 0, 0, 0) if transparent else color)
    image.paste(color, (20, 20, 200, 200))
    output = io.BytesIO()
    image.save(output, "PNG")
    return output.getvalue()


USAGE = {
    "input_tokens": 50,
    "input_tokens_details": {"text_tokens": 10, "image_tokens": 40},
    "output_tokens": 500,
}
CHARGE = 15_370_000
BEFORE_BEIJING_MIDNIGHT = datetime(2026, 11, 17, 15, 59, 59, tzinfo=timezone.utc).timestamp()


def response(content=None, usage=USAGE):
    return ImageResult(picture() if content is None else content, usage, "server-id")


class Provider:
    def __init__(self, *outcomes):
        self.calls = []
        self.outcomes = iter(outcomes)

    def generate(self, request):
        self.calls.append(request)
        outcome = next(self.outcomes)
        if isinstance(outcome, BaseException):
            raise outcome
        return outcome


class QueueTest(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.config_path = self.root / "config/generation.json"
        self.config_path.parent.mkdir()
        self.config = json.loads((Path(__file__).resolve().parents[1] / "config/generation.json").read_text())
        self.config.update(size="1024x1024", budget_usd="20", daily_budget_usd="5")
        self.save_config()
        self.identity = self.root / "00_IDENTITY"
        self.identity.mkdir()
        self.canonical = self.reference("source.png", (255, 4, 4, 255))
        self.masters = [
            {"role": "MASTER_00", **self.reference("master00.png", (2, 255, 4, 255))},
            {"role": "MASTER_01", **self.reference("master01.png", (255, 4, 200, 255))},
        ]
        (self.identity / "IDENTITY_LOCK.json").write_text(json.dumps({"canonical_source": self.canonical}))
        self.approve_identity()
        self.job_path = self.root / "generation/jobs/batch01.jsonl"
        self.job_path.parent.mkdir(parents=True)
        self.save_plan()
        self.now = 100
        self.queue = Queue(self.root, clock=lambda: self.now)
        self.assertEqual(self.queue.initialize(), 3)

    def save_config(self):
        self.config_path.write_text(json.dumps(self.config))

    def approve_identity(self, approved=True):
        (self.identity / "APPROVAL.json").write_text(json.dumps({"approved": approved, "masters": self.masters}))

    def reference(self, name, color):
        path = self.identity / name
        content = picture(color, size=(256, 256))
        path.write_bytes(content)
        return {"path": str(path.relative_to(self.root)), "sha256": hashlib.sha256(content).hexdigest()}

    def save_plan(self, prompt="pose"):
        jobs = []
        for index, frame in enumerate(("A1", "B1", "C1"), 1):
            role, deps = {
                "A1": ("key", []), "B1": ("breakdown", ["A1"]), "C1": ("inbetween", ["A1", "B1"]),
            }[frame]
            jobs.append({"frame_id": frame, "action_id": "wave", "frame_index": index, "fps": 24,
                         "pose_phase": "raise", "prompt": prompt, "role": role,
                         "references": ["SOURCE", "MASTER_00", "MASTER_01", *deps], "depends_on": deps})
        self.job_path.write_text("".join(json.dumps(job) + "\n" for job in jobs))

    def job(self, frame):
        return next(job for job in self.queue.snapshot()["jobs"] if job["frame_id"] == frame)

    def check(self, frame, decision="approve"):
        self.queue.review(frame, decision, "visual review", expected_output_sha256=self.job(frame)["output_hash"])

    def test_gate_and_plan_are_idempotent(self):
        self.assertEqual(self.queue.initialize(), 3)
        self.assertEqual(self.queue.snapshot()["counts"], {"held": 3})
        provider = Provider(response())
        self.approve_identity(False)
        with self.assertRaisesRegex(QueueError, "held"):
            self.queue.process_one(provider)
        self.approve_identity()
        (self.root / self.masters[0]["path"]).write_bytes(picture())
        with self.assertRaisesRegex(QueueError, "hash"):
            self.queue.process_one(provider)
        self.assertEqual(provider.calls, [])
        self.save_plan("changed")
        with self.assertRaisesRegex(QueueError, "different frame plan"):
            self.queue.initialize()

    def test_dependencies_and_rework_respect_hash(self):
        provider = Provider(response(), response(), response(picture((21, 21, 200, 255))), response())
        self.assertEqual(self.queue.process_one(provider), "A1")
        self.assertIsNone(self.queue.process_one(provider))
        original = self.job("A1")
        self.check("A1")
        self.check("A1")
        self.assertEqual(self.queue.process_one(provider), "B1")
        self.check("B1")
        self.check("A1", "rework")
        self.assertEqual(self.job("B1")["state"], "generated")
        self.assertIsNone(self.queue.process_one(provider, frame_id="A1"))
        self.queue.rework("A1", "Adjust the fingers", expected_output_sha256=original["output_hash"])
        self.assertEqual(self.queue.process_one(provider), "A1")
        self.assertIn("Adjust the fingers", provider.calls[2].prompt)
        with self.assertRaisesRegex(QueueError, "changed"):
            self.queue.review("A1", "approve", "stale", expected_output_sha256=original["output_hash"])
        self.check("A1")
        with self.assertRaisesRegex(QueueError, "outdated"):
            self.check("B1")
        self.assertTrue((self.root / original["output_path"]).is_file())
        self.assertEqual(self.queue.snapshot()["billing"]["reported_cost_nano_usd"], 3 * CHARGE)
        records = [json.loads(line) for line in self.queue.export().read_text().splitlines()]
        self.assertEqual(records[0]["billing"]["api_submissions"], 3)

    def test_no_automatic_replay_on_transport_timeout(self):
        provider = Provider(ProviderFailure("timeout", uncertain=True), response())
        self.assertEqual(self.queue.process_one(provider), "A1")
        self.assertEqual(self.job("A1")["state"], "uncertain")
        self.assertEqual(self.queue.snapshot()["billing"]["budget_committed_nano_usd"], 500_000_000)
        self.assertIsNone(self.queue.process_one(provider, frame_id="A1"))
        self.assertEqual(len(provider.calls), 1)
        self.queue.resolve("A1", "0.08", "confirmed usage export", retry=True)
        self.assertEqual(self.queue.process_one(provider, frame_id="A1"), "A1")
        self.assertNotEqual(provider.calls[0].request_id, provider.calls[1].request_id)
        self.assertEqual(self.queue.snapshot()["billing"]["reported_cost_nano_usd"], 80_000_000 + CHARGE)

    def test_known_rate_limit_resumes_after_server_window(self):
        provider = Provider(ProviderFailure("429", retry_after=30), response())
        self.assertEqual(self.queue.process_one(provider), "A1")
        self.assertEqual(self.job("A1")["state"], "queued")
        self.now += 29
        self.assertIsNone(self.queue.process_one(provider))
        self.now += 1
        self.assertEqual(self.queue.process_one(provider), "A1")
        self.assertEqual(len(provider.calls), 2)
        self.assertEqual(self.job("A1")["output_attempt"], 2)

    def test_budget_caps_concurrent_workers_and_unknown_charges(self):
        self.config["budget_usd"] = "0.50"
        self.config["max_concurrency"] = 2
        self.save_config()
        provider = Provider(response(usage=None))
        self.assertEqual(self.queue.process_one(provider), "A1")
        self.assertEqual(self.job("A1")["state"], "generated")
        self.check("A1")
        with self.assertRaisesRegex(QueueError, "budget"):
            self.queue.process_one(provider, frame_id="B1")
        self.queue.resolve("A1", "0.001", "invoice matched")
        self.assertEqual(self.queue.snapshot()["billing"]["budget_committed_nano_usd"], 1_000_000)

    def test_live_dispatch_requires_daily_budget(self):
        self.config["daily_budget_usd"] = None
        self.save_config()
        provider = Provider(response())
        with self.assertRaisesRegex(QueueError, "total and daily live budgets"):
            self.queue.process_one(provider)
        self.assertEqual(provider.calls, [])
        self.assertEqual(self.queue.snapshot()["attempts"], [])

    def test_beijing_day_rollover_preserves_old_reservations_in_total(self):
        self.config["daily_budget_usd"] = "0.50"
        self.save_config()
        self.now = BEFORE_BEIJING_MIDNIGHT
        provider = Provider(response(usage=None), response())
        self.assertEqual(self.queue.process_one(provider), "A1")
        self.check("A1")
        billing = self.queue.snapshot()["billing"]
        self.assertEqual(billing["daily_budget_day"], "2026-11-17")
        self.assertEqual(billing["daily_budget_committed_nano_usd"], 500_000_000)
        with self.assertRaisesRegex(QueueError, "daily budget for 2026-11-17"):
            self.queue.process_one(provider)
        self.assertEqual(len(provider.calls), 1)

        self.now += 1
        billing = self.queue.snapshot()["billing"]
        self.assertEqual(billing["daily_budget_day"], "2026-11-18")
        self.assertEqual(billing["daily_budget_committed_nano_usd"], 0)
        self.assertEqual(billing["budget_committed_nano_usd"], 500_000_000)
        self.assertEqual(self.queue.process_one(provider), "B1")
        self.queue.resolve("A1", "0.08", "invoice received just after midnight")
        state = self.queue.snapshot()
        self.assertEqual([attempt["billing_day"] for attempt in state["attempts"]], ["2026-11-17", "2026-11-18"])
        self.assertEqual(state["billing"]["daily_budget_committed_nano_usd"], CHARGE)
        self.assertEqual(state["billing"]["budget_committed_nano_usd"], 80_000_000 + CHARGE)

    def test_claim_rechecks_day_bucket_before_submission(self):
        self.config.update(daily_budget_usd="0.50", max_concurrency=2)
        self.save_config()
        with self.job_path.open("a") as file:
            file.write(json.dumps({"frame_id": "D1", "action_id": "wave2", "frame_index": 0,
                                   "fps": 24, "pose_phase": "pose", "prompt": "Independent pose", "role": "key",
                                   "references": ["SOURCE", "MASTER_00", "MASTER_01"], "depends_on": []}) + "\n")
        self.queue.db.unlink()
        self.queue.initialize()
        self.now = BEFORE_BEIJING_MIDNIGHT
        settings = self.queue._settings()
        expired_claim = self.queue._claim(settings, "A1", None)
        self.assertIsNotNone(expired_claim)
        try:
            self.now += 1
            provider = Provider(response(usage=None))
            self.assertEqual(self.queue.process_one(provider, frame_id="D1"), "D1")
            self.assertIsNone(self.queue._submit(expired_claim, self.queue._base_references(), settings))
        finally:
            os.close(expired_claim.lock)
        state = self.queue.snapshot()
        first = state["attempts"][0]
        self.assertEqual(first["state"], "unsubmitted")
        self.assertIsNone(first["submitted_at"])
        self.assertIn("daily budget for 2026-11-18", first["error"])
        self.assertEqual(state["billing"]["api_submissions"], 1)
        self.assertEqual(len(provider.calls), 1)

    def test_daily_budget_keeps_reported_charge_above_reservation(self):
        self.config["daily_budget_usd"] = "0.55"
        self.save_config()
        provider = Provider(response(usage=USAGE | {"output_tokens": 30000}))
        self.assertEqual(self.queue.process_one(provider), "A1")
        self.check("A1")
        state = self.queue.snapshot()
        self.assertEqual(state["attempts"][0]["reserve_nano_usd"], 500_000_000)
        self.assertEqual(state["attempts"][0]["charge_nano_usd"], 900_370_000)
        self.assertEqual(state["billing"]["daily_budget_committed_nano_usd"], 900_370_000)
        with self.assertRaisesRegex(QueueError, "daily budget"):
            self.queue.process_one(provider)
        self.assertEqual(len(provider.calls), 1)

    def test_known_invalid_png_is_charged_and_kept_out_of_qa(self):
        provider = Provider(response(picture(transparent=False)))
        self.assertEqual(self.queue.process_one(provider), "A1")
        state = self.queue.snapshot()
        self.assertEqual(self.job("A1")["state"], "failed")
        self.assertIsNone(self.job("A1")["output_path"])
        attempt = state["attempts"][0]
        self.assertEqual(attempt["error"], "response_missing_transparent_background")
        self.assertTrue((self.root / attempt["output_path"]).is_file())
        self.assertEqual(state["billing"]["reported_cost_nano_usd"], CHARGE)

    def test_failed_frame_requires_explicit_retry(self):
        provider = Provider(ProviderFailure("http_400"), response())
        self.assertEqual(self.queue.process_one(provider), "A1")
        self.assertEqual(self.job("A1")["state"], "failed")
        self.assertIsNone(self.queue.process_one(provider, frame_id="A1"))
        self.queue.retry("A1", "request settings corrected")
        self.assertEqual(self.queue.process_one(provider, frame_id="A1"), "A1")
        self.assertEqual(self.job("A1")["output_attempt"], 2)

    def test_live_size_cannot_diverge_from_production_canvas(self):
        (self.root / "config/production.json").write_text(json.dumps({"canvas": {"width": 2048, "height": 3072}}))
        provider = Provider(response())
        with self.assertRaisesRegex(QueueError, "production canvas"):
            self.queue.process_one(provider)
        self.assertEqual(provider.calls, [])

    def test_cancel_in_flight_preserves_received_art_without_qa_entry(self):
        entered, release = Event(), Event()
        errors = []

        class BlockedProvider:
            def generate(self, request):
                entered.set()
                if not release.wait(5):
                    raise AssertionError("test worker did not release")
                return response()

        def run():
            try:
                self.queue.process_one(BlockedProvider())
            except BaseException as error:
                errors.append(error)

        worker = Thread(target=run)
        worker.start()
        try:
            self.assertTrue(entered.wait(5))
            self.assertEqual(self.queue.recover(), 0)
            self.assertEqual(self.queue.cancel("A1"), 1)
            self.assertIsNone(self.queue.process_one(Provider(response()), frame_id="A1"))
        finally:
            release.set()
            worker.join(5)
        self.assertFalse(worker.is_alive())
        self.assertEqual(errors, [])
        self.assertEqual(self.job("A1")["state"], "cancelled")
        attempt = self.queue.snapshot()["attempts"][0]
        self.assertTrue((self.root / attempt["output_path"]).is_file())

    def test_recover_a_finished_receipt_after_queue_crash(self):
        provider = Provider(response())
        with mock.patch.object(self.queue, "_complete", side_effect=RuntimeError("simulated crash")):
            with self.assertRaisesRegex(RuntimeError, "simulated"):
                self.queue.process_one(provider)
        self.assertEqual(self.queue.recover(), 1)
        self.assertEqual(self.job("A1")["state"], "generated")
        self.assertIsNone(self.queue.process_one(provider, frame_id="A1"))
        self.assertEqual(len(provider.calls), 1)

    def test_recover_a_disconnected_worker_as_uncertain(self):
        with self.assertRaisesRegex(RuntimeError, "terminated"):
            self.queue.process_one(Provider(RuntimeError("terminated")))
        self.assertEqual(self.queue.recover(), 1)
        self.assertEqual(self.job("A1")["state"], "uncertain")
        self.assertEqual(self.queue.snapshot()["billing"]["api_submissions"], 1)


class ImageTransportTest(TestCase):
    def request(self):
        ref = Reference("SOURCE", "private-source.png", "unused", "image/png", b"test")
        return ImageRequest("trace-id", "one image", (ref,), "gpt-image-2.6-sunburst",
                            "2048x3072", "high", "high", 30)

    def test_exact_transport_request_and_response(self):
        def open_request(request, timeout):
            self.assertEqual(request.full_url, "https://api.openai.com/v1/images/edits")
            self.assertEqual(request.get_method(), "POST")
            self.assertEqual(request.get_header("X-client-request-id"), "trace-id")
            self.assertEqual(timeout, 30)
            payload = json.loads(request.data)
            self.assertEqual(payload["size"], "2048x3072")
            self.assertEqual(payload["background"], "transparent")
            self.assertEqual(payload["output_format"], "png")
            self.assertEqual(payload["n"], 1)
            self.assertFalse(payload["stream"])
            self.assertEqual(payload["images"][0]["image_url"], "data:image/png;base64,dGVzdA==")
            body = io.BytesIO(json.dumps({
                "data": [{"b64_json": base64.b64encode(b"mock").decode()}], "usage": USAGE,
            }).encode())
            body.headers = {"x-request-id": "header-request-id"}
            return body

        result = OpenAIImageProvider(api_key="test-key", opener=open_request).generate(self.request())
        self.assertEqual(result.content, b"mock")
        self.assertEqual(result.usage, USAGE)
        self.assertEqual(result.request_id, "header-request-id")

    def test_network_timeout_is_one_uncertain_request(self):
        opener = mock.Mock(side_effect=TimeoutError)
        with self.assertRaises(ProviderFailure) as result:
            OpenAIImageProvider(api_key="test-key", opener=opener).generate(self.request())
        self.assertTrue(result.exception.uncertain)
        opener.assert_called_once()

    def test_retry_after_and_billing_quota_are_distinguished(self):
        headers = Message()
        headers["x-request-id"] = "seen"
        headers["Retry-After"] = "25"
        for code, retry_after in (("rate_limit_exceeded", 25), ("insufficient_quota", None)):
            payload = io.BytesIO(json.dumps({"error": {"code": code}}).encode())
            error = HTTPError("https://api.openai.com/v1/images/edits", 429, "rate limit", headers, payload)
            opener = mock.Mock(side_effect=error)
            with self.assertRaises(ProviderFailure) as result:
                OpenAIImageProvider(api_key="test-key", opener=opener).generate(self.request())
            self.assertFalse(result.exception.uncertain)
            self.assertEqual(result.exception.retry_after, retry_after)
            self.assertEqual(result.exception.request_id, "seen")
            opener.assert_called_once()
