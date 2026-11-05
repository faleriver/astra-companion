import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) { assert.ok(name in dependencies, name); return dependencies[name]; }, ...globals });
  return exports;
}
const appearance = load('../src/renderer/WebSDK/src/companionappearance.ts');
function rig(ids = ['ParamCheek','ParamEyeLSmile','ParamEyeRSmile','ParamMouthUp','ParamA','ParamEyeLOpen']) {
  const writes=[];
  return { writes, getParameterCount:()=>ids.length,
    getParameterId:index=>({getString:()=>({s:ids[index]})}),
    getParameterIndex(){ throw new Error('Must not synthesize absent rig parameters'); },
    addParameterValueByIndex(index,value){writes.push([ids[index],value]);} };
}
const plain=value=>JSON.parse(JSON.stringify(value));

test('the new appearance defaults to White Dragon and preserves only validated local choices', () => {
  let saved = 'unrecognized-model'; let writes = 0;
  const storage = { getItem: () => saved, setItem(key, value) {
    assert.equal(key, 'astra.character-model.v1');
    saved = value; writes++;
  } };
  const open = () => load('../src/renderer/src/utils/character-model.ts', {}, { localStorage: storage }).characterModelPreferences;
  const preference = open();
  const first = preference.getSnapshot();
  assert.equal(first.model, 'white-dragon');
  let notifications = 0;
  const unsubscribe = preference.subscribe(() => notifications++);
  preference.setModel('unsafe');
  assert.equal(preference.getSnapshot(), first);
  preference.setModel('mao');
  assert.equal(open().getSnapshot().model, 'mao');
  preference.setModel('mao');
  assert.equal(writes, 1);
  assert.equal(notifications, 1);
  unsubscribe();
  preference.setModel('white-dragon');
  assert.equal(open().getSnapshot().model, 'white-dragon');
  assert.equal(notifications, 1);
  assert.ok(preference.getSnapshot().revision > first.revision);
});

test('appearance presets are small static facial offsets without blink, pupil, or phoneme ownership', () => {
  for(const style of ['soft','bright','original']) {
    const offsets=appearance.appearanceOffsets(style);
    assert.deepEqual(Object.keys(offsets).sort(),['cheek','eyeSmile','mouthCorner']);
    assert.ok(Object.values(offsets).every(value=>Number.isFinite(value)&&value>=0&&value<=.23));
  }
  assert.deepEqual(plain(appearance.appearanceOffsets('original')),{cheek:0,eyeSmile:0,mouthCorner:0});
  assert.deepEqual(plain(appearance.appearanceOffsets('arbitrary')),{cheek:0,eyeSmile:0,mouthCorner:0});
});

test('the rig receives only available smile parameters and never creates virtual parameters or mouth opening', () => {
  const model=rig();const controller=new appearance.CompanionAppearanceController();
  for(let i=0;i<120;i++)controller.apply(model,1/30,'soft',false,'mao_pro.moc3');
  assert.equal(model.writes.length,480);
  assert.deepEqual([...new Set(model.writes.map(([id])=>id))],['ParamCheek','ParamEyeLSmile','ParamEyeRSmile','ParamMouthUp']);
  assert.ok(model.writes.slice(-4).every(([,value])=>value>0&&value<.15));
});

test('explicit emotions receive zero appearance writes immediately, then restoration fades in', () => {
  const model=rig();const controller=new appearance.CompanionAppearanceController();
  for(let i=0;i<60;i++)controller.apply(model,1/30,'bright',false,'mao_pro.moc3');
  const before=model.writes.length;
  assert.equal(controller.apply(model,1/30,'bright',true,'mao_pro.moc3'),0);assert.equal(model.writes.length,before);
  controller.apply(model,1/30,'bright',false,'mao_pro.moc3');
  assert.ok(model.writes.slice(-4).every(([,value])=>value>0&&value<.04));
});

test('returning to original settles without changing saved baseline or retaining visible enhancement', () => {
  const model=rig();const controller=new appearance.CompanionAppearanceController();
  for(let i=0;i<90;i++)controller.apply(model,1/30,'soft',false,'mao_pro.moc3');
  model.writes.length=0;
  for(let i=0;i<150;i++)controller.apply(model,1/30,'original',false,'mao_pro.moc3');
  model.writes.length=0;assert.equal(controller.apply(model,1/30,'original',false,'mao_pro.moc3'),0);assert.equal(model.writes.length,0);
});

test('unknown and partial rigs degrade safely using only existing parameter IDs', () => {
  const controller=new appearance.CompanionAppearanceController();const unknown=rig(['ParamA','ParamEyeLOpen']);
  assert.equal(controller.apply(unknown,.1,'soft',false,'mao_pro.moc3'),0);assert.equal(unknown.writes.length,0);
  const partial=rig(['ParamCheek']);assert.equal(controller.apply(partial,.1,'soft',false,'mao_pro.moc3'),1);
  assert.equal(partial.writes[0][0],'ParamCheek');
  assert.equal(controller.apply({addParameterValueByIndex(){throw new Error('Must not write malformed model');}},.1,'soft',false,'mao_pro.moc3'),0);
});

test('nonfinite or delayed frames cannot introduce NaN or a large appearance jump', () => {
  const a=new appearance.CompanionAppearanceController(),b=new appearance.CompanionAppearanceController();const x=rig(),y=rig();
  assert.equal(a.apply(x,NaN,'soft',false,'mao_pro.moc3'),0);assert.equal(a.apply(x,-1,'soft',false,'mao_pro.moc3'),0);
  a.apply(x,1000,'soft',false,'mao_pro.moc3');b.apply(y,.1,'soft',false,'mao_pro.moc3');assert.deepEqual(x.writes,y.writes);
});

test('preferences validate saved values and persist only the chosen visual enum', () => {
  const writes=[],updates=[];
  const {characterAppearancePreferences:p}=load('../src/renderer/src/utils/character-appearance.ts',{
    '../../WebSDK/src/companionappearance':{companionAppearanceRuntime:{setStyle:value=>updates.push(value)}}
  },{localStorage:{getItem:()=>'{private-invalid}',setItem:(...args)=>writes.push(args)}});
  assert.deepEqual(plain(p.getSnapshot()),{style:'soft'});
  let changes=0;const unsubscribe=p.subscribe(()=>changes++);
  p.setStyle('bright');p.setStyle('original');p.setStyle('root');unsubscribe();
  assert.equal(changes,2);assert.deepEqual(plain(p.getSnapshot()),{style:'original'});
  assert.deepEqual(writes,[['astra.character-appearance.v1','bright'],['astra.character-appearance.v1','original']]);
  assert.deepEqual(updates,['soft','bright','original']);
});


test('only the reviewed mao_pro identity can enable facial adjustments', () => {
  for (const identity of ['mao_pro', 'mao_pro.moc3', 'http://127.0.0.1:12393/live2d-models/mao_pro/runtime/mao_pro.model3.json?rev=1']) assert.equal(appearance.supportsCompanionAppearance(identity), true);
  for (const identity of [undefined, null, 4, '', 'other.model3.json', 'mao_pro.moc3.exe']) {
    assert.equal(appearance.supportsCompanionAppearance(identity), false);
    const model=rig();
    assert.equal(new appearance.CompanionAppearanceController().apply(model,.1,'soft',false,identity),0);
    assert.equal(model.writes.length,0);
  }
});

test('the authored mao model binds real lips separately from every adjusted parameter', () => {
  const model = JSON.parse(readFileSync(new URL('../../../upstream/Open-LLM-VTuber/live2d-models/mao_pro/runtime/mao_pro.model3.json', import.meta.url), 'utf8'));
  assert.equal(model.FileReferences.Moc, 'mao_pro.moc3');
  assert.deepEqual(model.Groups.find(group=>group.Name==='LipSync').Ids,['ParamA']);
  const expression = JSON.parse(readFileSync(new URL('../../../upstream/Open-LLM-VTuber/live2d-models/mao_pro/runtime/expressions/exp_01.exp3.json', import.meta.url), 'utf8'));
  const ids = new Set(expression.Parameters.map(parameter=>parameter.Id));
  for (const id of ['ParamCheek','ParamEyeLSmile','ParamEyeRSmile','ParamMouthUp']) assert.ok(ids.has(id));
});

test('real model expression selection suspends appearance until default reset, ahead of expressions and WAV lips', () => {
  const source=readFileSync(new URL('../src/renderer/WebSDK/src/lappmodel.ts',import.meta.url),'utf8');
  const exports={};
  const motion=load('../src/renderer/WebSDK/src/companionmotion.ts');
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(code+';exports.LoadStep=LoadStep;',{exports,require(name){
    return ({'@framework/model/cubismusermodel':{CubismUserModel:class{}},'./companionappearance':appearance,'./companionmotion':motion,
      './lapppal':{LAppPal:{getDeltaTime:()=>1/30}},'./lappdefine':{PriorityForce:3}})[name]||{};
  }});
  const model=Object.create(exports.LAppModel.prototype), order=[], values={};
  const ids=['ParamCheek','ParamEyeLSmile','ParamEyeRSmile','ParamMouthUp'];
  Object.assign(model,{_state:exports.LoadStep.CompleteSetup,_userTimeSeconds:0,_companionIdleActive:true,
    _companionAppearance:new appearance.CompanionAppearanceController(),_companionExpressionActive:false,
    _companionMotion:new motion.CompanionMotionController(),_companionPreviewRevision:motion.companionMotionRuntime.getPreviewRevision(),
    _companionCancelRevision:motion.companionMotionRuntime.getCancelRevision(),
    _modelSetting:{getModelFileName:()=>'mao_pro.moc3',getExpressionName:()=>'exp_01'},
    _dragManager:{update(){},getX:()=>0,getY:()=>0},_motionManager:{isFinished:()=>false,updateMotion:()=>true},
    _model:{getParameterCount:()=>ids.length,getParameterId:index=>ids[index],addParameterValueByIndex(index,value){values[ids[index]]+=value;order.push('appearance');},
      loadParameters(){for(const id of ids)values[id]=0;values.ParamA=0;},saveParameters(){order.push('save');},addParameterValueById(id,value,weight=1){values[id]=(values[id]||0)+value*weight;},update(){order.push('render');}},
    _expressions:{getValue:()=>({})},_expressionManager:{startMotionPriority(){},updateMotion(){order.push('expression');}},
    _eyeBlink:{updateParameters(){order.push('blink');}},_physics:{evaluate(){order.push('physics');}},
    _lipsync:true,_wavFileHandler:{update(){order.push('wav');},getRms:()=>.2},_lipSyncIds:{getSize:()=>1,at:()=>'ParamA'}});
  appearance.companionAppearanceRuntime.setStyle('soft');model.setExpression('exp_01');model.update();
  assert.ok(values.ParamCheek>0);assert.ok(order.indexOf('save')<order.indexOf('appearance'));
  assert.ok(order.indexOf('blink')<order.indexOf('appearance'));assert.ok(order.indexOf('appearance')<order.indexOf('expression'));
  assert.ok(order.indexOf('expression')<order.indexOf('wav'));assert.ok(values.ParamA>0);
  model.setExpression('exp_04');order.length=0;model.update();assert.equal(values.ParamCheek,0);assert.ok(!order.includes('appearance'));
  model.setExpression('exp_01');model.update();assert.ok(values.ParamCheek>0);assert.ok(values.ParamA>0);
});
