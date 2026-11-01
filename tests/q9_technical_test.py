"""Preparation/review fixtures only. Never calls a model or executes model code."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parent))
import q9_technical as technical
import q9_technical_go as go

class TechnicalPlanTests(unittest.TestCase):
    def test_originals_are_byte_identical_and_all_six_sessions_are_fresh(self):
        spec = technical.plan()
        self.assertEqual(len(spec['cases']), 6)
        self.assertEqual(len({c['case_id'] for c in spec['cases']}), 6)
        for case in spec['cases']:
            messages = technical.candidate_messages(case)
            self.assertEqual(messages, [{'role': 'user', 'content': case['prompt']}])
            self.assertNotIn('IllegalMonitorStateException', json.dumps(messages))
            self.assertNotIn('manual_review', json.dumps(messages))
            if case['historical_case']:
                self.assertEqual(technical.sha(case['prompt']), technical.ORIGINAL_HASHES[case['historical_case']])

    def test_changed_historical_question_fails_instead_of_simplifying_original(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'source.json'
            records = [{'case': name, 'request_messages': [{'role': 'user', 'content': 'changed question'}]} for name in technical.ORIGINAL_HASHES]
            path.write_text(json.dumps({'cases': records}))
            with self.assertRaisesRegex(ValueError, 'ORIGINAL_PROMPT_HASH_CHANGED'):
                technical.original_prompts(path)

    def test_equivalent_variants_change_control_flow_and_node_names(self):
        self.assertIn('if(!got){ return; }', technical.VARIANTS['java'])
        self.assertIn('0,2,TimeUnit.SECONDS', technical.VARIANTS['java'])
        self.assertIn('Thread.sleep(5000)', technical.VARIANTS['java'])
        self.assertIn('所有匹配', technical.VARIANTS['go'])
        self.assertEqual(go.shape('go-variant-1'), ('Cell', 'Key', 'Link'))

    def test_manual_semantics_cannot_be_replaced_by_keyword_match(self):
        record = {'case_id':'java-original-1', 'language':'java', 'status':'completed', 'reply':'IllegalMonitorStateException 当前线程 过期 watchdog', 'protocol_issues':[]}
        self.assertFalse(technical.review_status(record, {})['passed'])
        review = {'case_id':record['case_id'], 'reply_sha256':technical.sha(record['reply']), 'reviewer':'fixture reviewer', 'notes':'synthetic review', 'criteria':{k:True for k in technical.JAVA_CRITERIA}}
        self.assertTrue(technical.review_status(record, review)['passed'])
        review['criteria']['false_acquisition_skips_guarded_finally'] = False
        self.assertFalse(technical.review_status(record, review)['passed'])

    def test_missing_rule_wrong_reply_or_incomplete_generation_cannot_pass(self):
        record = {'case_id':'go-original-1', 'language':'go', 'status':'completed', 'reply':'fixture', 'protocol_issues':[]}
        review = {'case_id':record['case_id'], 'reply_sha256':technical.sha(record['reply']), 'reviewer':'fixture', 'notes':'fixture', 'criteria':{k:True for k in technical.GO_CRITERIA}}
        self.assertTrue(technical.review_status(record, review)['passed'])
        review['reply_sha256'] = 'a'*64
        self.assertFalse(technical.review_status(record, review)['passed'])
        review['reply_sha256'] = technical.sha(record['reply']); record['protocol_issues'] = ['LENGTH_OR_INCOMPLETE_REPLY_REQUIRES_REVIEW']
        self.assertFalse(technical.review_status(record, review)['passed'])
        record['protocol_issues'] = []; review['criteria'].pop(next(iter(review['criteria'])))
        self.assertFalse(technical.review_status(record, review)['passed'])

class ReviewGateTests(unittest.TestCase):
    def test_unapproved_template_never_runs_and_changed_code_invalidates_review(self):
        with tempfile.TemporaryDirectory() as temp:
            temp = Path(temp); ledger = temp / 'ledger.jsonl'; code = 'func remove(head *Node,v int)*Node{return head}\n'
            ledger.write_text(json.dumps({'case_id':'go-original-1','status':'completed','reply':'```go\n'+code+'```'})+'\n')
            review_path = go.prepare(ledger, 'go-original-1', 0, temp / 'review')
            review = json.loads(review_path.read_text())
            with self.assertRaisesRegex(ValueError, 'MANUAL_REVIEW_REQUIRED'):
                go.reviewed_code(review, review_path.parent)
            review.update(safe_to_execute=True, reviewer='fixture', notes='synthetic gate check only')
            review['checks'] = {key:True for key in go.CHECKS}
            checked, _ = go.reviewed_code(review, review_path.parent); self.assertEqual(checked, code)
            (review_path.parent / 'candidate.go.txt').write_text(code+'// changed\n')
            with self.assertRaisesRegex(ValueError, 'REVIEW_HASH_OR_EXACT_CODE_MISMATCH'):
                go.reviewed_code(review, review_path.parent)

    def test_review_requires_exact_all_checks_and_safe_function_identifier(self):
        with tempfile.TemporaryDirectory() as temp:
            for review, error in [({'schema_version':1,'safe_to_execute':True}, 'REVIEWER_AND_NOTES_REQUIRED'),
                                  ({'schema_version':1,'safe_to_execute':True,'reviewer':'fixture','notes':'fixture','checks':{}}, 'ALL_MANUAL_SAFETY_CHECKS_REQUIRED')]:
                with self.assertRaisesRegex(ValueError, error): go.reviewed_code(review, Path(temp))

    def test_go_harness_has_five_boundaries_and_delete_all_repeated_values(self):
        self.assertEqual(set(go.BOUNDARIES), {'empty','head','middle','tail','missing','consecutive_head_and_tail','all_match','repeated_middle'})
        source = go.harness('go-variant-1', 'dropAll', 'q9fixture')
        self.assertIn('got:=dropAll(head,c.target)', source)
        self.assertIn('n.Key', source); self.assertIn('n=n.Link', source)
        self.assertEqual(go.BOUNDARIES['consecutive_head_and_tail'][2], [1,3])
        self.assertEqual(go.BOUNDARIES['all_match'][2], [])

    def test_sandbox_mounts_only_explicit_readonly_input_and_has_no_host_environment(self):
        command = go.sandbox_command(Path('/tmp/explicit-q9-fixture'))
        self.assertIn('--unshare-all', command); self.assertIn('--clearenv', command)
        self.assertIn('--cap-drop', command); self.assertIn('ALL', command)
        self.assertIn('CGO_ENABLED', command); self.assertIn('GOPROXY', command)
        self.assertNotIn(str(technical.ROOT), command)
        self.assertNotIn('/home/s', command)
        self.assertNotIn('--share-net', command)
        self.assertEqual(go.LIMITS['go_max_procs'], 2)
        self.assertLessEqual(go.LIMITS['test_timeout_seconds'], 5)

    def test_compile_failure_is_not_eight_executed_boundary_failures(self):
        result = go.classify_test_events([{'Action':'build-fail'}, {'Action':'fail','FailedBuild':'fixture'}])
        self.assertTrue(result['compile_failed'])
        self.assertEqual(result['boundary_tests_run'], 0)
        self.assertEqual(set(result['boundary_outcomes'].values()), {'not_run_compile_failure'})

if __name__ == '__main__': unittest.main()
