#!/usr/bin/env python3
"""Record the actual four-face release; retain all broader production gaps."""
from pathlib import Path
import datetime, hashlib, json, shutil

ROOT = Path('/home/s/Projects/astra-companion')
BASE = ROOT / 'output/astra-master-v2-20261114'
HERE = Path(__file__).resolve().parent
STAMP = datetime.datetime.now(datetime.timezone.utc).isoformat()
def read(path): return json.loads(path.read_text())
def write(path, value): path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
def ref(path):
    return {'path': str(path), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'bytes': path.stat().st_size}

assert not (HERE / 'review.json').exists(), 'Retain previous release record'
installed = read(HERE / 'installed-build.json')
entry = read(HERE / 'entry-restart.json')
qa = read(BASE / 'face-product-qa/receipt.json')
assert installed['source_commit'] == qa['productCommit'] == '22c13164d67e43292713a19a2fcbbdcde693beeb'
assert entry['ok'] and entry['non_desktop_processes_unchanged'] and qa['passed']
for phase in ['after', 'entry-after']:
    assert all(read(HERE / (phase + '-preservation.json'))['checks'].values())
release = read(BASE / 'release-candidate-r10.json')
for item in release['build_files']:
    p = ROOT / 'apps/desktop/out' / item['path']
    assert p.stat().st_size == item['bytes'] and ref(p)['sha256'] == item['sha256']
for item in read(BASE / 'checkpoint/production-source-before-r8/receipt.json')['saved_files']:
    if item.get('stage_exists') is False:
        assert ref(ROOT / 'apps/desktop' / item['path'])['sha256'] == item['production_sha256']

record = {
    'at': STAMP, 'commit': installed['source_commit'], 'production_installed': True,
    'scope': 'Four original-view dialogue expressions with drawn blink/mouth and immediate natural/basic preference',
    'overall_plan_approved': False, 'all48_runtime_approved': False, 'all_body_art_approved': False,
    'states': ['neutral', 'soft_smile', 'listening', 'shy'],
    'settings_path': '设置与活动 → 角色与语音 → 聊天表情',
    'default_mode': 'natural', 'fallback_mode': 'basic',
    'preference_key': 'astra.character-face.v1', 'toggle_requires_restart': False,
    'original_art_sha256': release['original_sha256'],
    'pet_size': {'name': 'extra-large', 'css': [659, 1018], 'framebuffer': [1318, 2036]},
    'body_assets_unchanged_from_r9': True,
    'regression': {'passed': 523, 'failed': 0, 'evidence': ref(BASE / 'face-product-regression.tap')},
    'native_app_qa': ref(BASE / 'face-product-qa/receipt.json'),
    'native_app_review': ref(BASE / 'face-product-qa/REVIEW.txt'),
    'native_qa_recording': ref(BASE / 'face-product-qa/native-v1/react-switch-audio-actions.webm'),
    'production_build': ref(HERE / 'installed-build.json'),
    'desktop_entry': ref(HERE / 'entry-restart.json'),
    'preservation': ref(HERE / 'entry-after-preservation.json'),
    'production_capture': ref(BASE / 'evidence/production-r10-rest/receipt.json'),
    'production_capture_png': ref(BASE / 'evidence/production-r10-rest/after.png'),
    'production_capture_recording': ref(BASE / 'evidence/production-r10-rest/owned-window.webm'),
    'production_input_limit': 'Feather menu was seen. Settings key sequence opened chat and the collapsed-only capture guard stopped; not counted as a production settings visual test. Actual settings buttons were separately tested in the complete isolated native App.',
    'production_input_attempt': ref(BASE / 'evidence/production-r10-settings/receipt.json'),
    'audio_limit': 'Actual CPU Piper PCM and unchanged playback controller validated with muted output in isolated complete App. No new physical speaker/microphone or live model acceptance.',
    'source_export': ref(HERE / 'desktop-source-export.json'),
    'retained_build': installed['previous_build'],
    'rollback': {'script': str(HERE / 'rollback-desktop.py'), 'checked': 'dry-run',
                 'scope': 'desktop build only; leaves chat, memory, settings, model and source Git untouched'},
    'pictures_coverage': ref(BASE / 'phase0/pictures-coverage-validation.json'),
    'new_source_addendum': ref(BASE / 'phase0/twopass-addendum/receipt.json'),
    'b18_material_psd': ref(BASE / 'b18-b19-study/b18-shoulder-interface-psd-v1/export-validation.json'),
    'b18_derived_static_view': ref(BASE / 'phase1/B18-derived-material-view-v1.json'),
    'remaining': ['Palm entry/release finger drawings still in independent review',
                  'Heart distal-hand/sleeve transition repairs still in independent review',
                  'Q2/Q3 full structures, garment states, full-body motion and final acceptance incomplete',
                  '48-state runtime face library, calibrated nine-view hidden anatomy and actual Astra3D/VRM model incomplete'],
}
backup = BASE / 'checkpoint/state-before-r10-record'
backup.mkdir(exist_ok=False)
for relative in ['phase0/task_tracker.json', 'remaining-work.json', 'execution_checkpoint.json']:
    shutil.copyfile(BASE / relative, backup / Path(relative).name)
write(HERE / 'review.json', record)

tracker = read(BASE / 'phase0/task_tracker.json')
tracker.update(updated_at=STAMP, revision='r10-four-original-view-faces',
               production_deployment_state='r10_installed_and_original_entry_verified', overall_plan_approved=False)
tasks = {x['id']: x for x in tracker['tasks']}
new = {'id': '2.face.original_view_four', 'title': 'Four original-view dialogue faces with real playback ownership',
       'scope': 'Only neutral/soft_smile/listening/shy with authored blink and RMS mouth. Does not approve48 states, nine-direction head or physical voice.',
       'approved': True, 'production_deployment_state': 'installed_r10',
       'evidence': [str(HERE / 'review.json'), str(BASE / 'face-product-qa/receipt.json')]}
assert new['id'] not in tasks
tracker['tasks'].append(new)
tasks['1.B18']['evidence'] += [str(BASE / 'phase1/B18-derived-material-view-v1.json'),
                             str(BASE / 'b18-b19-study/b18-shoulder-interface-psd-v1/export-validation.json')]
tasks['1.B18']['remaining'] = 'Narrow inferred shoulder interface and hand/cuff material PSD reconstruct source exactly; full structure/hidden anatomy/pose registration/runtime still missing.'
tasks['0.freeze']['evidence'].append(str(BASE / 'phase0/twopass-addendum/receipt.json'))
tasks['2.face.48']['remaining'] = 'Four original-view states installed; remaining44, complete brow/iris/angle materials and full runtime acceptance still open.'
tracker['task_count'] = len(tracker['tasks'])
tracker['approved_count'] = sum(x.get('approved') is True for x in tracker['tasks'])
write(BASE / 'phase0/task_tracker.json', tracker)

remaining = read(BASE / 'remaining-work.json')
remaining.update(updated_at=STAMP, latest_scoped_release=str(HERE / 'review.json'))
for item in remaining['items']:
    if item['id'] == 'production-release':
        item.update(status='incremental_r10_deployed_full_v2_acceptance_remaining',
                    gap='R10 four-face build is installed and original desktop entry checked; full V2 art, action and physical voice acceptance incomplete.')
    elif item['id'] == 'face-hand-arm-leg-runtime':
        item['gap'] = 'Four original-view faces with real App/PCM/interrupt tests installed;44 other faces, hidden head views and full hand/arm/leg compatibility remain.'
    elif item['id'] == 'q2-independent-structures':
        item['gap'] = 'B18 narrow shoulder and hand/cuff material PSD derived and source-reconstructed; no complete ten-pose independent structure set. B19 narrow interface is in progress.'
write(BASE / 'remaining-work.json', remaining)
write(BASE / 'execution_checkpoint.json', {
    'at': STAMP, 'source_commit': installed['source_commit'], 'production_installed': True,
    'overall_plan_approved': False, 'release_review': str(HERE / 'review.json'),
    'regression': {'passed': 523, 'failed': 0}, 'desktop_entry_verified': True,
    'non_desktop_processes_unchanged': True, 'chat_memory_hashes_unchanged': True,
    'rollback': str(HERE / 'rollback-desktop.py'), 'task_tracker': str(BASE / 'phase0/task_tracker.json'),
    'remaining_work': str(BASE / 'remaining-work.json'),
    'active_independent_work': ['Palm source finger entry/release drawings', 'Heart distal-hand transition drawings', 'B19 narrow sleeve-root underpaint']})
print(json.dumps({'installed': installed['source_commit'], 'four_faces': True, 'master_complete': False}))
