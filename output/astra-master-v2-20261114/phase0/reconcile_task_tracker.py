#!/usr/bin/env python3
"""Reconcile existing evidence only; never mark a rig or production deploy from fixtures."""
import hashlib,json,subprocess
from datetime import datetime,timezone
from pathlib import Path
R=Path('/home/s/Projects/astra-companion')
O=R/'output/astra-master-v2-20261114';P=O/'phase0'
def read(p):return json.loads(Path(p).read_text())
def write(p,v):Path(p).write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def ref(p,pointer=None):
 p=Path(p);v={'path':str(p),'sha256':sha(p),'bytes':p.stat().st_size}
 if pointer:v['json_pointer']=pointer
 return v
now=datetime.now(timezone.utc).isoformat(); stamp=now.replace(':','').replace('-','').split('.')[0]
tracker=P/'task_tracker.json';before=tracker.read_bytes()
snapshot=P/f'task_tracker.pre-reconciliation-{stamp}.json'
with snapshot.open('xb') as f:f.write(before)
j=json.loads(before);by={t['id']:t for t in j['tasks']}
project=read(O/'phase1/upperbody_material_project.json');summary=read(O/'phase1/validation_summary.json')
voice=read(O/'voice-qa/summary.json');library=read(O/'material-library/catalog-summary.json')
native=read(O/'material-library/evidence/run-3/result.json');palm=read(R/'.runtime/astra-v2-palm-final-native/continuous-shows.json')
three=read(O/'3d-preview-native/validation-report.json')
assert summary['exact_reconstructions']==42 and summary['runtime_approved_poses']==0
assert native['ok'] and not native['realBackend'] and not native['realAudio']
assert palm['ok'] and len(palm['takes'])==5
assert all(voice['checks'].values()) and voice['media_segments']==4
assert not three['modelApproved'] and three['unit_tests']['passed']==26
commits={k:subprocess.check_output(['git','-C',str(R/'apps/desktop'),'rev-parse',k],text=True).strip() for k in ['b611dcd','d2dd2dd']}
def extend(t,paths):
 ev=t.setdefault('evidence',[])
 for p in paths:
  s=str(p)
  if s not in ev:ev.append(s)
def add(id,title,scope,evidence,result,**extra):
 assert id not in by,id
 t={'id':id,'title':title,'scope':scope,'asset_state':'evidence_recorded',
 'implementation_state':'implemented','targeted_test_state':'passed_for_named_scope',
 'native_runtime_state':'not_applicable','production_deployment_state':'not_part_of_this_scope',
 'approved':True,'approved_scope':scope,'evidence':[str(p) for p in evidence],
 'result':result,'remaining':'No further work within this narrowly stated scope; parent feature/model acceptance remains separate.',**extra}
 j['tasks'].append(t);by[id]=t
freeze=by['0.freeze'];freeze.update(approved=True,approved_scope='Actual source-file, archive-member and coordinate-contract freeze only',
 asset_state='frozen_with_sha256_and_archive_crc',implementation_state='complete_for_inventory_scope',
 targeted_test_state='5843 disk files; 50 distinct ZIP contents; 10973 streamed members; zero archive errors; 9 coordinate checks passed',
 remaining='Future derivative revisions need new hashes; no artwork, rig or animation approval is implied.')
extend(freeze,[P/'asset_manifest.json',P/'archive_manifest.json',P/'archive_members.jsonl',P/'canonical_identity_source.json',P/'coordinate_manifest.json',P/'coordinate-tests.txt'])
for i,p in enumerate(project['poses']):
 t=by['1.'+p['pose']];t['asset_state']=p['status'];t['implementation_state']='indexed_with_source_and_PSD_references_not_complete_art_or_rig'
 t['targeted_test_state']=f"{len(p['views'])} same-view visible-RGBA reconstruction(s) passed" if p['views'] else 'No verified component reconstruction view available'
 t['remaining']=p['remaining'];t['anatomical_anchors']=p['anatomical_anchors'];t['approved']=False
 t['material_project_pointer']='/poses/'+str(i);extend(t,[O/'phase1/upperbody_material_project.json',O/'phase1/validation_summary.json'])
add('1.material_index','统一上半身可编辑材料来源索引','40 pose records and source/PSD indexing; not 40 finished art projects',
 [O/'phase1/upperbody_material_project.json',O/'phase1/verified_source_refs.json',O/'phase1/historical_asset_versions.json'],
 {'pose_records':40,'source_files_rehashed_at_build':698,'unique_PSD_headers_and_SHA_checked':40,'historical_version_entries':2656})
add('1.static_reconstruction','42 视图可见材料重组','Exact ordered reconstruction of delivered same-pose static views only',
 [O/'phase1/validation_summary.json',O/'phase1/build.log'],{'views':42,'poses_with_views':32,'components':479,'visible_components':449,'changed_visible_RGBA_pixels':0})
add('1.compatibility_gate','兼容与实时来源门禁','Implementation rejects incompatible selection and freshly rehashes selected source/target/parts/metadata/PSD before CLI approval',
 [O/'phase1/check_material_selection.py',O/'phase1/material_gate.py',O/'phase1/fresh_sources.py',O/'phase1/gate-tests-fresh.txt',O/'phase1/B10-fresh-check.json'],
 {'tests':28,'real_tempfile_byte_mutations_rejected':True,'B10_selected_sources_checked':20,'B10_checked_at':read(O/'phase1/B10-fresh-check.json')['checked_at'],'animation_allowed':False})
add('1.rejected_evidence','历史失败与结构缺口保留','Preserve rejection decisions and actual Q2 structure status',
 [O/'phase1/compatibility_trials.json',O/'phase1/q2_structure_gap_evidence.json'],{'Q3_rejections':7,'Q4_rejections':46,'Q2_independent_ten_pose_structure_verified':False})
add('6.material_library','角色素材库实现与隔离窗口验证','Indexed browsing, safe source preview/export and existing palm action dispatch; not new animation or 48 live expressions',
 [O/'material-library/handoff.json',O/'material-library/catalog-summary.json',O/'material-library/evidence/run-3/result.json',O/'material-library/HANDOFF.txt'],
 {**library,'source_commit':commits['b611dcd'],'combined_desktop_commit':commits['d2dd2dd'],'commit_repository':str(R/'apps/desktop')},
 native_runtime_state='passed_isolated_native_Electron_actual_assets_fixture_Core_and_WebSocket',production_deployment_state='source_integrated_not_deployed_to_user_runtime',
 remaining='Root must deploy exact combined build and verify actual user entry. No live face-expression compatibility is claimed.')
add('6.audio_fixture_acceptance','真实本地 WAV 播放与中断验证','Existing AudioPlaybackController with four real Piper WAV segments in isolated native UI; fixture Core/WebSocket only',
 [O/'voice-qa/summary.json',O/'voice-qa/evidence/run-3/result.json',O/'voice-qa/evidence/run-3/voice-clock-stop.webm'],
 {'checks':voice['checks'],'media_segments':4,'clock':voice['clock'],'stop_to_next_request_ms':voice['stop_to_next_request_ms'],'warnings':voice['layout_warnings']},
 native_runtime_state='passed_isolated_real_media_playback_not_Gemma_ASR_microphone_or_audible_speaker',production_deployment_state='not_deployed_to_user_runtime',
 remaining='Production build and actual user backend/microphone/audible output are not accepted by this fixture run.')
for id in ['2.face.audio','6.voice','6.speech','6.interrupt','6.controller']:
 t=by[id];t['implementation_state']='existing_runtime_preserved_and_targeted_isolated_validation_passed';t['targeted_test_state']='See separate 6.audio_fixture_acceptance and stage regression evidence';t['native_runtime_state']='isolated_actual_PCM_pass; user_backend_microphone_and_speaker_not_verified';t['production_deployment_state']='pending_root_deploy';extend(t,[O/'voice-qa/summary.json',O/'runtime-regression.tap',O/'renderer-regression.tap'])
add('5.explain_palm_isolated','单侧托掌修复的隔离原生验收','Current no-paper aperture palm animation, three real Stop clicks and queued next action in extra-large native QA window',
 [R/'.runtime/astra-v2-palm-final-native/continuous-shows.json',O/'native-palm-final.log',O/'palm-heart-regression.tap',R/'output/astra-cubism-production/heart-polish-20261112/palm-source/no-paper-static-20261114/pixel-checks.json'],
 {'takes':5,'variant':palm['initial']['variant'],'configured_size':palm['configuredPetSize'],'build_sha256':palm['buildSha256'],'original_sha256':palm['originalSha256'],'clip_paths':[str(R/'.runtime/astra-v2-palm-final-native'/x['path']) for x in palm['takes']]},
 native_runtime_state='passed_isolated_native_window_without_audio_or_user_backend',production_deployment_state='not_deployed_to_user_runtime',
 remaining='Exact combined build still needs root deployment and user desktop acceptance; not all explanatory poses are approved.')
explain=by['5.conversation.explain'];explain.update(implementation_state='palm_explain_corrected_in_stage; other_explanation_variants_not_complete',targeted_test_state='palm_targeted_and_isolated_native_pass',native_runtime_state='5_isolated_takes_pass; user_runtime_not_deployed',production_deployment_state='pending_root_deploy');extend(explain,[R/'.runtime/astra-v2-palm-final-native/continuous-shows.json'])
heart=by['5.body.heart'];heart.update(asset_state='registered_atlas_and_new_cuff_candidates; final_artwork_not_accepted',implementation_state='player_stop_queue_resource_isolation_tested; artwork_in_repair',targeted_test_state='runtime_checks_pass_not_visual_approval',native_runtime_state='R3_isolated_capture_exists; final_cuff_and_neighbor_art_not_accepted',production_deployment_state='not_deployed_to_user_runtime',remaining=['Complete matching cuff/hand foreground and sleeve backing in adjacent drawings.','Remove remaining endpoint paper islands without cutting moving skin.','Repack exact approved candidate, then repeat size/alpha/Stop/queued-action/voice checks on combined build.']);extend(heart,[O/'execution_checkpoint.json',O/'heart-pack-r3/pack-report.json',R/'.runtime/astra-v2-heart-r3-native/continuous-shows.json'])
for id in ['4.assembly','4.chains','4.contact','4.occlusion','4.secondary']:
 by[id]['remaining_scope_guard']='Existing local animation fixes are not full-body assembly, hidden-surface or all-pose contact acceptance.'
# Keep broad art/action/cloth tasks unapproved; a library preview cannot promote them.
for t in j['tasks']:
 if t['id'].startswith(('2.','3.C','4.')):t['approved']=False
 if t['id'].startswith('5.') and t['id']!='5.explain_palm_isolated':t['approved']=False
by['3d.isolation'].update(approved=True,approved_scope='Separate worktree, dependencies, local-only profile and no production IPC/bundle inclusion',production_deployment_state='intentionally_not_production')
add('3d.viewer_infrastructure','独立 VRM 预览器实现','Local embedded-only VRM input guard, transactional scene ownership, true wall-time FPS, empty-window WebGL2 and invalid-file rejection',
 [O/'3d-preview-native/validation-report.json',O/'3d-preview-native/unit-tests.txt'],
 {'commit':three['commit'],'tests':26,'native_empty_state':True,'model_loaded':False,'model_approved':False,'source_pose_preserved':None},
 native_runtime_state='empty_viewer_and_invalid_input_pass; actual_model_animation_unverified',production_deployment_state='intentionally_isolated_not_in_2D_bundle',
 remaining='A real Astra .blend/VRM, authoring and actual model tests do not exist yet; model tasks remain unapproved.')
for id in ['3d.blender','3d.topology','3d.mtoon','3d.face','3d.dragon','3d.cloth','3d.three','3d.electron','3d.acceptance']:
 by[id]['approved']=False;by[id]['model_approved']=False;by[id]['model_loaded']=False;extend(by[id],[O/'3d-preview-native/validation-report.json'])
for id in ['6.electron','6.chat','6.memory','6.gpu','6.rest']:
 by[id]['production_deployment_state']='pending_root_deploy_and_actual_user_runtime_verification'
for id in ['7.tests','7.recording','7.performance']:
 by[id]['implementation_state']='partial_scoped_evidence_available_not_final_all-feature_acceptance';extend(by[id],[O/'combined-regression-v2.tap',O/'voice-qa/summary.json',R/'.runtime/astra-v2-final-cadence/cadence/summary.json'])
by['7.gaps'].update(approved=True,approved_scope='Current known incomplete tasks explicitly retained by ID with evidence and dependencies',implementation_state='machine_readable_gap_inventory_complete_for_current_known_scope',targeted_test_state='tracker integrity and no broad art/model promotion checked',native_runtime_state='not_applicable');extend(by['7.gaps'],[O/'remaining-work.json'])
j.update(updated_at=now,revision='evidence-reconciliation-20261114',original_snapshot={'path':str(snapshot),'sha256':hashlib.sha256(before).hexdigest()},
 approval_policy='approved applies only to the exact named scope. Counts are not project completion percentages. Source integration is distinct from production runtime deployment.',
 note='Actual freezes, static reconstruction, guard implementation and isolated QA are approved separately. All B00-B39, C00-C51, full-body, complete action and real 3D-model acceptance remain unapproved.',
 production_deployment_state='pending_root_deploy',overall_plan_approved=False,approved_count=sum(t['approved'] for t in j['tasks']),task_count=len(j['tasks']))
write(tracker,j)
# Evidence-backed prioritized blockers. Per-pose and per-C detail is referenced, not collapsed into claimed assets.
def item(id,priority,tasks,gap,evidence,acceptance,dependencies=()):return {'id':id,'priority':priority,'task_ids':tasks,'status':'remaining','approved':False,'gap':gap,'evidence':[ref(p) for p in evidence],'acceptance_needed':acceptance,'depends_on':list(dependencies)}
remaining=[
 item('heart-final-art',0,['5.body.heart','4.occlusion'],'Cuff/hand foreground and sleeve backing candidates are still under final art repair; R3 native cadence does not approve them.',[O/'execution_checkpoint.json',O/'heart-pack-r3/pack-report.json',R/'.runtime/astra-v2-heart-r3-native/continuous-shows.json'],['One unambiguous hand/wrist foreground per frame','No sleeve over skin or static white paper islands','Identity/size/contact continuity at full pet size','Record exact final source and packed atlas hashes']),
 item('production-release',0,['6.electron','6.chat','6.memory','6.voice','6.rest','7.electron'],'Palm and library changes are verified in isolated windows; combined source integration has not been marked as user production deployment.',[O/'material-library/handoff.json',O/'voice-qa/summary.json',R/'.runtime/astra-v2-palm-final-native/continuous-shows.json'],['Deploy exact reviewed build without clearing user data','Verify user desktop entry and Figure 2/extra-large preference','Actual chat/memory/voice/tool confirmations remain intact','Actual user backend/ASR/microphone/audible speaker not substituted by fixtures'],['heart-final-art']),
 item('q2-independent-structures',1,[f'1.B{i:02}' for i in range(10,20)],'No complete independent ten-pose basic-clothing structure set is verified. B18/B19 final gowns exist but material PSD, measured registration and hidden surfaces remain absent.',[O/'phase1/q2_structure_gap_evidence.json',O/'phase1/upperbody_material_project.json'],['Keep B18/B19 genuine final gowns','Build missing pose-matched structure and shoulder/axilla/back views','Measure interfaces; unknown anatomical centers remain null','No board crops or color overlays promoted to structure']),
 item('q3-identity-and-contact',1,[f'1.B{i:02}' for i in range(20,30)],'Latest B23/B25/B26/B27 editable sources retained; B23 identity review and B21/B22/B28/B29 contact/occlusion plus remaining independent structure/material splits are incomplete.',[O/'phase1/upperbody_material_project.json',O/'phase1/compatibility_trials.json'],['Keep four newer editable poses','Repair actual contact boundaries and hidden surfaces','Preserve seven historical rejected combinations','Do not treat contain-fit registration as anatomical alignment']),
 item('q1-q4-deformable-materials',1,[f'1.B{i:02}' for i in list(range(10))+list(range(30,40))], 'Exact static reconstruction exists, but shared articulated body/gown surfaces, hidden seams and deformable ownership across views remain unverified.',[O/'phase1/validation_summary.json',O/'phase1/upperbody_material_project.json',O/'phase1/compatibility_trials.json'],['Preserve Q1 source/PSD and Q4 20 PSD references','Repair pose-specific shoulder/axilla/wrist/sleeve/wing-root seams','Validate actual material transitions with 46 legacy Q4 failures retained','Run fresh selection hash checks on each selected view']),
 item('face-hand-arm-leg-runtime',2,['2.face.48','2.face.gaze','2.face.audio','2.hands','2.arms','2.legs'],'48 faces, hand/arm combinations and 48 legs are static-source deliveries; independent hidden parts, flip views, articulated contacts, and continuous voice/blink-compatible combinations are incomplete.',[P/'component_ownership.json',P/'compatibility_manifest.json',O/'material-library/catalog-summary.json'],['48 previews do not become 48 live expressions','Verify view-specific wrist/shoulder/elbow and hip/knee/ankle/foot interfaces','Eye/iris/lid/brow/mouth ownership and voice/blink precedence tested','Preserve planted shoes and anatomical knee contours']),
 item('costume-C00-C51',2,[f'3.C{i:02}' for i in range(52)],'C00 source master exists; the remaining C states are references or plans, not 51 accepted costume-correction assets.',[P/'asset_version_map.json',P/'component_ownership.json',P/'task_tracker.json'],['Record each state’s real source, attachment, hidden side, occlusion and compatible action','Independent sleeve/wing and tail/skirt ownership','Chain length and material-specific inertia','No planned state registered as completed art']),
 item('whole-body-and-complete-actions',3,['4.assembly','4.chains','4.contact','4.occlusion','4.secondary']+[t['id'] for t in j['tasks'] if t['id'].startswith('5.') and not t['approved']], 'Local working clips are not a complete unified, compatible full-body performance system. Broad actions and advanced flight/dance remain unapproved.',[P/'compatibility_manifest.json',O/'phase1/compatibility_trials.json',O/'execution_checkpoint.json'],['Unique composition entry with explicit measured ownership','Complete enter/accent/hold/release/interruption for each action','Support and flight stages with actual garment/wing/tail corrections','All movements viewed at actual extra-large pet size'],['q2-independent-structures','q3-identity-and-contact','q1-q4-deformable-materials','face-hand-arm-leg-runtime','costume-C00-C51']),
 item('final-runtime-and-delivery',4,[t['id'] for t in j['tasks'] if t['id'].startswith('7.') and not t['approved']], 'Current tests and recordings cover isolated subsets only, not the entire V2 final delivery.',[O/'combined-regression-v2.tap',O/'voice-qa/summary.json',R/'.runtime/astra-v2-final-cadence/cadence/summary.json'],['Complete editable/source/runtime package','Exact final build/media/source hashes','Real production chat, stop, voice and persistence checks','Measured resource report on final approved assets','Keep actual failures and incomplete items'],['production-release','whole-body-and-complete-actions']),
 item('independent-3d-model',5,[t['id'] for t in j['tasks'] if t['id'].startswith('3d.') and not t['approved']], 'Only the isolated viewer exists. No authored Astra Blender topology/rig/MToon/VRM or true model acceptance exists.',[O/'3d-preview-native/validation-report.json'],['Author actual Figure 2 Astra character, preserve showcase stance','Verified front/side/back, cloth, wing/tail bones and expression/gaze','Load actual VRM; compare imported/default pose','Real-model disposal and resource/animation checks','Must not block or change 2D production'])]
write(O/'remaining-work.json',{'schema':'astra.remaining-work.v2','updated_at':now,'overall_plan_approved':False,'production_deployed':False,'priority_order':'0 current blockers/release; 1 upper-body; 2 components/clothes; 3 integration/actions; 4 final acceptance; 5 independent nonblocking 3D','items':remaining,'per_pose_details':ref(O/'phase1/upperbody_material_project.json'), 'per_task_details':ref(tracker),'completed_scopes':[t['id'] for t in j['tasks'] if t['approved']]})
assert len({t['id'] for t in j['tasks']})==len(j['tasks'])
assert all(not by[f'1.B{i:02}']['approved'] for i in range(40))
assert all(not by[f'3.C{i:02}']['approved'] for i in range(52))
assert not by['5.body.heart']['approved'] and not by['3d.acceptance']['approved']
assert not j['overall_plan_approved'] and not read(O/'remaining-work.json')['production_deployed']
log={'schema':'astra.tracker-reconciliation.v2','at':now,'snapshot':ref(snapshot),'tracker':ref(tracker),'remaining_work':ref(O/'remaining-work.json'),
 'completed_scopes':[t['id'] for t in j['tasks'] if t['approved']],'task_count':len(j['tasks']), 'checks':{'unique_task_ids':True,'all_40_B_pose_approvals_false':True,'all_52_C_state_approvals_false':True,'real_3D_model_approval_false':True,'production_deployment_not_claimed':True,'snapshot_bytes_unchanged':snapshot.read_bytes()==before},
 'scope':'Evidence reconciliation only. No production/stage/source art/userData changed. Source test artifacts were read, not rerun.'}
write(P/'tracker_reconciliation.json',log)
print(json.dumps({'tasks':len(j['tasks']),'scopes_approved':j['approved_count'],'snapshot':str(snapshot),'remaining_items':len(remaining),'checks':log['checks']},ensure_ascii=False))
