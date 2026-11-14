#!/usr/bin/env python3
"""Record the installed, scoped R11 repair without promoting unfinished artwork."""
from pathlib import Path
import datetime
import hashlib
import json
import shutil
import subprocess

ROOT = Path('/home/s/Projects/astra-companion')
BASE = ROOT / 'output/astra-master-v2-20261114'
HERE = Path(__file__).resolve().parent
STAMP = datetime.datetime.now(datetime.timezone.utc).isoformat()

def read(p): return json.loads(p.read_text())
def write(p, value): p.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
def ref(p):
    return {'path': str(p), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest(), 'bytes': p.stat().st_size}
def append_evidence(row, paths):
    row['evidence'] = list(dict.fromkeys(row.get('evidence', []) + [str(p) for p in paths]))

assert not (HERE / 'review.json').exists(), 'Do not overwrite an existing release review'
installed = read(HERE / 'installed-build.json')
commit = 'cfc1ef3820858b57a7ad1ee22884811f3aa46659'
assert installed['source_commit'] == commit
assert subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT / 'apps/desktop', text=True).strip() == commit
for path, expected in installed['files'].items():
    assert ref(ROOT / 'apps/desktop/out' / path)['sha256'] == expected, path
qa = read(HERE / 'native-combined-v1/summary.json')
assert qa['ok'] and all(qa['checks'].values()) and not qa['runtime_errors']
assert qa['canvas_sizes'] == [[1318, 2036, 659, 1018]]
for label in ['after', 'entry-after']:
    assert all(read(HERE / f'{label}-preservation.json')['checks'].values())
tap = (HERE / 'regression.tap').read_text()
assert any(line in tap.splitlines() for line in ['# pass 168', 'ℹ pass 168'])
assert any(line in tap.splitlines() for line in ['# fail 0', 'ℹ fail 0'])

record = {
    'schema': 'astra.scoped-release-review.v1', 'at': STAMP,
    'commit': commit, 'production_installed': True,
    'scope': 'Local palm and heart hand-art repairs on the unchanged R10 four-face/playback baseline',
    'overall_plan_approved': False, 'all_body_art_approved': False,
    'all48_runtime_approved': False, 'all_motion_art_approved': False,
    'original_art_sha256': installed['original_sha256'],
    'pet_size': {'name': 'extra-large', 'css': [659, 1018], 'framebuffer': [1318, 2036]},
    'source_changed_files': subprocess.check_output([
        'git', 'diff', '--name-only', installed['previous_source_commit'], commit
    ], cwd=ROOT / 'apps/desktop', text=True).splitlines(),
    'art_review_before_install': ref(HERE / 'art-review.json'),
    'build': ref(HERE / 'installed-build.json'),
    'independent_integrity': ref(HERE / 'integrity-review.json'),
    'release_manifest': ref(BASE / 'release-candidate-r11.json'),
    'regression': {'passed': 168, 'failed': 0, 'evidence': ref(HERE / 'regression.tap')},
    'complete_isolated_app': ref(HERE / 'native-combined-v1/summary.json'),
    'production_palm': [ref(BASE / 'evidence/production-r11-palm' / p)
                        for p in ['receipt.json', 'owned-window.webm', 'after.png']],
    'production_heart_warm': [ref(BASE / 'evidence/production-r11-heart-warm' / p)
                              for p in ['receipt.json', 'owned-window.webm', 'at-1.85.png', 'after.png']],
    'observed_actual_window': 'Root viewed actual native extra-large palm, heart peak and returned canonical pose. Warm heart six-second capture contains both peak and rest. Alpha is transparent; black in image viewer is not a new background.',
    'cold_capture_limit': 'The earlier production-r11-heart 4.5s cold capture includes asset loading and does not reach rest; retained, not counted as full cold-cycle proof.',
    'timing_limit': 'Recording encoder fps is not renderer/display cadence. No new overall performance claim from these recordings.',
    'preservation': [ref(HERE / p) for p in ['before-preservation.json', 'after-preservation.json', 'entry-after-preservation.json']],
    'desktop_entry': {
        'fresh_r11_original_exec_restart_tested': False,
        'previous_real_entry_test': ref(BASE / 'release-r10/entry-restart.json'),
        'reason': 'R11 restarted only the desktop through the reviewed deployment helper. The unchanged original Exec path was tested in R10. R11 entry-after-preservation is a post-action snapshot, not a new entry restart.'
    },
    'audio_limit': 'Complete isolated Electron App used real local Piper PCM with muted output and fixture events. No new live-model response, physical speaker or microphone acceptance.',
    'source_export': ref(HERE / 'desktop-source-export.json'),
    'rollback': {'script': str(HERE / 'rollback-desktop.py'), 'mode_checked': 'dry-run',
                 'retained_build': installed['previous_build'],
                 'scope': 'Desktop build only; no chat, memory, model, settings or source Git rollback'},
    'remaining': [
        'Palm return cell48→47→46 and31→30→29 still concentrate finger orientation changes; new drawings in progress.',
        'Early-entry palm Stop decreases roll on entry art; independent release is not approved.',
        'Heart knuckle shading/style still varies around entry1.12–1.20s and release2.455–2.525s.',
        'Upper-body hidden surfaces, clothing states, unified body and advanced performances remain incomplete.',
        '44 further runtime faces, calibrated head views and actual Astra 3D model remain incomplete.'
    ]
}

backup = BASE / 'checkpoint/state-before-r11-record'
backup.mkdir(exist_ok=False)
for name in ['phase0/task_tracker.json', 'remaining-work.json', 'execution_checkpoint.json']:
    shutil.copyfile(BASE / name, backup / Path(name).name)
write(HERE / 'review.json', record)

tracker = read(BASE / 'phase0/task_tracker.json')
tracker.update(updated_at=STAMP, revision='r11-local-hand-art',
               production_deployment_state='r11_installed_actual_native_actions_observed', overall_plan_approved=False)
tasks = {row['id']: row for row in tracker['tasks']}
for key, gap, evidence in [
    ('5.body.heart', 'Local wrist/duplicate contours improved; neighboring knuckle shading and some sleeve transitions remain unapproved.', [HERE / 'review.json']),
    ('5.conversation.explain', 'Local finger drawing repaired; two concentrated return intervals and early-entry independent release remain.', [HERE / 'review.json']),
    ('6.electron', 'Installed subset verified; full V2 native art/physical voice acceptance still open.', [HERE / 'review.json'])
]:
    row = tasks[key]
    row.update(production_deployment_state='installed_r11', native_runtime_state='actual_native_subset_verified',
               targeted_test_state='168_related_tests_and_complete_isolated_app_checks_pass', remaining=gap, approved=False)
    append_evidence(row, evidence)

derivative = BASE / 'b18-b19-study/B18_B19_independent_structure_derived_registration_v1.json'
for pose in ['B18', 'B19']:
    row = tasks['1.' + pose]
    row.update(asset_state='original_final_gown_retained_plus_independent_opaque_structure_candidate',
               implementation_state='editable_candidate_not_registered_anatomy_or_runtime', approved=False,
               targeted_test_state='PSD_ORA_roundtrip_and_visible_wrist_checks_pass_only',
               remaining='Provisional mattes, waist residual, hidden anatomy and continuous registration remain; internal gray study never replaces the production gown.')
    append_evidence(row, [derivative, HERE / 'derived-art-root-review.json'])
append_evidence(tasks['1.B23'], [BASE / 'q3-b23-identity-review-v1/visual-review.json'])
tasks['1.B23']['remaining'] = 'Recognisable design retained; continuous face/body proportions, motifs, shoes and entry/release not registered.'
tasks['1.B28'].update(asset_state='original_retained_with_local_hand_sleeve_interface_v2_candidate',
                      targeted_test_state='local_default_RGBA_exact_ownership_samples_and_small_lift_diagnostic_only',
                      remaining='Moving hand outline loses darkness when contact-restoration layer is removed. Need separate source ink/AA and real pressure shadow; full release, axilla/back and anatomy still open.',
                      approved=False)
append_evidence(tasks['1.B28'], [BASE / 'q3-contact-repairs-v2/ownership-check.json', HERE / 'derived-art-root-review.json'])
tasks['2.face.original_view_four']['production_deployment_state'] = 'retained_unchanged_in_r11'
append_evidence(tasks['2.face.original_view_four'], [HERE / 'review.json'])
tracker['task_count'] = len(tracker['tasks'])
tracker['approved_count'] = sum(row.get('approved') is True for row in tracker['tasks'])
write(BASE / 'phase0/task_tracker.json', tracker)

remaining = read(BASE / 'remaining-work.json')
remaining.update(updated_at=STAMP, latest_scoped_release=str(HERE / 'review.json'))
updates = {
    'heart-final-art': record['remaining'][2],
    'palm-finger-drawing-transitions': 'R11 v6 finger art installed; return intervals and early-entry independent release remain. New fine return drawings in progress.',
    'production-release': 'R11 scoped art installed and native actions observed. Whole V2 and physical voice not accepted; no fresh R11 original Exec test.',
    'q2-independent-structures': 'Two actual B18/B19 editable structure candidates retained; provisional waist/hand interfaces, B10–B17, full hidden anatomy and registration still open.',
    'q3-identity-and-contact': 'Latest B23 design visually reviewed but not runtime-approved. B28 source-matched A08 hand ownership repaired locally; contact shadow/edge release and other poses remain.'
}
for row in remaining['items']:
    if row['id'] in updates:
        row['gap'] = updates[row['id']]
        row['status'] = 'partially_implemented_remaining'
        row['approved'] = False
        row['latest_evidence'] = [ref(HERE / 'review.json')]
remaining['per_task_details'] = ref(BASE / 'phase0/task_tracker.json')
write(BASE / 'remaining-work.json', remaining)
write(BASE / 'execution_checkpoint.json', {
    'at': STAMP, 'source_commit': commit, 'production_installed': True, 'overall_plan_approved': False,
    'release_review': str(HERE / 'review.json'), 'regression': {'passed': 168, 'failed': 0},
    'desktop_entry_verified_on_r11': False, 'unchanged_entry_previous_r10_test': str(BASE / 'release-r10/entry-restart.json'),
    'non_desktop_processes_unchanged': True, 'chat_memory_hashes_unchanged': True,
    'rollback': str(HERE / 'rollback-desktop.py'), 'task_tracker': str(BASE / 'phase0/task_tracker.json'),
    'remaining_work': str(BASE / 'remaining-work.json'),
    'active_independent_work': ['Palm return drawings', 'Q2 same-pose opaque structure references', 'B28 contact-edge separation']
})
print(json.dumps({'installed': commit, 'incremental_only': True, 'overall_approved': False}))
