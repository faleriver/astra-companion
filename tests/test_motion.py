import hashlib
import json
from collections import Counter
import unittest

from factory.motion import ROOT, SUPPORT_MODES, compile_jobs, read_json


CONFIG = ROOT / "config/production.json"


class MotionPlanTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.jobs = compile_jobs(ROOT, CONFIG)
        cls.by_id = {job["frame_id"]: job for job in cls.jobs}

    def action(self, action_id):
        return [job for job in self.jobs if job["action_id"] == action_id]

    def test_independent_batch_jobs_match_saved_plan(self):
        expected = {
            "HEART_001": 96,
            "ARMS_CROSSED_001": 96,
            "WALK_001": 120,
            "JUMP_LAND_001": 120,
            "DANCE_001": 96,
            "WINGS_001": 72,
        }
        self.assertEqual(Counter(j["action_id"] for j in self.jobs), expected)
        self.assertEqual(len(self.by_id), 600)
        self.assertEqual(len({j["prompt_hash"] for j in self.jobs}), 600)
        self.assertTrue(all(j["fps"] == 24 and j["planned_state"] == "held" for j in self.jobs))
        for action_id, count in expected.items():
            with self.subTest(action_id=action_id):
                rows = self.action(action_id)
                self.assertEqual([row["frame_index"] for row in rows], list(range(count)))
                self.assertEqual(len({json.dumps(row["design_pose"], sort_keys=True) for row in rows}), count)
        path = ROOT / "generation/jobs/batch01.jsonl"
        self.assertEqual(self.jobs, [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()])

    def test_dependencies_rank_and_graph_integrity(self):
        order = {"key": 0, "breakdown": 1, "inbetween": 2}
        for job in self.jobs:
            refs = job["references"]
            self.assertEqual(refs[:3], ["SOURCE", "MASTER_00", "MASTER_01"])
            self.assertEqual(refs[3:], job["depends_on"])
            self.assertEqual(job["prompt_hash"], hashlib.sha256(job["prompt"].encode()).hexdigest())
            if job["role"] == "key":
                self.assertEqual(job["depends_on"], [])
                continue
            before, after = [self.by_id[dep] for dep in job["depends_on"]]
            self.assertLess(before["frame_index"], job["frame_index"])
            self.assertGreater(after["frame_index"], job["frame_index"])
            for reference in (before, after):
                self.assertLess(order[reference["role"]], order[job["role"]])
                self.assertEqual(reference["action_id"], job["action_id"])

    def test_walk_two_cycles_and_walking_world_contacts(self):
        walk = self.action("WALK_001")
        for tick in (12, 52):
            self.assertEqual(walk[tick]["foot_contacts"]["sl"]["mode"], "heel")
        for tick in (32, 72):
            self.assertEqual(walk[tick]["foot_contacts"]["sr"]["mode"], "heel")
        self.assertEqual(walk[92]["pose_phase"], "BRAKE_SL_CONTACT")
        self.assertLess(walk[34]["foot_contacts"]["sl"]["canvas_xy"][0],
                        walk[14]["foot_contacts"]["sl"]["canvas_xy"][0])
        self.assertEqual(walk[34]["foot_contacts"]["sl"]["world_xy"],
                         walk[14]["foot_contacts"]["sl"]["world_xy"])
        self.assertGreater(walk[-1]["design_pose"]["camera_x"], 800)
        for a, b in zip(walk, walk[1:]):
            for side in ("sl", "sr"):
                before = a["foot_contacts"][side]
                after = b["foot_contacts"][side]
                if before["mode"] in SUPPORT_MODES and after["mode"] in SUPPORT_MODES:
                    self.assertEqual(before["world_xy"], after["world_xy"])

    def test_jump_staggered_contact_and_body_motion(self):
        jump = self.action("JUMP_LAND_001")
        self.assertEqual(jump[42]["foot_contacts"]["sr"]["mode"], "toe")
        self.assertEqual(jump[43]["foot_contacts"]["sr"]["mode"], "air")
        self.assertEqual(jump[47]["foot_contacts"]["sl"]["mode"], "toe")
        self.assertEqual(jump[48]["foot_contacts"]["sl"]["mode"], "air")
        self.assertEqual(jump[96]["foot_contacts"]["sl"]["mode"], "heel")
        self.assertEqual(jump[96]["foot_contacts"]["sr"]["mode"], "air")
        self.assertEqual(jump[100]["foot_contacts"]["sr"]["mode"], "heel")
        self.assertGreater(jump[35]["design_pose"]["sl_knee_flex_deg"],
                           jump[74]["design_pose"]["sl_knee_flex_deg"])
        self.assertLess(jump[74]["design_pose"]["pelvis_xy"][1], jump[74]["design_pose"]["sl_shoe_xy"][1])

    def test_sequences_return_to_original_local_stance(self):
        rest = read_json(CONFIG)["rest_pose"]
        for action_id in {j["action_id"] for j in self.jobs}:
            with self.subTest(action_id=action_id):
                final = self.action(action_id)[-1]
                self.assertEqual(rest, {k: final["design_pose"][k] for k in rest})


if __name__ == "__main__":
    unittest.main()
