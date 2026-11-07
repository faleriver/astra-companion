import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const utility = name => new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url);
function load(source, overrides = {}, globals = {}) {
  const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, { ...globals, exports,
    require: path => overrides[path] ?? load(new URL(`${path}.ts`, source), overrides, globals) });
  return exports;
}

const ids = {
  headYaw: 'AngleX', headPitch: 'AngleY', headRoll: 'AngleZ', gazeX: 'EyeX', gazeY: 'EyeY',
  leftEyeOpen: 'EyeLeft', rightEyeOpen: 'EyeRight', mouthOpen: 'MouthOpen',
};
const bindings = [
  ['AngleX', -22, 45, 6], ['AngleY', -30, 15, -3], ['AngleZ', -20, 25, 1],
  ['EyeX', -.8, 1.3, .2], ['EyeY', -1, .8, -.1], ['EyeLeft', .15, 1.5, 1.1],
  ['EyeRight', .2, 1.6, 1.2], ['MouthOpen', -.2, 1.4, .1], ['Hand', -1, 3, .7],
];
const manifest = { parameters: ids, motions: { nod: { group: 'Gestures', index: 0 },
  'explain-hold': { group: 'Gestures', index: 1 }, 'explain-accent': { group: 'Gestures', index: 2 } } };

function fixture() {
  const asId = s => ({ getString: () => ({ s }) });
  const values = bindings.map(row => row[3]);
  const model = {
    getParameterCount: () => bindings.length,
    getParameterId: i => asId(bindings[i][0]),
    getParameterMinimumValue: i => bindings[i][1], getParameterMaximumValue: i => bindings[i][2],
    getParameterDefaultValue: i => bindings[i][3],
    getParameterValueByIndex: i => values[i], setParameterValueByIndex: (i, value) => { values[i] = value; },
    getParameterIndex: () => { throw new Error('Must not call SDK compatibility lookup'); },
  };
  const setting = { getEyeBlinkParameterCount: () => 2,
    getEyeBlinkParameterId: i => asId(['EyeLeft', 'EyeRight'][i]),
    getLipSyncParameterCount: () => 1, getLipSyncParameterId: () => asId('MouthOpen'),
    getMotionCount: group => group === 'Gestures' ? 3 : 0,
  };
  return { model, setting, values };
}

test('Cubism binds actual IDs and nonzero defaults, with inverse eyelids and independent audio mouth', () => {
  const { bindWhiteDragonCubismParameters: bind } = load(utility('white-dragon-cubism-parameters'));
  const { model, setting, values } = fixture();
  const params = bind(model, setting, manifest);
  params.attention('gazeX', .5);
  params.attention('gazeY', -1);
  params.blink(.5);
  params.mouth(.8);
  assert.ok(Math.abs(values[3] - .75) < 1e-9);
  assert.equal(values[4], -1);
  assert.ok(Math.abs(values[5] - .625) < 1e-9);
  assert.ok(Math.abs(values[6] - .7) < 1e-9);
  assert.ok(Math.abs(values[7] - 1.14) < 1e-9);
  params.mouth(0);
  assert.equal(values[7], .1, 'silence restores the actual MOC default');
  assert.equal(values[8], .7);
  params.recover(params.capture(), 1);
  assert.deepEqual(values, bindings.map(row => row[3]));
});

test('unknown and incompatible Cubism parameters or effect groups reject the candidate', () => {
  const { bindWhiteDragonCubismParameters: bind } = load(utility('white-dragon-cubism-parameters'));
  const { model, setting } = fixture();
  assert.throws(() => bind(model, setting, { ...manifest, parameters: { ...ids, mouthOpen: 'Imaginary' } }), /MISSING_PARAMETER:mouthOpen:Imaginary/);
  assert.throws(() => bind(model, { ...setting, getLipSyncParameterCount: () => 0 }, manifest), /EFFECT_GROUP_MISMATCH/);
  assert.throws(() => bind({ ...model, getParameterDefaultValue: i => i === 5 ? .15 : bindings[i][3] }, setting, manifest), /PARAMETER_RANGE:leftEyeOpen/);
});

test('single Cubism driver starts authored clips once, scopes cues and settles current output on stop', () => {
  const { model, setting, values } = fixture();
  let at = 0, rms = 0, active = null, cue = null, driver, finished = true, ready = 0, stopped = 0;
  const started = [], loops = [], host = {
    setAstraCubismDriver: value => { driver = value; }, clearAstraCubismDriver: () => { driver = undefined; },
    hasAstraCubismMotion: (group, index) => group === 'Gestures' && index < 3,
    startAstraCubismMotion: (group, index, loop) => { started.push([group, index]); loops.push(loop); finished = false; return true; },
    stopAstraCubismMotions: () => { stopped++; finished = true; }, isAstraCubismMotionFinished: () => finished,
  };
  const { createWhiteDragonCubismAdapter: create } = load(utility('white-dragon-cubism-adapter'), {
    '@cubismsdksamples/companionmotion': { companionMotionRuntime: { getProfile: () => ({ activity: 'idle' }) }, motionIntensity: () => 1 },
    './audio-playback': { localAudioPlayback: { getRms: () => rms } },
    './generation-session': { generationSession: { getSnapshot: () => ({ active }), accepts: id => active?.request_id === id } },
    './white-dragon-dialogue-cues': { whiteDragonDialogueCues: { sample: () => cue } },
    './white-dragon-rig': { dragonBlink: () => 0, dragonMouth: value => value },
  }, { window: new EventTarget(), performance: { now: () => at * 1000 } });
  const adapter = create(host, manifest, { onReady: () => { ready++; } });
  driver.bind(model, setting);
  assert.equal(ready, 0);
  driver.drawn(); driver.drawn();
  assert.equal(ready, 1);
  assert.equal(adapter.preview('missing'), false);
  adapter.tap();
  at = .1; driver.beforeMotion(.1);
  assert.deepEqual(started, [['Gestures', 0]]);
  driver.beforeMotion(.1);
  assert.equal(started.length, 1);
  values[8] = 2;
  adapter.point(1, -.3); rms = .6;
  driver.afterMotion();
  driver.afterExpression(.1); driver.afterPhysics();
  assert.ok(values[3] > .2 && values[7] > .7);
  assert.equal(values[0], 6, 'authored gesture retains head ownership');
  adapter.interrupt(); rms = 0;
  at = .2; driver.beforeMotion(.1);
  assert.equal(stopped, 1);
  assert.ok(values[8] > .7 && values[8] < 2);
  at = .5; driver.beforeMotion(.3);
  assert.equal(values[8], .7);
  active = { request_id: 'voice' };
  cue = { source: 'audio', requestId: 'old', segmentId: 'before', playbackEpoch: 1,
    state: 'playing', position: 1.3, duration: 3, intent: 'confirm', emphasis: .42 };
  at = 1; driver.beforeMotion(.1);
  assert.equal(started.length, 1);
  cue = { ...cue, requestId: 'voice', segmentId: 'current', playbackEpoch: 2, position: 0 };
  at = 1.1; driver.beforeMotion(.1);
  cue = { ...cue, position: 1.25 };
  at = 2.35; driver.beforeMotion(.1);
  assert.deepEqual(started, [['Gestures', 0], ['Gestures', 0]]);
  cue = { ...cue, state: 'waiting' };
  at = 2.43;
  assert.equal(driver.beforeMotion(.08), 0, 'buffering holds authored motion time');
  cue = { ...cue, state: 'paused' };
  at = 2.48;
  assert.equal(driver.beforeMotion(.05), 0, 'pause holds authored motion time');
  cue = { ...cue, state: 'playing', position: 1.28 };
  at = 2.51;
  assert.equal(driver.beforeMotion(.03), .03, 'resume uses native authored motion delta');
  adapter.interrupt();
  at = 2.55; driver.beforeMotion(.1);
  assert.equal(started.length, 2, 'late playback does not replay stopped request');
  active = null;
  at = 3; driver.beforeMotion(.1);
  assert.equal(started.length, 2, 'cleared request does not schedule idle replay');
  active = { request_id: 'explanation' };
  cue = { source: 'text', requestId: 'explanation', segmentId: 'explanation-segment', playbackEpoch: 3, intent: 'explain' };
  at = 3.15; driver.beforeMotion(.1);
  assert.deepEqual(started.at(-1), ['Gestures', 1]);
  assert.deepEqual(loops, [false, false, true], 'only the authored hold requests a persistent Cubism loop');
  active = null;
  at = 3.3; driver.beforeMotion(.1);
  assert.equal(finished, true, 'clearing the request terminates the persistent hold');
  adapter.dispose();
  assert.equal(driver, undefined);
  assert.equal(adapter.preview('nod'), false);
});
