#!/usr/bin/env python3
"""Build explicit source/coordinate/approval records from the local frozen bytes.

Run after freeze_assets.py. Derived records never change an original asset or
upgrade a historical static result into runtime approval.
"""
from pathlib import Path
from zipfile import ZipFile
import hashlib, io, json, re, subprocess, sys
from PIL import Image, ImageChops
from freeze_assets import ROOT, RECOVERED, INCOMING, OUT, digest, write

Q4=RECOVERED/'06_Q4_Latest/Astra_Q4_B30-B39_20261111'
C00=RECOVERED/'12_loose/available_artifact_files/Astra_Costume_C00_SourceMaster_20261111'
ARCHIVES={
 'costume':RECOVERED/'05_Costume_WholeBody_Code/Astra_Costume_C00_SourceMaster_20261111.zip',
 'q1':RECOVERED/'01_Q1/Astra_UpperBody_Q1_COMPLETE_20261109.zip',
 'q2-editable':RECOVERED/'02_Q2/Astra_UpperBody_Q2_EDITABLE_PROGRESS_20261110.zip',
 'q2-final':RECOVERED/'02_Q2/Astra_B18_B19_Final_Artwork_20261110.zip',
 'q3-four':RECOVERED/'03_Q3/Astra_Q3_FourPose_Editable_20261111.zip',
 'hands':RECOVERED/'09_Hands_ArmSources/Astra_Hands_V1_20261108(2).zip',
 'arms':RECOVERED/'08_Arms/Astra_Arms_V1_Completion_Art_Editable_20261108.zip',
 'legs':RECOVERED/'10_Legs_Main/Astra_LegsFeet_COMPLETE_20261109.zip',
 'face':RECOVERED/'07_Face/Astra_Face_Assets_20261108.zip',
 'expressions':RECOVERED/'07_Face/Astra_Expressions_V2_48_20261108(1).zip',
}

def record(path):
 return {'path':str(path),'sha256':digest(path),'bytes':path.stat().st_size}

def member(key,suffix):
 p=ARCHIVES[key]
 with ZipFile(p) as z:
  matches=[n for n in z.namelist() if n.endswith('/'+suffix)]
  if len(matches)!=1: raise ValueError((key,suffix,matches))
  n=matches[0]; data=z.read(n)
 ref={'archive':str(p),'member':n,'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data)}
 return data,ref

def source_json(key,suffix):
 data,ref=member(key,suffix)
 return json.loads(data),ref

def preserve(key,suffix):
 data,ref=member(key,suffix)
 p=OUT/'evidence-snapshots'/key/suffix
 p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
 return json.loads(data),ref

def main():
 q1,q1ref=preserve('q1','metadata/merge_contract.json')
 q1pairs,q1pairsref=preserve('q1','compatibility/finite_pair_index.json')
 hands,handsref=preserve('hands','metadata/hand_anchors.json')
 arms,armsref=preserve('arms','metadata/coordinate_contract.json')
 legs,legsref=preserve('legs','metadata/canvas_contract.json')
 q3pairs,q3pairsref=preserve('q3-four','tests/static_compatibility.json')
 c00,c00ref=preserve('costume','05_metadata/C00_manifest.json')
 _,c00layersref=preserve('costume','05_metadata/C00_layer_manifest.json')
 cstates=json.loads((C00/'05_metadata/costume_action_coverage_C00_C51.json').read_text())
 q4e=json.loads((Q4/'09_evidence/final_validation_summary.json').read_text())
 prod=ROOT/'apps/desktop/src/renderer/public/characters/white-dragon.png'
 source=Q4/'00_reference/Astra_identity_master.png'
 a,b=Image.open(prod).convert('RGBA'),Image.open(source).convert('RGBA')
 pixel_equal=a.size==b.size and a.tobytes()==b.tobytes()
 crop=a.crop((0,21,903,1400))
 cimage=Image.open(C00/'01_master/C00_original_costume_master_transparent.png')
 write('canonical_identity_source.json',{
  'schema':'astra.identity.v2','identity':'User-confirmed Figure 2 white dragon; asymmetric collar hand and outward/downward opposite hand',
  'production_source':{**record(prod),'canvas_px':list(a.size),'rgba_sha256':hashlib.sha256(a.tobytes()).hexdigest()},
  'archive_source':{**record(source),'canvas_px':list(b.size),'rgba_sha256':hashlib.sha256(b.tobytes()).hexdigest()},
  'fresh_pixel_comparison':{'equal':pixel_equal,'method':'Decode RGBA and compare every channel, including transparent pixels','file_bytes_equal':prod.read_bytes()==source.read_bytes()},
  'runtime_crop':{'convention':'xywh','rect':[0,21,903,1379],'result_size':list(crop.size),'rgba_sha256':hashlib.sha256(crop.tobytes()).hexdigest(),'source_code':record(ROOT/'apps/desktop/src/renderer/src/utils/white-dragon-rig.ts')},
  'c00_derivative':{**record(C00/'01_master/C00_original_costume_master_transparent.png'),'crop_convention':'xyxy','rect':c00['canonical_crop_xyxy'],'result_size':list(cimage.size),'role':'visible material and alpha reference, not canonical whole-body replacement'},
  'frozen_policy':'Source files read-only; all future artwork is a separately named derivative. No anatomical redesign, mirror manufacture, aspect stretching, default-pose replacement or original overwrite.',
  'approved':pixel_equal,'approval_scope':'Only identification of matching original source pixels; does not approve derived motion, masks or artwork.'})

 coordinates={
  'schema':'astra.coordinates.v2','units':'image pixels, top-left origin, x screen-right, y down','anatomical_measurement_policy':'Surface proxies retain source, uncertainty and visible/estimated labels. Hidden anatomical centers remain null.',
  'spaces':[
   {'id':'figure2-source','size':[906,1400],'source':record(prod)},
   {'id':'runtime-crop','size':[903,1379],'crop_xywh':[0,21,903,1379],'to_source':[1,0,0,1,0,21]},
   {'id':'c00-crop','size':[903,1358],'crop_xyxy':[0,21,903,1379],'to_source':[1,0,0,1,0,21],'missing_bottom_runtime_rows':[1358,1379],'rescale_to_runtime_forbidden':True},
   {'id':'q1-legs-canvas','size':[1200,1800],'source_to_canvas':[1,0,0,1,147,180],'evidence':[q1ref,legsref]},
   {'id':'arm-work','size':arms['work_canvas_px'],'source_to_canvas':arms['source_to_work_matrix'],'evidence':armsref},
   {'id':'hand-local','size':[1024,1024],'wrist_registration_proxy':[512,720],'nominal_wrist_width':160,'edge_view_projected_width':112,'universal_source_transform':None,'per_variant_transform_evidence':handsref},
   {'id':'face-local','size':[1286,1223],'rigid_whole_head_transform':None,'limited_local_registration':record(INCOMING/'face-v2-review/registration.json')},
   {'id':'q4-per-pose','size':None,'uniform_transform':None,'reason':'Independently drawn views require pose-specific registration; do not resize blindly to Q1.'}
  ],
  'surface_wrist_proxies':{'source':arms['source_wrist_proxy'],'arm_work':arms['work_wrist_proxy'],'uncertainty':arms['wrist_proxy_precision_note'],'evidence':armsref},
  'true_bone_centres':{k:None for k in ['neck','pelvis','shoulder_left','shoulder_right','elbow_left','elbow_right','wrist_left','wrist_right','hip_left','hip_right','knee_left','knee_right','ankle_left','ankle_right']},
  'q4_measured_proxy_files':[record(p) for p in sorted(Q4.rglob('*.json')) if (p.name.endswith('_anchors.json') or p.name=='pose_anchors.json') and '09_evidence' not in str(p)],
  'consumer_audit':[
   {'consumer':str(ROOT/'apps/desktop/src/renderer/src/utils/white-dragon-renderer.ts'),'observed':'Uses dragonArtworkCrop and drawImage width/height, correctly produces 903x1379; no C00 load'},
   {'consumer':str(INCOMING/'show-repair-20261111/art-source/retake-heart.py'),'observed':'Original image [21:,:903], correct runtime crop; C00 whole image not resized'},
   {'consumer':str(ROOT/'output/astra-palm-performance/assemble_palm_study.py'),'observed':'Explicitly asserts C00 903x1358; local upper-body pieces keep same top origin as runtime. Does not extend the 21 missing lower rows.'},
   {'consumer':str(ROOT/'apps/desktop/src/renderer/src/utils/white-dragon-palm-performance.ts'),'observed':'Wrist 650,580 equals source wrist 650,601 minus crop top21; local replacement bounds550,470,286,212. No whole-C00 aspect fit.'}
  ],
  'finding':'Different heights are a future integration hazard, not evidence of the current body-size defect. C00 and runtime share origin and local coordinates within their overlap.',
  'validator':'coordinate_contract.py','approved':False,'approval_scope':'Coordinate conversion checks only, no joint or visual approval'}
 write('coordinate_manifest.json',coordinates)

 ownership=[]
 for component,parent,material,forbidden,evidence in [
  ('eyes/eyelids/mouth','head','local expression regions',['costume','body'],record(INCOMING/'face-v2-review/registration.json')),
  ('earring mount','ear/head','rigid mount',['hair_strand'],None),
  ('earring dangling end','earring mount','delayed pendulum',['whole hair deformation'],None),
  ('bodice/collar/embroidery','ribcage and waist','fitted fabric',['independent world drift'],c00layersref),
  ('sleeve root','upper-arm decoration/arm','fabric',['wing membrane'],None),
  ('sleeve free edge/lining','sleeve root','delayed cloth',['wrist cuff as sole owner','wing membrane'],None),
  ('wrist cuff','forearm/wrist surface','rigid ornament',['sleeve free edge'],armsref),
  ('wrist pendant','cuff mount','dangling ornament',['forearm rigid pixels'],armsref),
  ('hands','pose-specific wrist seam','drawn hand/skin',['nominal anchor without matching seam'],handsref),
  ('waist chain','two garment mounts','length-constrained chain',['uniform waist scaling'],None),
  ('waist pendant/tassel','chain solved attachment','secondary motion',['body stretching'],None),
  ('skirt waistband','pelvis','fitted fabric',['tail root'],None),
  ('front/back skirt/lining/slit/train','skirt waistband and leg contact','cloth and occlusion',['tail','foot rigid motion'],c00ref),
  ('leg ornament','thigh surface','rigid ornament plus dangling end',['skirt transform'],legsref),
  ('ankle ornament','ankle surface','ornament',['shoe heel anchor confusion'],legsref),
  ('shoe','foot','rigid shoe with distinct contact anchors',['knee-only deformation'],legsref),
  ('wing root/ribs/membrane','back/ribcage','independent dragon wing',['sleeve','wrist'],None),
  ('tail root','pelvis/sacral reference','segmented tail',['skirt/train'],None),
  ('hair roots/tips','head','separate fixed roots and delayed tips',['earring binding'],None),
 ]:
  ownership.append({'component':component,'intended_parent':parent,'response':material,'forbidden_shared_owner':forbidden,'source_evidence':evidence,'root_anchor':None,'fully_separated_and_runtime_verified':False})
 write('component_ownership.json',{'schema':'astra.component-ownership.v2','status':'Integration contract with source references; intended parent does not assert achieved separation','components':ownership,'overlap_rule':'Keep one pixel/material owner per pose; contact shadows and revealed surfaces require per-pose drawings.','approved':False})

 q4groups=[]
 for group in q4e['compatibility']['groups']:
  p=Q4/group['report']; actual=digest(p)
  q4groups.append({**group,'actual_report':record(p),'historical_digest_matches':actual==group['sha256'],'approved':False,'scope':'Historical rejected trial; preserved, not rerun or overturned'})
 write('compatibility_manifest.json',{'schema':'astra.compatibility.v2','q1_finite_static':{'reference':q1pairsref,'entries':q1pairs['entries'],'scope':'Historical nine finite static pairings only; not all expressions/poses, no continuous animation approval'},'q3_four_pose':{'reference':q3pairsref,'entries':q3pairs,'approved':False},'q4':{'historical_trial_count':q4e['compatibility']['actual_legacy_raster_trial_count'],'groups':q4groups,'newly_approved':0},'whole_library_drop_in_compatible':False,'pending_rules':['Exact left/right identity','matching wrist seam and forearm view','head-view-specific expression mask','separate sleeve and wing','source-position and scale preserved','foot-ground contact per shoe','continuity through enter/hold/release and interruption'],'approved':False})

 allfiles=json.loads((OUT/'asset_manifest.json').read_text())['files']
 allmembers=[json.loads(line) for line in (OUT/'archive_members.jsonl').read_text().splitlines()]
 def zipped_files(key,pattern):
  with ZipFile(ARCHIVES[key]) as z:
   return [n for n in z.namelist() if re.search(pattern,n)]
 versions=[]
 for key,p in ARCHIVES.items():
  versions.append({'domain':key,'preferred_source':record(p),'source_only':True,'runtime_ready':False,'approved':False})
 versions += [{'domain':'Q4','preferred_source':str(Q4),'source_files_hashed':sum(str(Q4) in f['path'] for f in allfiles),'historical_reference':record(Q4/'09_evidence/final_validation_summary.json'),'runtime_ready':False,'approved':False}, {'domain':'costume','preferred_source':str(C00),'coverage_states':52,'actual_source_master_ids':['C00'],'approved_corrective_count':sum(x.get('approved_costume_corrective') is True for x in cstates),'runtime_ready':False,'approved':False}]
 write('asset_version_map.json',{'schema':'astra.asset-version-map.v2','selection_policy':'Prefer named final/editable delivery for inspection; this is not permission to replace runtime. Preserve all other versions by SHA.','sources':versions,'all_duplicates':'content_aliases.json','all_archive_versions':'archive_manifest.json','q2_B18_B19_final_images':zipped_files('q2-final',r'/01_final_clothed/.*\.png$'),'q3_four_pose_images':zipped_files('q3-four',r'/artwork/.*_Q1_white\.png$'),'hands_existing_ids':arms['supplied_poses'],'hands_reserved_missing':arms['missing_reserved_hand_poses'],'canonical_qualified_ids':{'upperbody':'astra.upperbody:B00..B39','arms':'astra.arms:A00..A11 and package-specific combinations','hands':'astra.hands:origin_screen_left|origin_screen_right:Pxx:view','legs':'astra.legs:L00..L47','costume':'astra.costume:C00..C51'},'name_collision':'Arms packages also use B-style transition names; never resolve a bare Bxx across packages.'})

 # Individual items have four separate states. Asset presence is not progress in
 # animation implementation, tests or deployment.
 def task(id,title,asset,implementation='not_complete',test='not_run_this_turn',runtime='not_accepted',evidence=None,gap=None):
  return {'id':id,'title':title,'asset_state':asset,'implementation_state':implementation,'targeted_test_state':test,'native_runtime_state':runtime,'evidence':evidence or [],'remaining':gap,'approved':False}
 tasks=[task('0.freeze','Freeze sources/repos/versions/coordinates','inventoried','implemented','hashes_crc_and_coordinate_tests_pass','not_applicable',['freeze_summary.json','repository_snapshot.json'],'A byte freeze does not approve the drawings or runtime')]
 for i in range(40):
  q='Q'+str(i//10+1); key='q1' if i<10 else 'q2-final' if i>=18 and i<20 else 'q2-editable' if i<20 else 'q3-four' if i in (23,25,26,27) else None
  ev=[str(ARCHIVES[key])] if key else [str(Q4) if i>=30 else str(RECOVERED/'03_Q3')]
  state='frozen_static_clothed_and_structure' if i<10 else 'reused_visible_regions' if i<18 else 'independent_clothed_only' if i<20 else 'independent_four_pose_editable' if i in (23,25,26,27) else 'static_candidate' if i<30 else 'static_pose_parts_psds_storyboard'
  gap='Hidden surfaces, compatible pose-specific assembly, continuous motion and native acceptance'
  if i==23: gap+='; explicit face/gown identity review before adoption'
  tasks.append(task(f'1.B{i:02}',f'{q} upper-body B{i:02}',state,evidence=ev,gap=gap))
 for id,title,asset,gap,ev in [
  ('2.face.48','48 expressions','static_presets_present','Independent brows, hidden faces, nine-direction calibration and blink/speech blending',str(ARCHIVES['expressions'])),
  ('2.face.gaze','Eye-before-head response','partial_runtime_channels_present','Validate current original-art shape and timings, not just declared channels',str(ROOT/'apps/desktop/src/renderer/src/utils/white-dragon-original-motion.ts')),
  ('2.face.audio','Audio-timed mouth','existing_runtime','Preserve playback controller; rerun native interruption and next-turn isolation',str(ROOT/'apps/desktop/src/renderer/src')),
  ('2.hands','P00–P16 hand library','P00–P11_plus_P01_views_and_pose_specific_combinations','P12–P16 generic variants reserved/missing; full wrist/back/side integration',str(ARCHIVES['hands'])),
  ('2.arms','A00–A11 and combinations','23_primary_and_12_transition_source_drawings_reported','Shoulder-elbow-wrist hidden skin and sleeve inner surfaces; contact and continuous assembly',str(ARCHIVES['arms'])),
  ('2.legs','L00–L47','48_static_keyposes_present','Ground contact, roll, airborne phases, corrective knee shapes and garment occlusion continuity',str(ARCHIVES['legs']))]: tasks.append(task(id,title,asset,evidence=[ev],gap=gap))
 for c in cstates:
  tasks.append(task('3.'+c['pose_id'],c['name'],c['status'],evidence=[str(C00/'05_metadata/costume_action_coverage_C00_C51.json')],gap='Distinct attachments, hidden surfaces, pose-specific corrective, occlusion and continuous compatibility; planning row is not a completed asset'))
 for id,title in [('assembly','Unique whole-body composition entry'),('chains','Head-neck/ribcage/pelvis/limbs/wing/tail chain'),('contact','IK, support and hand contacts'),('occlusion','Pose-specific occlusion and correction'),('secondary','Material-specific inertia and settle')]: tasks.append(task('4.'+id,title,'existing_partial_renderer_and_static_sources',gap='Preserve current working architecture, verify ownership and integration rather than duplicate another rig'))
 for group,names in {'idle':['breath','blink','gaze','weight_shift'],'conversation':['greet','explain','point','confirm','question','listen','think'],'emotion':['shy','happy','surprise','gentle','concern','excited'],'body':['head_turn','look_back','turn','weight_transfer','arms_fold','heart'],'movement':['walk','stop','change_direction','knees_relax'],'advanced':['jump','land','dance','spread_wings','fold_wings','hover','flight']}.items():
  for name in names: tasks.append(task('5.'+group+'.'+name,name,'source_or_existing_runtime_candidate','existing_partial_or_not_implemented',gap='Independent enter/hold/release quality, no scale jumps, contact stability, voice sync and interruption; do not count keyframes as completed clips'))
 for id,title in [('electron','Existing Electron host'),('chat','Dialog and request isolation'),('memory','Persistent memory'),('voice','ASR/TTS and AudioPlaybackController'),('controller','Existing unified motion control'),('gpu','GPU fallback and release'),('speech','Real audio/time/sentence sync'),('interrupt','Stop old events; settle safely'),('rest','Return to original Figure 2 pose')]: tasks.append(task('6.'+id,title,'existing_application','preserve_then_verify',gap='Full current-build native acceptance pending; no replacement of verified control architecture'))
 for id,title in [('source','Complete source project'),('art','Original and derived artwork'),('editable','Editable materials'),('model','Running model'),('motions','Complete motion/expression delivery'),('electron','Desktop integration'),('tests','Unit/integration/compatibility tests'),('recording','Actual running recording'),('performance','Resource/performance evidence'),('gaps','Exact incomplete items')]: tasks.append(task('7.'+id,title,'partial_delivery','not_complete',gap='Only mark complete with matching implementation and evidence in the actual final build'))
 for id,title in [('isolation','Independent experiment/astra-3d-vrm worktree'),('blender','Blender character mother project'),('topology','Body topology and bones'),('mtoon','MToon materials'),('face','VRM gaze and expressions'),('dragon','Independent wings and tail'),('cloth','Gown and sleeves'),('three','Three.js model loader and animation'),('electron','Independent preview'),('acceptance','Identity/default pose/side-back/GPU acceptance')]:
  tasks.append(task('3d.'+id,title,'none' if id!='isolation' else 'worktree_exists' if (ROOT/'.runtime/astra-3d-vrm').exists() else 'pending','isolated_environment_only' if id=='isolation' else 'not_implemented',evidence=[str(ROOT/'.runtime/astra-3d-vrm')],gap='3D experiment must not block 2D; no supplied VRM/complete character model verified'))
 lab=ROOT/'.runtime/astra-3d-vrm/experiments/astra-3d-vrm'
 native=OUT.parent/'3d-preview-native/reviewed/native-status.json'
 if native.exists() and (lab/'renderer.mjs').exists():
  for row in tasks:
   if row['id'] in ['3d.three','3d.electron','3d.face','3d.dragon','3d.isolation']:
    row['implementation_state']='isolated_preview_implemented_not_model_validated'
    row['targeted_test_state']='26_checks_pass: input_rejection_transactional_ownership_wall_time_FPS; invalid_selection_native_rejected'
    row['native_runtime_state']='empty_window_WebGL2_ready; modelLoaded=false; modelApproved=false'
    row['evidence'] += [str(lab/'README.md'),str(native),str(native.with_name('native-invalid-input.json'))]
    row['remaining']='Actual Astra VRM required for identity, authored-pose preservation, head/gaze/expression, wing/tail and resource cycling validation. No 3D character created.'
 write('task_tracker.json',{'schema':'astra.execution-tracker.v2','decision_date':'2026-11-12','inventory_date':'2026-11-14','production':'existing custom WebGL2','experiment':'isolated 3D/VRM','priority':['current motion blockers','upper body','costume and integration','advanced motions and native acceptance'],'tasks':tasks,'approved_count':0,'note':'Historical results retained in evidence; this inventory does not rerun or approve them. Parent may append new native acceptance tied to exact build and asset hashes.'})
 test=subprocess.run([sys.executable,'-m','unittest','-v','test_coordinate_contract.py'],cwd=OUT,capture_output=True,text=True)
 (OUT/'coordinate-tests.txt').write_text(test.stdout+test.stderr)
 write('test_evidence_manifest.json',{'schema':'astra.test-evidence.v2','new_checks':[{'id':'source_identity_rgba','result':'pass' if pixel_equal else 'fail','scope':'Full original source pixels, not animation'}, {'id':'archive_crc_and_sha','result':'pass' if not json.loads((OUT/'freeze_summary.json').read_text())['archive_errors'] else 'fail','evidence':'freeze_summary.json','scope':'Every member of 50 distinct source archives streamed through CRC and SHA256'}, {'id':'coordinate_contract','result':'pass' if test.returncode==0 else 'fail','tests':9,'evidence':'coordinate-tests.txt','scope':'Conversions and rejected ambiguous/mismatched spaces'}, {'id':'q4_historical_evidence_hashes','result':'pass' if all(x['historical_digest_matches'] for x in q4groups) else 'fail','scope':'Preservation of seven reports containing 46 rejected trials; not a new compatibility pass'}],'historical_evidence':[{'reference':record(Q4/'09_evidence/final_validation_summary.json'),'scope':'Static PSD reconstruction and GIMP checks as reported previously; Cubism import not run'}, {'reference':q1pairsref,'scope':'Nine finite static pairings only'}, {'reference':q3pairsref,'scope':'Seven failed/not-approved legacy combinations'}], 'native_motion_acceptance_this_agent':False,'production_modified':False})
 print('contracts and tracker created',len(tasks),'tasks')

if __name__=='__main__': main()
