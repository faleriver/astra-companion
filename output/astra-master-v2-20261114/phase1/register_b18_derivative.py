"""Register a scoped, editable B18 derivative without replacing frozen poses."""
from pathlib import Path
from io import BytesIO
import hashlib
import json
from PIL import Image
from material_gate import composition_gate

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent/'b18-b19-study/b18-shoulder-interface-v1'
PSD = HERE.parent/'b18-b19-study/b18-shoulder-interface-psd-v1'

def ref(path):
    data = path.read_bytes()
    return {'path': str(path), 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}

contract_path = SOURCE/'contract-and-qa.json'
contract = json.loads(contract_path.read_text())
proof = ref(contract_path)
owners = {
    'static-context-derived': 'fixed source context; includes background; not a deformable body',
    'inherited-pendant': 'screen-left visible hanging jewel',
    'inherited-wrist-cuff': 'screen-left original wrist cuff',
    'inherited-hand': 'screen-left original visible hand',
    'inherited-original-contact-context': 'rest-pose contact restoration; not physical shadow alpha',
    'inherited-hidden-cleanplate': 'inferred cloth behind screen-left hand',
    'screen-left-original-occluder-context': 'original screen-left upper-arm ornament and sleeve-root context',
    'screen-right-original-occluder-context': 'original screen-right upper-arm ornament and sleeve-root context',
    'screen-left-inferred-interface': 'inferred narrow screen-left upper-arm and sleeve-lining underpaint',
    'screen-right-inferred-interface': 'inferred narrow screen-right upper-arm and sleeve-lining underpaint',
}
identity = Path(contract['source'])
assert ref(identity)['sha256'] == contract['source_sha256']
view_id = 'astra.upperbody:B18.FinalArtwork.shoulder_interface.v1'
parts = []
merged = Image.new('RGBA', tuple(contract['source_canvas']))
for layer in reversed(contract['layers']):
    path = SOURCE/layer['file']
    source = ref(path)
    assert source['sha256'] == layer['sha256']
    image = Image.open(path).convert('RGBA')
    assert image.size == merged.size
    merged.alpha_composite(image)
    parts.append({'id': path.stem, 'view_id': view_id, 'canvas_px': list(image.size),
                  'visible': True, 'owner': owners[path.stem], 'owner_evidence': proof,
                  'local_to_view': [1, 0, 0, 1, 0, 0], 'source': source, 'hash_verified': True,
                  'anatomical_joint': None, 'independent_motion_approved': False})
assert merged.tobytes() == Image.open(identity).convert('RGBA').tobytes()
view = {'id': view_id, 'pose_id': 'astra.upperbody:B18',
        'canvas_px': list(merged.size), 'identity_source': ref(identity),
        'asset_hashes_verified': True, 'reconstruction': {'pass': True, 'changed_RGBA_pixels': 0},
        'parts': parts, 'source_to_Q1': None, 'source_to_figure2': None,
        'anatomical_anchors': None, 'runtime_approved': False,
        'material_ORA': ref(SOURCE/'B18-shoulder-interface-v1.ora'),
        'material_PSD': ref(PSD/'B18-shoulder-interface-material-v1.psd'),
        'PSD_validation': ref(PSD/'export-validation.json'),
        'limitations': contract['limitations']}
static = composition_gate(view, parts)
moving = composition_gate(view, parts, requested_mode='continuous_animation')
assert static['allowed'] and not moving['allowed']
destination = HERE/'B18-derived-material-view-v1.json'
assert not destination.exists(), 'PRESERVE_PRIOR_DERIVATIVE'
destination.write_text(json.dumps({'schema': 'astra.derived-material-view.v1',
    'view': view, 'same_pose_static_gate': static, 'continuous_animation_gate': moving,
    'old_upperbody_project_unchanged': ref(HERE/'upperbody_material_project.json'),
    'scope': 'Additive same-pose material reconstruction. No new complete pose, anatomical master or ready runtime action claimed.'},
    ensure_ascii=False, indent=2)+'\n')
print(json.dumps({'parts': len(parts), 'static_allowed': static['allowed'],
                  'continuous_allowed': moving['allowed'], 'source_unchanged': True}))
