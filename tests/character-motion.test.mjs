import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies = {}, globals = {}, append = '') {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code + append, { exports, require: name => dependencies[name] || {},
    console, TextEncoder, TextDecoder, ...globals });
  return exports;
}
const modulePath = '../src/renderer/WebSDK/src/companionmotion.ts';
const motion = load(modulePath);
const natural = {mode:'natural',reducedMotion:false,focus:'rest',activity:'idle'};
const quiet = {...natural,mode:'quiet'};
const plain = value => JSON.parse(JSON.stringify(value));
function advance(controller, seconds, profile = natural, hz = 30) {
  let result; for (let n = 0; n < Math.round(seconds * hz); n++) result = controller.sample(1 / hz, profile); return result;
}
const maxAbs = pose => Math.max(...Object.values(pose).map(Math.abs));

test('natural offsets stay bounded over long playback, pointer extremes and state transitions', () => {
  const controller = new motion.CompanionMotionController();
  for (let n = 0; n < 3600; n++) {
    controller.point(n % 2 ? 100 : -100, n % 3 ? -100 : 100);
    if (n % 100 === 0) controller.tap(natural);
    const pose = controller.sample(1 / 30, {...natural,activity:['idle','thinking','listening','speaking'][Math.floor(n / 120) % 4]});
    assert.ok(Object.values(pose).every(Number.isFinite));
    assert.ok(Math.abs(pose.angleX) < 6 && Math.abs(pose.angleY) < 7 && Math.abs(pose.angleZ) < 3.1);
    assert.ok(Math.abs(pose.bodyX) < 1 && Math.abs(pose.eyeX) < .51 && Math.abs(pose.eyeY) < .43);
    assert.ok(pose.breath >= 0 && pose.breath <= .4);
  }
});

test('quiet, focus and reduced-motion are actual amplitude controls, not display-only labels', () => {
  const a = new motion.CompanionMotionController(), b = new motion.CompanionMotionController(), c = new motion.CompanionMotionController();
  const normal = advance(a, 2), low = advance(b, 2, quiet), work = advance(c, 2, {...natural,focus:'work'});
  for (const key of Object.keys(normal)) {assert.ok(Math.abs(low[key] - normal[key] * .24) < 1e-10);assert.ok(Math.abs(work[key] - normal[key] * .3) < 1e-10);}
  const reduced = new motion.CompanionMotionController(); reduced.point(1,1);
  assert.equal(reduced.tap({...natural,reducedMotion:true}), false);
  assert.equal(maxAbs(advance(reduced,3,{...natural,reducedMotion:true})),0);
});

test('off mode eases existing movement to neutral and does not replay latent taps', () => {
  const controller = new motion.CompanionMotionController(); controller.point(1,1); controller.tap(natural);
  const active = advance(controller,.25); const first = controller.sample(1 / 30,{...natural,mode:'off'});
  assert.ok(maxAbs(first)>0 && maxAbs(first)<maxAbs(active));
  assert.equal(controller.tap({...natural,mode:'off'}),false);
  assert.ok(maxAbs(advance(controller,3,{...natural,mode:'off'}))<1e-6);
});

test('pointer tracking eases in, returns to centre on leave, and expires if a leave event is lost', () => {
  const controller = new motion.CompanionMotionController(); controller.point(1,1);
  const first=controller.sample(1/30,natural);assert.ok(first.eyeX>0 && first.eyeX<.05);
  const active=advance(controller,1);assert.ok(active.eyeX>.35);
  controller.releasePointer();assert.ok(advance(controller,2).eyeX<.003);
  controller.point(1,1);advance(controller,1);assert.ok(advance(controller,4).eyeX<.003);
});

test('a tap has one bounded acknowledgement, cooldown, and a complete return', () => {
  const controller = new motion.CompanionMotionController(), idle = new motion.CompanionMotionController();
  assert.equal(controller.tap(natural),true); assert.equal(controller.tap(natural),false);
  const tapped=advance(controller,.4), base=advance(idle,.4);assert.ok(tapped.angleY<base.angleY-.8);
  const settled=advance(controller,3), settledBase=advance(idle,3);assert.ok(Math.abs(settled.angleY-settledBase.angleY)<1e-5);
  assert.equal(controller.tap(natural),true);
});

test('pose progression remains similar at the existing work/rest frame rates', () => {
  const a=new motion.CompanionMotionController(), b=new motion.CompanionMotionController();a.point(.6,.4);b.point(.6,.4);
  const x=advance(a,1,natural,15), y=advance(b,1,natural,30);
  for(const key of Object.keys(x))assert.ok(Math.abs(x[key]-y[key])<.05, key);
});

test('invalid or resume-sized time steps cannot produce a large pose jump or NaN', () => {
  const a=new motion.CompanionMotionController(), b=new motion.CompanionMotionController();
  assert.deepEqual(plain(a.sample(NaN,natural)),plain(a.sample(-1,natural)));
  assert.deepEqual(plain(a.sample(1000,natural)),plain(b.sample(.1,natural)));
  a.point(NaN,Infinity);assert.ok(Object.values(a.sample(1/30,natural)).every(Number.isFinite));
});

test('activity derives from real playback metadata, not the combined thinking-speaking label', () => {
  assert.equal(motion.characterActivity({recording:false,audioPlaying:false,phase:'thinking'}),'thinking');
  assert.equal(motion.characterActivity({recording:false,audioPlaying:false,phase:'answering'}),'thinking');
  assert.equal(motion.characterActivity({recording:false,audioPlaying:true,phase:'completed'}),'speaking');
  assert.equal(motion.characterActivity({recording:true,audioPlaying:false}),'listening');
  assert.equal(motion.characterActivity({recording:false,audioPlaying:false,phase:'waiting_approval'}),'idle');
  assert.equal(motion.characterActivity({recording:false,audioPlaying:true,phase:'thinking',stopping:true}),'idle');
  assert.equal(motion.characterActivity({recording:false,audioPlaying:true,interrupted:true}),'idle');
});

test('stopping a speaking pose returns to the same idle trajectory, with no mouth fields', () => {
  const speaking=new motion.CompanionMotionController(), idle=new motion.CompanionMotionController();
  advance(speaking,1,{...natural,activity:'speaking'});advance(idle,1);
  const ended=advance(speaking,5), baseline=advance(idle,5);
  for(const key of Object.keys(ended))assert.ok(Math.abs(ended[key]-baseline[key])<.0001,key);
  assert.equal(Object.keys(ended).some(key=>/mouth|lip|parama$|eyeopen/i.test(key)),false);
});

test('neutral Idle transformation preserves the first-frame outfit/part values and removes all dynamic segments', () => {
  const source={Version:3,Meta:{Duration:5.57,Loop:true,CurveCount:3,TotalSegmentCount:9,TotalPointCount:20,UserDataCount:1,TotalUserDataSize:2},Curves:[
    {Target:'Parameter',Id:'ParamAngleX',Segments:[0,0,1,1,3,2,-3,5.57,0]},
    {Target:'Parameter',Id:'ParamEyeLOpen',Segments:[0,1,0,5.57,0]},
    {Target:'PartOpacity',Id:'PartArmLB',Segments:[0,0,0,5.57,1]}],UserData:[{Time:1,Value:'x'}]};
  const bytes = new TextEncoder().encode(JSON.stringify(source));
  const value=JSON.parse(new TextDecoder().decode(motion.neutralIdleMotion(bytes.buffer)));
  assert.deepEqual(value.Curves.map(c=>c.Segments),[[0,0,0,5.57,0],[0,1,0,5.57,1],[0,0,0,5.57,0]]);
  assert.equal(value.Meta.TotalSegmentCount,3);assert.equal(value.Meta.TotalPointCount,6);assert.deepEqual(value.UserData,[]);
  assert.equal(source.Curves[0].Segments.length,9);
  assert.throws(()=>motion.neutralIdleMotion(new TextEncoder().encode('{"Meta":{"Duration":0},"Curves":[]}').buffer));
});

test('preferences validate stored mode and persist only the simple visual preference', () => {
  const writes=[], updates=[];
  const {characterMotionPreferences:p}=load('../src/renderer/src/utils/character-motion.ts',{
    '../../WebSDK/src/companionmotion':{companionMotionRuntime:{update:value=>updates.push({...value}),preview:()=>updates.push('preview')}}
  },{localStorage:{getItem:()=>'{private-invalid}',setItem:(...args)=>writes.push(args)}});
  assert.deepEqual(plain(p.getSnapshot()),{mode:'natural',reducedMotion:false});
  let notifications=0;const unsubscribe=p.subscribe(()=>notifications++);
  p.setMode('quiet');p.setMode('quiet');p.setMode('root');p.setReducedMotion(true);p.preview();unsubscribe();
  assert.equal(notifications,2);assert.deepEqual(plain(p.getSnapshot()),{mode:'quiet',reducedMotion:true});
  assert.deepEqual(writes,[['astra.character-motion.v1','quiet'],['astra.character-motion.v1','quiet']]);
  assert.equal(updates.at(-1),'preview');
});

test('SDK native gesture bindings are skipped only for the owned React canvas', () => {
  for(const owned of [true,false]){
    const bindings=[];const canvas={dataset:owned?{astraGestureOwner:'react'}:{},addEventListener:name=>bindings.push(name)};
    const gl={getParameter:()=>({}),enable(){},blendFunc(){}};
    const {LAppDelegate}=load('../src/renderer/WebSDK/src/lappdelegate.ts',{
      './lappdefine':{CanvasSize:{width:320,height:460}},'./lappglmanager':{canvas,gl},
    },{window:{addEventListener(){},removeEventListener(){}},cancelAnimationFrame(){}});
    const delegate=Object.create(LAppDelegate.prototype);delegate._view={initialize(){},release(){}};delegate.initializeCubism=()=>{};
    assert.equal(delegate.initialize(),true);
    assert.deepEqual(bindings,owned?[]:['mousedown','mousemove','mouseup']);
  }
});

test('the actual model update still blinks during neutral Idle and preserves expression/physics/true WAV lips', () => {
  const definitions={};const {LAppModel,LoadStep}=load('../src/renderer/WebSDK/src/lappmodel.ts',{
    '@framework/model/cubismusermodel':{CubismUserModel:class{}},'./companionmotion':motion,
    './lapppal':{LAppPal:{getDeltaTime:()=>1/30}},
  },{},';exports.LoadStep=LoadStep;');
  const order=[], values={};let rms=.2;
  const model=Object.create(LAppModel.prototype);
  Object.assign(model,{_state:LoadStep.CompleteSetup,_userTimeSeconds:0,_companionIdleActive:true,
    _companionPreviewRevision:motion.companionMotionRuntime.getPreviewRevision(),_companionMotion:new motion.CompanionMotionController(),
    _dragManager:{update(){},getX:()=>1,getY:()=>1},
    _motionManager:{isFinished:()=>false,updateMotion:()=>true},
    _model:{loadParameters(){for(const k of Object.keys(values))values[k]=0;values.ParamEyeLOpen=1;values.ParamEyeROpen=1;},saveParameters(){order.push('save');},
      addParameterValueById(id,value,weight=1){values[id]=(values[id]||0)+value*weight;order.push(id);},update(){order.push('render');}},
    _eyeBlink:{updateParameters(){values.ParamEyeLOpen=.3;order.push('blink');}},
    _expressionManager:{updateMotion(){values.ParamEyeLOpen*=.5;order.push('expression');}},
    _breath:{updateParameters(){throw new Error('legacy breath must not be stacked');}},
    _physics:{evaluate(){order.push('physics');}},_pose:{updateParameters(){order.push('pose');}},
    _lipsync:true,_wavFileHandler:{update(){order.push('wav');},getRms:()=>rms},_lipSyncIds:{getSize:()=>1,at:()=>'ParamA'},
    _idParamAngleX:'ParamAngleX',_idParamAngleY:'ParamAngleY',_idParamAngleZ:'ParamAngleZ',_idParamBodyAngleX:'ParamBodyAngleX',
    _idParamEyeBallX:'ParamEyeBallX',_idParamEyeBallY:'ParamEyeBallY',_idParamBreath:'ParamBreath'});
  motion.companionMotionRuntime.update(natural);model.setCompanionPointer(1,1);
  for(let n=0;n<90;n++)model.update();
  assert.equal(values.ParamEyeLOpen,.15);assert.ok(Math.abs(values.ParamAngleX)<6);assert.ok(values.ParamA>0);
  assert.ok(order.indexOf('blink')<order.indexOf('expression'));assert.ok(order.indexOf('physics')<order.indexOf('ParamA'));assert.ok(order.indexOf('ParamA')<order.indexOf('render'));
  rms=0;motion.companionMotionRuntime.update({...natural,mode:'off'});for(let n=0;n<150;n++)model.update();
  assert.ok(Math.abs(values.ParamAngleX)<.00001);assert.equal(values.ParamA,0);assert.equal(values.ParamEyeLOpen,.15);
});

test('four public gestures have distinct bounded trajectories and return fully to idle', () => {
  const signatures=[];
  for(const kind of ['greet','nod','curious','look-around']) {
    const moving=new motion.CompanionMotionController(), baseline=new motion.CompanionMotionController();
    assert.equal(moving.play(kind,natural),true);
    const first=advance(moving,.8), idle=advance(baseline,.8);
    signatures.push(JSON.stringify(Object.fromEntries(Object.entries(first).map(([key,value])=>[key,Math.round((value-idle[key])*100)]))));
    assert.ok(maxAbs(first)>0);
    const ended=advance(moving,5), endIdle=advance(baseline,5);
    for(const key of Object.keys(ended))assert.ok(Math.abs(ended[key]-endIdle[key])<.00001,kind+':'+key);
  }
  assert.equal(new Set(signatures).size,4);
});

test('gesture transitions remain finite and bounded with extreme gaze and changing activity', () => {
  for(const kind of ['greet','nod','curious','look-around']) {
    const controller=new motion.CompanionMotionController();controller.point(1,-1);controller.play(kind,natural);
    let last=controller.sample(0,natural);
    for(let n=0;n<150;n++) {
      const value=controller.sample(1/30,{...natural,activity:n<60?'listening':'speaking'});
      assert.ok(Object.values(value).every(Number.isFinite));
      assert.ok(Math.abs(value.angleX)<=8.2 && Math.abs(value.angleY)<=6.4 && Math.abs(value.angleZ)<=5);
      assert.ok(Math.abs(value.bodyX)<=1.5 && Math.abs(value.eyeX)<=.65 && Math.abs(value.eyeY)<=.5);
      for(const key of Object.keys(value))assert.ok(Math.abs(value[key]-last[key])<1.3,kind+':'+key);
      last=value;
    }
  }
});

test('gesture request validation preserves default nod and binds each exact preview revision', () => {
  const runtime=motion.companionMotionRuntime, start=runtime.getPreviewRevision();
  runtime.preview('not-a-gesture');assert.equal(runtime.getPreviewRevision(),start);
  runtime.preview('curious');assert.equal(runtime.getPreviewRevision(),start+1);assert.equal(runtime.getPreviewGesture(),'curious');
  runtime.preview();assert.equal(runtime.getPreviewRevision(),start+2);assert.equal(runtime.getPreviewGesture(),'nod');
  const cancelled=runtime.getCancelRevision();runtime.cancel();assert.equal(runtime.getCancelRevision(),cancelled+1);
});

test('manual gestures honor quiet/work scaling and refuse reduced/off without latent playback', () => {
  const a=new motion.CompanionMotionController(), b=new motion.CompanionMotionController(), c=new motion.CompanionMotionController();
  assert.equal(a.play('greet',natural),true);assert.equal(b.play('greet',quiet),true);assert.equal(c.play('greet',{...natural,focus:'work'}),true);
  const x=advance(a,.8), y=advance(b,.8,quiet), z=advance(c,.8,{...natural,focus:'work'});
  for(const key of Object.keys(x)) {assert.ok(Math.abs(y[key]-x[key]*.24)<1e-10);assert.ok(Math.abs(z[key]-x[key]*.3)<1e-10);}
  for(const profile of [{...natural,reducedMotion:true},{...natural,mode:'off'}]) {
    const disabled=new motion.CompanionMotionController();assert.equal(disabled.play('greet',profile),false);
    assert.equal(maxAbs(advance(disabled,4,profile)),0);
  }
});

test('desktop idle waits twenty seconds and then leaves long quiet intervals between glances', () => {
  const desktop={...natural,desktopIdleEligible:true};
  const a=new motion.CompanionMotionController(), b=new motion.CompanionMotionController();
  assert.deepEqual(plain(advance(a,19,desktop)),plain(advance(b,19,natural)));
  const active=advance(a,1.8,desktop), idle=advance(b,1.8,natural);assert.ok(Math.abs(active.angleX-idle.angleX)>1);
  const finished=advance(a,5,desktop), finishedIdle=advance(b,5,natural);assert.ok(Math.abs(finished.angleX-finishedIdle.angleX)<.00001);
  const waiting=advance(a,46.5,desktop), waitingIdle=advance(b,46.5,natural);assert.ok(Math.abs(waiting.angleX-waitingIdle.angleX)<.00001);
  const again=advance(a,1.5,desktop), againIdle=advance(b,1.5,natural);assert.ok(Math.abs(again.angleX-againIdle.angleX)>1);
});

test('automatic glances never run in a window, open chat, quiet/work/reduced/off or a busy activity', () => {
  for(const profile of [natural,{...natural,desktopIdleEligible:false},
    {...natural,desktopIdleEligible:true,mode:'quiet'},{...natural,desktopIdleEligible:true,mode:'off'},
    {...natural,desktopIdleEligible:true,reducedMotion:true},{...natural,desktopIdleEligible:true,focus:'work'},
    ...['listening','thinking','speaking'].map(activity=>({...natural,desktopIdleEligible:true,activity}))]) {
    const a=new motion.CompanionMotionController(), b=new motion.CompanionMotionController();
    assert.deepEqual(plain(advance(a,90,profile)),plain(advance(b,90,{...profile,desktopIdleEligible:false})));
  }
});

test('hover cancels an automatic glance and postpones it rather than fighting the user gaze', () => {
  const desktop={...natural,desktopIdleEligible:true};
  const a=new motion.CompanionMotionController(), b=new motion.CompanionMotionController();
  advance(a,20.8,desktop);advance(b,20.8,natural);a.point(.7,.3);b.point(.7,.3);
  const settled=advance(a,4,desktop), idle=advance(b,4,natural);
  for(const key of Object.keys(settled))assert.ok(Math.abs(settled[key]-idle[key])<.00001,key);
  const waiting=advance(a,30,desktop), waitingIdle=advance(b,30,natural);
  assert.ok(Math.abs(waiting.angleX-waitingIdle.angleX)<.00001);
});

test('dragging cancels gesture playback and suppresses new/manual/automatic gestures until release', () => {
  const desktop={...natural,desktopIdleEligible:true};
  const a=new motion.CompanionMotionController(), b=new motion.CompanionMotionController();
  a.play('curious',natural);advance(a,.8);advance(b,.8);a.setInteraction(true);
  assert.equal(a.play('greet',natural),false);
  const held=advance(a,80,desktop), idle=advance(b,80,natural);
  for(const key of Object.keys(held))assert.ok(Math.abs(held[key]-idle[key])<.00001,key);
  a.setInteraction(false);assert.equal(a.play('greet',natural),true);
});

test('listening and stop cancellation return an automatic or manual pose to the correct idle path', () => {
  const desktop={...natural,desktopIdleEligible:true};
  const a=new motion.CompanionMotionController(), b=new motion.CompanionMotionController();
  advance(a,20.8,desktop);advance(b,20.8,natural);
  const listening={...desktop,activity:'listening'};
  const active=advance(a,4,listening), reference=advance(b,4,{...listening,desktopIdleEligible:false});
  for(const key of Object.keys(active))assert.ok(Math.abs(active[key]-reference[key])<.00001,key);
  a.play('curious',natural);advance(a,.5);advance(b,.5);a.cancel();
  const cancelled=advance(a,5), idle=advance(b,5);
  for(const key of Object.keys(cancelled))assert.ok(Math.abs(cancelled[key]-idle[key])<.00001,key);
});

test('real behavior hook uses mode and document visibility, and its stop listener cancels animations', () => {
  const cleanups=[], windowEvents=new Map(), documentEvents=new Map();
  const doc={visibilityState:'visible',documentElement:{getAttribute:()=>null},
    addEventListener:(name,callback)=>documentEvents.set(name,callback),removeEventListener:name=>documentEvents.delete(name)};
  const runtime=motion.companionMotionRuntime;runtime.update(natural);
  const {useCharacterBehavior}=load('../src/renderer/src/hooks/canvas/use-character-behavior.ts',{
    react:{useEffect:callback=>{const cleanup=callback();if(cleanup)cleanups.push(cleanup);}},
    '@/context/ai-state-context':{useAiState:()=>({aiState:'idle'})},
    '@/context/vad-context':{useVAD:()=>({micOn:false})},
    '@/context/mode-context':{useMode:()=>({mode:'pet',chatOpen:false})},
    '@/hooks/utils/use-generation-session':{useGenerationSession:()=>({active:null})},
    '../../../WebSDK/src/companionmotion':motion,
    '@/utils/character-motion':{characterMotionPreferences:{setReducedMotion(){}}},
  },{document:doc,window:{matchMedia:()=>({matches:false,addEventListener(){},removeEventListener(){}}),
    addEventListener:(name,callback)=>windowEvents.set(name,callback),removeEventListener:name=>windowEvents.delete(name)},
    MutationObserver:class{observe(){}disconnect(){}}});
  useCharacterBehavior();assert.equal(runtime.getProfile().desktopIdleEligible,true);
  doc.visibilityState='hidden';documentEvents.get('visibilitychange')();assert.equal(runtime.getProfile().desktopIdleEligible,false);
  doc.visibilityState='visible';documentEvents.get('visibilitychange')();assert.equal(runtime.getProfile().desktopIdleEligible,true);
  runtime.update({activity:'speaking'});const before=runtime.getCancelRevision();windowEvents.get('astra-stop-audio')();
  assert.equal(runtime.getCancelRevision(),before+1);assert.equal(runtime.getProfile().activity,'idle');
  for(const cleanup of cleanups)cleanup();assert.equal(runtime.getProfile().desktopIdleEligible,false);
});
