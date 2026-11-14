"""Append reviewed R1/R2 provenance without rewriting the frozen source audit.

This reads delivery metadata as data. It never imports/runs delivered code and
does not promote candidate images, parameters or poses to the application.
"""
from pathlib import Path
from datetime import datetime, timezone
import hashlib
import json

from PIL import Image

HERE = Path(__file__).resolve().parent
CURRENT = HERE.parent
REVIEW = CURRENT / 'pictures-complete-review'
SUPPLEMENT = Path('/home/s/图片/Astra_TwoPass_补齐_20261114')
R1 = SUPPLEMENT / 'Astra_TwoPass_R1_20261111/Astra_TwoPass_R1_20261111'
R2 = SUPPLEMENT / 'Astra_TwoPass_R2_20261111/Astra_TwoPass_R2_20261111'
OUT = HERE / 'twopass-addendum'
NAMES = ['canonical_identity_source', 'asset_manifest', 'asset_version_map',
         'component_ownership', 'coordinate_manifest', 'compatibility_manifest',
         'test_evidence_manifest']

def sha(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def ref(path):
    path = Path(path)
    return dict(path=str(path), sha256=sha(path), bytes=path.stat().st_size)

def load(path):
    return json.loads(Path(path).read_text())

def main():
    assert not OUT.exists(), 'FROZEN_ADDENDUM_ALREADY_EXISTS'
    frozen = {name: ref(HERE / (name + '.json')) for name in NAMES}
    reviewed = load(REVIEW/'supplement-twopass-files.json')['files']
    readme = Path('/home/s/图片/00_READ_FIRST_两轮交付与验收范围.md')
    files = [{**ref(readme), 'extension': '.md'}, *reviewed]
    # Recheck the entire supplement, not merely the filenames/manifests.
    for entry in files:
        actual = ref(entry['path'])
        assert (actual['sha256'], actual['bytes']) == (entry['sha256'], entry['bytes']), entry['path']
    identity = load(HERE/'canonical_identity_source.json')
    original = Path(identity['production_source']['path'])
    r2_original = R2/'provenance/wbv1/Astra_original_906x1400.png'
    with Image.open(original) as a, Image.open(r2_original) as b:
        assert a.size == b.size == (906, 1400)
        assert a.convert('RGBA').tobytes() == b.convert('RGBA').tobytes()
    with Image.open(R2/'assets/C00_identity.png') as image:
        assert image.size == (903, 1358)
    face = load(R2/'assets/face/registry.json')
    ornaments = load(R2/'assets/accessories.json')
    assert face['target_renderer_canvas'] == [903, 1379]
    assert face['target_C00_canvas'] == ornaments['coordinate_size'] == [903, 1358]
    assert len(face['entries']) == 66
    assert len(ornaments['parts']) == 8
    # The eight texture hashes must describe the actual files we just read.
    for part in ornaments['parts']:
        assert sha(R2/'assets'/part['file']) == part['patch_sha256'], part['id']
    observed = load(REVIEW/'supplement-material-inspection.json')
    common = dict(schema='astra.twopass-addendum.v1',
                  created_at=datetime.now(timezone.utc).isoformat(),
                  additive_only=True, production_modified=False,
                  sources_read_as_data=True, supplied_scripts_executed=False)
    documents = {}
    documents['canonical_identity_source'] = {
        **common, 'extends': frozen['canonical_identity_source'],
        'canonical_production': ref(original), 'recovered_original': ref(r2_original),
        'decoded_RGBA_equal': True, 'original_size': [906, 1400],
        'runtime_crop_xywh': [0, 21, 903, 1379],
        'C00_crop_xyxy': [0, 21, 903, 1379],
        'C00_is_full_renderer_image': False,
        'approved': True, 'approval_scope': 'Identity pixel correspondence only, no motion/asset promotion',
    }
    documents['asset_manifest'] = {
        **common, 'extends': frozen['asset_manifest'], 'files': files,
        'all_pictures_scope': ref(REVIEW/'complete-review-summary.json'),
        'excludes': '/home/s/图片/截图',
        'verification': 'All 645 supplemental/readme paths freshly SHA-256 and size checked; visual review has narrower explicit scope',
        'approved': False,
    }
    documents['asset_version_map'] = {
        **common, 'extends': frozen['asset_version_map'],
        'qualified_id_rule': 'twopass.r1.<domain>.<id> and twopass.r2.<domain>.<id>; no basename-only override',
        'versions': [
            {'id': 'twopass.r1', 'root': str(R1), 'release': ref(R1/'RELEASE_MANIFEST.json'),
             'selection': 'historical/reference', 'runtime_approved': False,
             'known_issue': 'Historical use of 1358px material height must not normalize 1379px renderer deformation'},
            {'id': 'twopass.r2', 'root': str(R2), 'release': ref(R2/'RELEASE_MANIFEST.json'),
             'selection': 'inspected source candidate', 'runtime_approved': False,
             'known_issue': 'Face scale/texture and pendant underpaint require independent native review; R2 is not a ready character model'},
        ],
        'face_entry_ids': ['twopass.r2.face.'+entry['id'] for entry in face['entries']],
        'preservation': 'Both versions retained; no original or current production asset replaced',
        'approved': False,
    }
    parts = []
    for part in ornaments['parts']:
        rig = part['rig']
        parts.append({
            'id': 'twopass.r2.ornament.'+part['id'],
            'texture': ref(R2/'assets'/part['file']),
            'provided_material': part['material'], 'provided_parent': rig.get('parent'),
            'attachment': {'xy_px': rig['pivot'], 'space': 'c00-crop',
                           'kind': 'provided visible-art surface proxy',
                           'anatomical_bone_center': None, 'independently_measured_uncertainty_px': None},
            'provided_endpoint_xy_px': rig['endpoint'],
            'provided_motion_multiplier': rig['multiplier'],
            'motion_parameter_approved': False,
            'constraint': 'Do not infer fabric ownership or a new skeleton from pendulum settings',
        })
    documents['component_ownership'] = {
        **common, 'extends': frozen['component_ownership'],
        'source': ref(R2/'assets/accessories.json'), 'ornaments': parts,
        'face_regions': {'owner': 'head', 'region_ids': face['mask_order'],
                         'masks': ref(R2/'assets/face/region_masks.png'),
                         'continuous_rig_approved': False},
        'forbidden': ['sleeve drives wing membrane', 'skirt hem drives tail root',
                      'cloth/pendant patch drives hand skin', 'visible proxy promoted to hidden anatomical joint'],
        'approved': False,
    }
    documents['coordinate_manifest'] = {
        **common, 'extends': frozen['coordinate_manifest'],
        'renderer_size': [903, 1379], 'material_size': [903, 1358],
        'material_to_renderer_affine': [1, 0, 0, 1, 0, 0],
        'material_missing_renderer_rows': [1358, 1379], 'stretch_missing_rows_forbidden': True,
        'C00_to_original': ornaments['source_to_original'],
        'C00_to_Q1': ornaments['source_to_q1'],
        'R2_face': {
            'source_canvas': face['source_canvas'], 'source_to_renderer': face['source_to_renderer'],
            'target_box_xyxy': face['target_box'], 'tile_size': face['tile_size'],
            'provided_registration_metrics': face['registration'],
            'metrics_freshly_recomputed': False, 'source': ref(R2/'assets/face/registry.json'),
            'constraint': 'Default source view only; does not establish anatomical correspondence or nine-view compatibility',
        },
        'unknown_hidden_shoulder_elbow_wrist_hip_knee_ankle_centres': None,
        'source_contract_code_read_only': ref(R2/'src/source-space.ts'),
        'approved': False,
    }
    documents['compatibility_manifest'] = {
        **common, 'extends': frozen['compatibility_manifest'],
        'new_runtime_combinations_approved': [],
        'candidate_scope': ['R2 48 expression presets plus 18 eye/mouth/gaze tiles in original source view',
                            'Eight original-view pendant selections with algorithmic cloth underlay'],
        'not_proven': ['48 runtime expressions', 'nine direction continuous turn', 'hidden anatomy',
                       'cloth reconstruction exposed by moving pendants', 'real speech-driven integration'],
        'historical_failures_preserved': True,
        'candidate_review': ref(REVIEW/'REVIEW_ZH.txt'),
        'current_face_candidate_is_a_separate_derivative': True,
        'approved': False,
    }
    documents['test_evidence_manifest'] = {
        **common, 'extends': frozen['test_evidence_manifest'],
        'fresh_checks': {'supplemental_file_bytes_and_SHA256': len(files),
                         'production_and_R2_original_RGBA_equal': True,
                         'ornament_texture_SHA256_count': len(parts),
                         'R2_atlas_entry_count': len(face['entries'])},
        'existing_scoped_evidence': [ref(REVIEW/name) for name in [
            'complete-review-summary.json', 'supplement-release-hash-check.json',
            'supplement-material-inspection.json', 'loose-47-use-map.json']],
        'PSD_files_inspected': len(observed['psd']),
        'PSD_editor_import_test': None, 'native_motion_test': None,
        'test_tone_is_voice_acceptance': False, 'approved': False,
    }
    # Complete all verification before making the first output mutation.
    assert all(ref(HERE/(name+'.json')) == record for name, record in frozen.items())
    OUT.mkdir()
    for name, content in documents.items():
        (OUT/(name+'.json')).write_text(json.dumps(content, ensure_ascii=False, indent=2)+'\n')
    receipt = {**common, 'parent_freeze_unchanged': frozen,
               'outputs': [ref(OUT/(name+'.json')) for name in NAMES],
               'approved': False, 'runtime_changes': []}
    (OUT/'receipt.json').write_text(json.dumps(receipt, ensure_ascii=False, indent=2)+'\n')
    print(json.dumps({'files_checked': len(files), 'outputs': len(NAMES),
                      'old_freeze_unchanged': True, 'runtime_modified': False}, ensure_ascii=False))

if __name__ == '__main__':
    main()
