"""Read-only source intake, actual PNG reconstruction, and B00–B39 material index.

Run with the project's heart-polish Python (Pillow and numpy). No extraction,
source modification, shader change, or production dependency is required.
"""
from pathlib import Path, PurePosixPath
from collections import Counter
import io, json, hashlib, re, zipfile, struct
import numpy as np
from PIL import Image
from material_gate import composition_gate, replacement_gate

HERE = Path(__file__).resolve().parent
FREEZE = HERE.parent / 'phase0'
ARCHIVE_ROOT = Path('/home/s/图片/Astra_Drive_恢复_20261111')
FILES = {r['path']: r for r in json.loads((FREEZE/'asset_manifest.json').read_text())['files']}
MEMBERS = {(r['archive'], r['member']): r for r in map(json.loads, (FREEZE/'archive_members.jsonl').open())}
VERIFIED = {}
ISSUES = []
IDENTITY = '3fe241d03899653c8071b9178d3ddd268163548b772fd5865bce8e5afe436c28'


def digest(data): return hashlib.sha256(data).hexdigest()
def write(name, data): (HERE/name).write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n')


class Source:
    def __init__(self, path):
        self.path = Path(path)
        self.archive = zipfile.ZipFile(path) if self.path.suffix == '.zip' else None
        self.prefix = self.archive.namelist()[0].split('/')[0]+'/' if self.archive else ''
    def ref(self, relative):
        if relative.startswith('/') or '..' in PurePosixPath(relative).parts:
            raise ValueError('Source path must be package-relative: '+relative)
        if self.archive:
            full = self.prefix+relative
            known = MEMBERS.get((str(self.path), full))
            if not known: raise ValueError('Not in frozen member inventory: '+full)
            return {k: known[k] for k in ('archive','member','sha256','bytes')}
        full = str(self.path/relative)
        known = FILES.get(full)
        if not known: raise ValueError('Not in frozen file inventory: '+full)
        return {k: known[k] for k in ('path','sha256','bytes')}
    def read(self, relative):
        ref = self.ref(relative)
        data = self.archive.read(ref['member']) if self.archive else Path(ref['path']).read_bytes()
        if digest(data) != ref['sha256']: raise ValueError('Frozen source changed: '+relative)
        VERIFIED[ref.get('path', ref.get('archive','')+'!'+ref.get('member',''))] = ref
        return data
    def json(self, relative): return json.loads(self.read(relative))
    def image(self, relative): return Image.open(io.BytesIO(self.read(relative))).convert('RGBA')
    def psd(self, relative):
        data = self.read(relative)
        signature, version, _, channels, height, width, depth, color = struct.unpack('>4sH6sHIIHH', data[:26])
        if signature != b'8BPS' or version != 1: raise ValueError('Not PSD v1: '+relative)
        return {**self.ref(relative), 'canvas_px':[width,height], 'channels':channels,
                'depth_bits':depth, 'color_mode':color, 'header_and_sha_verified_now':True,
                'native_editor_import_verified_now':False}


def reconstruct(source, paths, target_path, background=None):
    target = source.image(target_path)
    base = Image.new('RGBA', target.size, background or (0,0,0,0))
    owners = np.zeros((target.height,target.width), dtype='uint16')
    for name in paths:
        layer = source.image(name)
        if layer.size != target.size: raise ValueError('Layer canvas mismatch: '+name)
        owners += np.asarray(layer)[:,:,3]>0
        base = Image.alpha_composite(base, layer)
    a,b = np.array(base), np.array(target)
    # RGB under alpha=0 has no visible meaning; keep strict RGBA separately.
    strict = int(np.any(a != b, axis=2).sum())
    a[a[:,:,3]==0]=0; b[b[:,:,3]==0]=0
    delta = np.abs(a.astype('int16')-b.astype('int16'))
    return {'pass':not bool(delta.any()), 'changed_pixels':int(np.any(delta,axis=2).sum()),
            'max_channel_error':int(delta.max()), 'strict_rgba_changed_pixels':strict,
            'overlapping_nonzero_alpha_pixels':int((owners>1).sum()),
            'overlap_policy':'Follow recorded painter order; a static overlap is not a valid articulated contact',
            'normalization':'RGB is zeroed only where alpha=0', 'target':source.ref(target_path),
            'composited_rgba_sha256':digest(a.tobytes()), 'target_rgba_sha256':digest(b.tobytes())}


def view_record(source, pose, name, canvas, metadata, layers, target, registration=None, background=None):
    vid = f'astra.upperbody:{pose}/{name}'
    parts=[]
    for i,item in enumerate(layers):
        path=item['path']; owner=item.get('owner')
        source.read(path)
        parts.append({'id':vid+'/'+item['name'], 'view_id':vid, 'order':i,
            'source':source.ref(path), 'canvas_px':canvas, 'local_to_view':[1,0,0,1,0,0],
            'owner':owner, 'owner_evidence':source.ref(metadata), 'visible':item.get('visible',True),
            'hash_verified':True, 'hidden_surface_complete':False, 'continuous_motion_verified':False,
            'mask':source.ref(item['mask']) if item.get('mask') else None})
    active=[p for p in parts if p['visible']]
    check=reconstruct(source,[l['path'] for l in layers if l.get('visible',True)], target,background)
    view={'id':vid,'pose':pose,'view':name,'canvas_px':canvas,'metadata':source.ref(metadata),
          'source_to_view':registration,'parts':parts,'asset_hashes_verified':True,
          'reconstruction':check,'anatomical_anchors':None,'runtime_approved':False}
    view['composition_gate']=composition_gate(view,active)
    if not check['pass']: ISSUES.append({'view':vid,'reason':'actual_recomposition_mismatch','result':check})
    print(vid,'layers',len(active),'recompose',check['pass'],flush=True)
    return view


def new_pose(i):
    return {'id':f'astra.upperbody:B{i:02}','pose':f'B{i:02}','quarter':i//10+1,
            'identity_reference_sha256':IDENTITY,'views':[],'psds':[], 'assets':[],
            'anatomical_anchors':None, 'rig_approved':False,'runtime_approved':False,
            'native_desktop_verified':False,'remaining':[]}


def main():
    poses=[new_pose(i) for i in range(40)]
    q1=Source(ARCHIVE_ROOT/'01_Q1/Astra_UpperBody_Q1_COMPLETE_20261109.zip')
    q2=Source(ARCHIVE_ROOT/'02_Q2/Astra_UpperBody_Q2_EDITABLE_PROGRESS_20261110.zip')
    q2final=Source(ARCHIVE_ROOT/'02_Q2/Astra_B18_B19_Final_Artwork_20261110.zip')
    q3=Source(ARCHIVE_ROOT/'03_Q3/Astra_Q3_FourPose_Editable_20261111.zip')
    q3old=Source(ARCHIVE_ROOT/'03_Q3/Astra_UpperBody_Q3_B20-B29_Registered_Working_20261110.zip')
    q4=Source(ARCHIVE_ROOT/'06_Q4_Latest/Astra_Q4_B30-B39_20261111')
    q1psds=[]
    for kind in ('clothed','structure'):
        for span in ('B00_B04','B05_B09'):
            name=f'Astra_UpperBody_Q1_{kind}_{span}'
            meta=q1.json('metadata/psd/'+name+'.json')
            q1psds.append((meta['pose_ids'], q1.psd(meta['export']['output_path'])))
    for i in range(10):
        pose=poses[i];bid=pose['pose']
        for kind in ('clothed','structure'):
            path=f'metadata/poses/{bid}_{kind}.json';m=q1.json(path)
            layers=[{'name':p['name'],'path':p['file'],'owner':p['semantic_owner']} for p in m['parts']]
            pose['views'].append(view_record(q1,bid,kind,m['canvas_size_px'],path,layers,m['composite_file'],
                {'matrix':m['candidate_to_canvas_matrix'],'kind':m['registration_kind'],
                 'evidence':m['registration_evidence']},(255,255,255,255)))
        pose['psds']=[r for ids,r in q1psds if bid in ids]
        pose['status']='frozen_paired_static_references_with_verified_reassembly'
        pose['remaining']=['Clothed view remains largely unseparated context','Hidden shoulder/axilla/back not complete',
                           'Structure and gown are separate drawings, not a shared deformable surface']
    q2contract=q2.json('metadata/coordinate_contract.json')
    for i in range(10,18):
        pose=poses[i];bid=pose['pose'];path=f'metadata/poses/{bid}.json';m=q2.json(path)
        layers=[{'name':p['name'],'path':p['path'],'owner':p['role'],'visible':p['visible']} for p in m['layers_bottom_to_top']]
        pose['views'].append(view_record(q2,bid,'clothed-reused-visible',m['canvas_size_px'],path,layers,m['image_file'],
            {'matrix':m['arm_to_common_matrix'],'kind':'source_arm_to_Q1_common','evidence':q2.ref('metadata/coordinate_contract.json')}))
        psd=q2.json(f'metadata/psd/{bid}.json');pose['psds']=[q2.psd(psd['file'])]
        pose['status']=m['status'];pose['source_hand_bindings']=m['hand_bindings']
        pose['material_surface_proxies']=m['visual_material_anchors']
        pose['remaining']=m['limitations']
    final=q2final.json('MANIFEST.json')
    for i in (18,19):
        pose=poses[i];bid=pose['pose'];old=f'metadata/poses/{bid}.json';q2.json(old)
        for item in final['files']:
            if PurePosixPath(item['path']).name.startswith(bid+'_'):
                data=q2final.read(item['path']);im=Image.open(io.BytesIO(data))
                pose['assets'].append({'role':'standalone_gown' if '/01_' in '/'+item['path'] else 'cropped_structure_reference',
                    'source':q2final.ref(item['path']), 'canvas_px':list(im.size), 'registration_to_Q1':None})
        pose['status']='independent_final_gown_exists_no_complete_structure_or_layer_project'
        pose['supersedes']={'old_pending_record':q2.ref(old),'scope':'Only standalone clothed artwork; not hidden structure/PSD/rig'}
        pose['remaining']=['Independent basic-clothing structure','Material separation and editable PSD','Measured pose registration','Hidden surfaces']
    q3registry=q3old.json('04_compatibility/pose_registry_Q3.json')
    for m in q3registry['poses']:
        i=int(m['id'][1:]);pose=poses[i]
        if i in (23,25,26,27):continue
        for key in ('costume_source','base_source','registered_costume_preview','registered_base_preview'):
            data=q3old.read(m[key]);im=Image.open(io.BytesIO(data))
            pose['assets'].append({'role':key,'source':q3old.ref(m[key]),'canvas_px':list(im.size)})
        pose['status']=m['pose_status'];pose['registration_evidence']={k:m[k] for k in ('costume_registration','base_registration')}
        pose['remaining']=['Independent structure is still a board crop','No verified editable material split',
                           'Nominal contain fit is not anatomical registration','Hidden surfaces and contact/occlusion repair']
    for i in (23,25,26,27):
        pose=poses[i];bid=pose['pose'];path=f'metadata/{bid}.json';m=q3.json(path)
        layers=[{'name':p['name'],'path':p['file'],'owner':p['name'],'mask':p['mask']} for p in m['parts']]
        pose['views'].append(view_record(q3,bid,'latest-four-pose-visible',m['q1_canvas'],path,layers,f'artwork/{bid}_Q1_transparent.png',
            {'matrix':m['source_to_q1'],'kind':m['registration']}))
        pose['psds']=[q3.psd(m[k]['path']) for k in ('material_psd','import_psd')]
        pose['material_surface_proxies']=m['anchors'];pose['status']='latest_independent_four_pose_material_drawings'
        pose['remaining']=['Full hidden anatomy is not painted','Join extrapolation is not new anatomical artwork',
                           'All seven archived legacy combinations remain rejected','No actual Cubism import/continuous rig test']
    q4catalog=q4.json('03_catalog/q4_catalog.json')
    for m in q4catalog['poses']:
        i=int(m['id'][1:]);pose=poses[i];bid=pose['pose'];path=f'02_layers/{bid}/layers.json';q4.json(path)
        layers=[{'name':p['name'],'path':p['path'],'owner':p.get('part',p.get('role')),
                 'visible':p['visible'],'mask':p.get('mask_path')} for p in m['layers']]
        source=m['assets']['structure']['path']
        pose['views'].append(view_record(q4,bid,'structure-visible',m['native_canvas_px'],path,layers,source,
            {'matrix':[1,0,0,1,0,0],'kind':'same native source canvas; no common anatomical frame'}))
        pose['psds']=[q4.psd(m['assets'][k]['path']) for k in ('material_psd','import_psd')]
        for role in ('costume','structure','torso_underpaint_generation','torso_underpaint_registered'):
            src=m['assets'][role]['path'];q4.read(src);pose['assets'].append({'role':role,'source':q4.ref(src)})
        pose['material_surface_proxies']=m['anchors'];pose['underpaint_registration']=m['underpaint_registration']
        pose['status']='independent_art_and_visible_structure_split_only'
        pose['remaining']=m['limitations_cn'];pose['runtime_to_Q1']=None

    trials=[]
    for m in q3.json('tests/static_compatibility.json'):
        trials.append({'batch':'Q3','source':q3.ref('tests/static_compatibility.json'), 'original_record':m,
                       'gate':replacement_gate(m)})
    for m in q4catalog['poses']:
        for trial in m['legacy_compatibility_tests']:
            report=trial['report'];q4.read(report)
            trials.append({'batch':'Q4','source':q4.ref(report),'original_record':trial,'gate':replacement_gate(trial)})
    assert sum(t['batch']=='Q4' for t in trials)==46
    transitions=[]
    for item in q4catalog['transitions']:
        q4.read(item['image']['path'])
        transitions.append({'id':item['id'],'from_pose':item['from_pose'],'to_pose':item['to_pose'],
                            'source':q4.ref(item['image']['path']),'source_type':item['source_type'],
                            'continuous_motion_verified':False,'runtime_animation_file':None})
    oldq2=Source(ARCHIVE_ROOT/'02_Q2/Astra_UpperBody_Q2_B10_B19_Working_20261110.zip')
    q2note=oldq2.read('README_ZH.md').decode()
    structural_search=[]
    seen=set()
    for (archive,member),row in MEMBERS.items():
        if '/02_Q2/' not in archive or not member.endswith('.png'):continue
        if not any(w in member.lower() for w in ('structure','base_','underpaint')):continue
        if row['sha256'] in seen:continue
        seen.add(row['sha256']);structural_search.append(row)
    write('q2_structure_gap_evidence.json',{'schema':'astra.upperbody.q2.structure-audit.v2',
        'actual_unique_candidate_files':structural_search,
        'working_package_readme':oldq2.ref('README_ZH.md'),'readme_text':q2note,
        'conclusion':'32 unique structure-named images across Q2 historical archives: board crops and garment-color overlays, plus two final reference crops. No complete ten-pose independent basic-clothing structure set verified.',
        'complete_structure_set_verified':False,
        'scope':'Archive members frozen in phase0; selected package metadata actually reread. No generated new art.'})
    # List every historical archived B asset, not just the preferred candidate;
    # duplicate hashes remain aliases, not new completed work.
    history=[]
    for (archive,member),r in MEMBERS.items():
        if not any('/'+s+'/' in archive for s in ('01_Q1','02_Q2','03_Q3','04_Q4_earlier')):continue
        ids=sorted(set(re.findall(r'(?<![A-Za-z0-9])B(?:[0-3][0-9])(?!\d)',member)))
        if ids and member.lower().endswith(('.png','.psd','.json')):
            history.append({**r,'pose_ids':ids,'scope':'historical_asset_not_automatically_selected'})
    project={'schema':'astra.upperbody.material-project.v2','date':'2026-11-14',
             'identity_reference':json.loads((FREEZE/'canonical_identity_source.json').read_text()),
             'scope':'B00–B39 source index and exact same-view static reassembly; no production asset replacement',
             'approved':False,'complete_deformable_model':False,'poses':poses,'storyboard_references':transitions,
             'coordinate_contract':{'q1_common':[1200,1800],'source_offset':[147,180],
              'runtime_crop_xywh':[0,21,903,1379],'c00_crop_xyxy':[0,21,903,1379],
              'q2':q2contract,'unknown_anatomical_anchors':None,'q4_to_q1':None},
             'scope_guards':['Basic-garment structure art cannot replace original gown',
              'Same numeric canvas does not establish pose compatibility',
              'Static reassembly permission is not body-part swapping permission',
              'Historical rejection survives numerical registration success']}
    write('upperbody_material_project.json',project)
    write('historical_asset_versions.json',{'schema':'astra.upperbody.versions.v2','entries':history})
    write('compatibility_trials.json',{'schema':'astra.upperbody.compatibility.v2','trials':trials,'approved':False})
    write('verified_source_refs.json',{'schema':'astra.upperbody.verified-source.v2','refs':list(VERIFIED.values())})
    views=[v for p in poses for v in p['views']]
    summary={'poses':len(poses),'views_reconstructed':len(views),'exact_reconstructions':sum(v['reconstruction']['pass'] for v in views),
             'material_components':sum(len(v['parts']) for v in views),'visible_components':sum(sum(p['visible'] for p in v['parts']) for v in views),
             'unique_psds':len({p['sha256'] for r in poses for p in r['psds']}),
             'verified_source_files':len(VERIFIED),'historical_version_entries':len(history),
             'q4_rejected_trials_preserved':46,'q3_rejected_trials_preserved':7,
             'runtime_approved_poses':0,'all_forty_finished':False,'issues':ISSUES}
    write('validation_summary.json',summary);print(json.dumps(summary,ensure_ascii=False,indent=2))


if __name__=='__main__':main()
