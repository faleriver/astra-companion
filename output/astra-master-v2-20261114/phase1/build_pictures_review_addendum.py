"""Read-only independent audit; never executes scripts from delivered archives."""
from pathlib import Path
from datetime import datetime, timezone
import ast, hashlib, io, json, struct, zipfile
import numpy as np
from PIL import Image

ROOT = Path('/home/s/Projects/astra-companion/output/astra-master-v2-20261114')
OUT = ROOT / 'phase1'
REVIEW = ROOT / 'pictures-complete-review'
PICTURES = Path('/home/s/图片/Astra_Drive_恢复_20261111')
INDEX = OUT / 'upperbody_material_project.json'
historical = json.loads((OUT / 'historical_asset_versions.json').read_text())['entries']
project = json.loads(INDEX.read_text())
poses = {x['pose']: x for x in project['poses']}
H = lambda b: hashlib.sha256(b).hexdigest()

# Use only our earlier PSD binary record reader; no top-level inventory rerun.
tree = ast.parse((REVIEW / 'inspect_psd_and_previews.py').read_text())
definition = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'inspect')
ns = {'struct': struct}
exec(compile(ast.Module(body=[definition], type_ignores=[]), '<own PSD record reader>', 'exec'), ns)
inspect_psd = ns['inspect']
archives = {}
checked = {}
def raw_ref(ref):
    if 'archive' in ref:
        ap, member = ref['archive'], ref['member']
        z = archives.setdefault(ap, zipfile.ZipFile(ap))
        assert sum(n.filename == member for n in z.infolist()) == 1
        key = ap + '!/' + member
        b = z.read(member)
    else:
        key = ref['path']; b = Path(key).read_bytes()
    h = H(b)
    assert ref.get('sha256', h) == h, key
    assert ref.get('bytes', len(b)) == len(b), key
    checked[key] = {'source': dict(ref), 'actual_sha256': h, 'actual_bytes': len(b)}
    return b
def member_ref(ap, member):
    z = archives.setdefault(str(ap), zipfile.ZipFile(ap))
    b = z.read(member)
    ref = {'archive': str(ap), 'member': member, 'sha256': H(b), 'bytes': len(b)}
    raw_ref(ref)
    return ref
def sibling(ref, rel):
    return member_ref(ref['archive'], ref['member'].split('/')[0] + '/' + rel)
def image(ref):
    im = Image.open(io.BytesIO(raw_ref(ref))).convert('RGBA'); im.load(); return im
def pixels(im):
    a = np.array(im); a[a[:,:,3] == 0, :3] = 0; return a
def doc(ref): return json.loads(raw_ref(ref))

selected = [f'B{i}' for i in range(10,18)] + ['B23','B25','B26','B27']
details = []
q1_default = image(poses['B00']['views'][0]['reconstruction']['target'])
for pid in selected:
    pose = poses[pid]; view = pose['views'][0]
    md = doc(view['metadata'])
    canvas = Image.new('RGBA', tuple(view['canvas_px']))
    recipe = []
    for part in sorted(view['parts'], key=lambda x: x['order']):
        im = image(part['source'])
        if part.get('mask'): raw_ref(part['mask'])
        if part['visible']: canvas = Image.alpha_composite(canvas, im)
        recipe.append({k: part[k] for k in ['id','order','source','owner','visible','local_to_view','mask'] if k in part})
    target = image(view['reconstruction']['target'])
    a, b = pixels(canvas), pixels(target)
    diff = np.abs(a.astype(np.int16) - b.astype(np.int16))
    check = {'changed_visible_rgba_pixels': int(np.any(diff,axis=2).sum()), 'max_channel_error': int(diff.max()),
             'composite_normalized_rgba_sha256': H(a.tobytes()), 'target_normalized_rgba_sha256': H(b.tobytes()),
             'normalization': 'Only RGB below alpha=0 normalized; nontransparent pixels are compared exactly.'}
    assert check['changed_visible_rgba_pixels'] == 0
    if pid in [f'B{i}' for i in range(10,18)]:
        check['lower_y1050_to_bottom_equals_Q1_L00'] = target.crop((0,1050,1200,1800)).tobytes() == q1_default.crop((0,1050,1200,1800)).tobytes()
        check['inner_face_xyxy_508_346_627_424_equals_Q1_L00'] = target.crop((508,346,627,424)).tobytes() == q1_default.crop((508,346,627,424)).tobytes()
    psds = []
    for ref in pose['psds']:
        data = raw_ref(ref); parsed = inspect_psd(data)
        merged = Image.open(io.BytesIO(data)).convert('RGBA'); merged.load()
        merged_difference = np.abs(pixels(merged).astype(np.int16)-b.astype(np.int16))
        merged_a = np.array(merged)
        target_a = np.array(target)
        expected_white_matte = target_a.copy()
        alpha = target_a[:,:,3:]/255.
        expected_white_matte[:,:,:3] = np.round(target_a[:,:,:3]*alpha+255*(1-alpha)).astype(np.uint8)
        pixel_records = [x for x in parsed['layers'] if x['bounds'][2] > x['bounds'][0] and x['bounds'][3] > x['bounds'][1]]
        psds.append({'source': ref, 'binary_structure': parsed,
                     'pixel_layer_records': len(pixel_records),
                     'zero_extent_group_boundary_records': parsed['layer_records']-len(pixel_records),
                     'merged_preview_decodes_now': True,
                     'merged_preview_rgba_sha256': H(merged.tobytes()),
                     'merged_preview_vs_same_view_target_changed_pixels':int(np.any(merged_difference,axis=2).sum()),
                     'merged_preview_vs_same_view_target_max_channel_error':int(merged_difference.max()),
                     'merged_alpha_equals_png_target':bool(np.array_equal(merged_a[:,:,3],target_a[:,:,3])),
                     'merged_rgba_equals_explicit_white_matted_png':bool(np.array_equal(merged_a,expected_white_matte)),
                     'merged_preview_usage':'Q3 saved preview intentionally contains white-matted RGB plus separate alpha; never reuse Pillow-converted preview as straight-alpha runtime art. Use verified PNG layer stack.',
                     'pixel_layers_independently_decoded_now': False,
                     'native_editor_import_verified': False})
    relevant_sources = []
    for art in md.get('source_artworks', []):
        ref = sibling(view['metadata'], art['file']); assert ref['sha256'] == art['sha256']
        relevant_sources.append({'pose_id': art['pose_id'], 'source': ref})
    if md.get('source'):
        ref = sibling(view['metadata'], md['source']); assert ref['sha256'] == md['source_sha256']
        relevant_sources.append({'source': ref})
    if pid in ['B23','B25','B26','B27']:
        relevant_sources.append({'role':'writer_read_as_text_not_executed','source':sibling(view['metadata'],'work/build_assets.py')})
    coordinate = view['source_to_view']
    if isinstance(coordinate.get('evidence'),dict) and 'archive' in coordinate['evidence']: raw_ref(coordinate['evidence'])
    details.append({'pose':pid, 'current_index_status':pose['status'],
                    'current_index_already_has_static_material':True,
                    'availability':'available-static', 'availability_scope':'This exact delivered same-pose editable visible-material composition only',
                    'metadata':view['metadata'], 'source_artworks':relevant_sources,
                    'target':view['reconstruction']['target'], 'canvas_px':view['canvas_px'],
                    'source_to_view':coordinate, 'recipe_bottom_to_top':recipe,
                    'psds':psds, 'fresh_reconstruction':check,
                    'hand_bindings':pose.get('source_hand_bindings',[]),
                    'material_surface_proxies':pose.get('material_surface_proxies',[]),
                    'anatomical_anchors':None,
                    'underlap_regions':[x for x in md.get('parts',[]) if x.get('join_underlap_pixels',0)>0],
                    'hidden_surface_status':md.get('hidden_surface_status'),
                    'remaining':pose['remaining'], 'runtime_approved':False, 'rig_approved':False})

variants = []
for zipname in ['Astra_B18_B19_Final_Art_Delivery_20261110.zip','Astra_B18_B19_Final_Artwork_20261110.zip']:
    ap = PICTURES/'02_Q2'/zipname
    z = archives.setdefault(str(ap), zipfile.ZipFile(ap))
    files=[]
    for name in z.namelist():
        if '/01_final' in name and name.endswith('.png'):
            ref=member_ref(ap,name); im=image(ref); pid=Path(name).name[:3]
            loose_alias = None
            if 'Art_Delivery' in zipname:
                loose = Path(f'/home/s/图片/astra/粘贴的图像 ({2 if pid=="B18" else 3}).png')
                lr = {'path':str(loose),'sha256':H(loose.read_bytes()),'bytes':loose.stat().st_size}
                assert image(lr).tobytes()==im.tobytes()
                loose_alias = lr
            expected = next((x['source'] for x in poses[pid]['assets'] if x['role']=='standalone_gown'),None)
            files.append({'pose':pid,'source':ref,'canvas_px':list(im.size),'rgba_sha256':H(im.tobytes()),
                          'selected_in_current_pose_assets':bool(expected and expected['sha256']==ref['sha256']),
                          'indexed_in_historical_versions':any(x.get('sha256')==ref['sha256'] for x in historical),
                          'loose_exact_pixel_alias':loose_alias,
                          'availability':'available-static','registration_to_Q1':None,'anatomical_anchors':None,
                          'has_material_psd':False,'independent_base_outfit_complete':False,'runtime_approved':False})
    documents=[]
    for name in z.namelist():
        if name.endswith(('.md','.json')): documents.append({'source':member_ref(ap,name),'text':z.read(name).decode()})
    variants.append({'archive':str(ap),'archive_sha256':H(ap.read_bytes()),'files':files,'documents':documents})

packages=[]
for ap in sorted(archives):
    if any(s in ap for s in ['Q2_EDITABLE','Final_Art','FourPose']):
        f=Path(ap);packages.append({'path':ap,'sha256':H(f.read_bytes()),'bytes':f.stat().st_size})
out={'schema':'astra.phase1.pictures-review-addendum.v1', 'checked_at':datetime.now(timezone.utc).isoformat(),
     'base_index':{'path':str(INDEX),'sha256':H(INDEX.read_bytes())},
     'scope':'Read-only review and supplemental index only. No change to frozen evidence, originals, production or runtime admission.',
     'runtime_approved':False, 'whole_phase1_complete':False,
     'packages':packages, 'poses':details, 'b18_b19_variants':variants,
     'current_index_delta':{
       'current_missing_to_available_static':[],
       'reason':'All 12 editable views and the selected B18/B19 clothed illustrations are already present in the current index; its remaining gaps refer to genuinely missing structure/hidden surfaces/rig validation.',
       'existing_static_entries_reconfirmed':selected+['B18','B19'],
       'optional_pose_asset_alternatives_to_expose':['B18/Art_Delivery','B19/Art_Delivery'],
       'historical_missing_claims_now_superseded_not_rewritten':[
          {'claims':'Q2 Editable metadata B18/B19 pending artwork','available_scope':'two later standalone clothed variants per pose','not_filled':['independent basic-clothes','PSD','hidden surfaces','registration']},
          {'claims':'old Q3 V5 no material PSD for B23/B25/B26/B27','available_scope':'later FourPose 4 material PSD plus 4 import candidates','not_filled':['hidden anatomy','cross-pose compatibility','runtime model']}
       ]},
     'reuse_contracts':{
       'Q2':'Preserve ordered 1200x1800 regions and neutral context; only L00 lower body and specific registered source hand/arm pairing are supported. Optional legacy expressions are hidden by default. A07+P10 for B16; A02+P10 remains untested.',
       'Q3':'Use each whole same-pose stack as artwork and editing source. 0.9 scale + (112,198) is nominal placement, not a cross-pose skeleton fit. Underlap is nearest-color extrapolation, not painted hidden anatomy.',
       'B18_B19':'Choose one complete drawing per pose; do not merge coordinates or structural crops across same-ID variants. Keep original P00 untouched. No delivered anchors justify automatic insertion into production.',
       'all':'No static entry is approved for animation or general swapping; preserve all seven rejected Q3 combination records.'},
     'precise_corrections_to_previous_pictures_review':[
       'Final_Artwork: B18 is 1024x1536; B19 is 1086x1448. The earlier aggregate statement that both are 1024x1536 is incorrect. Both Art_Delivery images are 1086x1448.',
       'Q3 material PSD: 40 layer records each, including 14 group boundary records; 26 pixel layers each =18 visible regions+7 extrapolated underlaps+1 hidden source guide. Import candidate:18 pixel layers. Do not count group boundaries as new body parts.'
     ],
     'fresh_check_count':len(checked), 'fresh_checked_sources':list(checked.values()),
     'tests_executed':'Own archive reads, SHA checks, PSD binary structure + merged-preview decoding and exact PNG stack recomposition; no supplied scripts or native runtime executed.'}
(OUT/'pictures-review-addendum.json').write_text(json.dumps(out,ensure_ascii=False,indent=2))
print(json.dumps({'source_checks':len(checked),'views':len(details),'reassembly_all_pass':all(x['fresh_reconstruction']['changed_visible_rgba_pixels']==0 for x in details),'q2_lower_face':[(x['pose'],x['fresh_reconstruction'].get('lower_y1050_to_bottom_equals_Q1_L00'),x['fresh_reconstruction'].get('inner_face_xyxy_508_346_627_424_equals_Q1_L00')) for x in details[:8]],'psd_count':sum(len(x['psds'])for x in details)},ensure_ascii=False,indent=2))
