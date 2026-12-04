import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = readFileSync(new URL('../src/renderer/src/utils/white-dragon-face-director.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const exports = {}; vm.runInNewContext(code, { exports });
const { WhiteDragonFaceDirector: Director, composeWhiteDragonLocalFace: compose } = exports;
const input = (at, extra = {}) => ({ at, requestId: null, activity: 'idle', leftBlink: 0, rightBlink: 0, ...extra });
const text = (requestId, epoch, intent) => ({ requestId, playbackEpoch: epoch, segmentId: `s-${epoch}`, intent, source: 'text' });
const audio = (requestId, epoch, intent, state = 'playing') => ({ ...text(requestId, epoch, intent), source: 'audio', state, position: .1, duration: 2, emphasis: .5 });
const closed = { leftBlink: 1, rightBlink: 1 };

test('supported reply waits for a closed-eyes handoff and releases its own blink', () => {
  const d = new Director(), cue = text('r1', 1, 'warm');
  assert.equal(d.sample(input(0)).id, 'neutral');
  let s = d.sample(input(.1, { requestId: 'r1', activity: 'text', cue }));
  assert.equal(s.id, 'neutral'); assert.equal(s.pending, 'soft_smile');
  s = d.sample(input(.3, { requestId: 'r1', activity: 'text', cue })); assert.equal(s.blink, 0);
  s = d.sample(input(.34, { requestId: 'r1', activity: 'text', cue })); assert.equal(s.id, 'neutral'); assert.ok(s.blink > .4 && s.blink < .6);
  s = d.sample(input(.39, { requestId: 'r1', activity: 'text', cue })); assert.equal(s.id, 'soft_smile'); assert.equal(s.pending, null); assert.equal(s.blink, 1);
  s = d.sample(input(.61, { requestId: 'r1', activity: 'text', cue })); assert.equal(s.blink, 0);
  s = d.sample(input(3.31, { requestId: 'r1', activity: 'idle', cue })); assert.equal(s.pending, 'neutral', 'persistent snapshot cannot extend text expression forever');
});

test('interrupt and new request reject late old cues including a newer old audio epoch', () => {
  const d = new Director();
  assert.equal(d.sample(input(.1, { requestId: 'old', cue: audio('old', 1, 'shy'), ...closed })).id, 'shy');
  d.interrupt(.2);
  let s = d.sample(input(.21, { requestId: 'old', activity: 'listening', cue: audio('old', 999, 'shy'), ...closed }));
  assert.equal(s.id, 'listening');
  s = d.sample(input(.3, { requestId: 'new', activity: 'speaking', cue: audio('new', 2, 'warm'), ...closed }));
  assert.equal(s.id, 'soft_smile');
  s = d.sample(input(.4, { requestId: 'new', cue: audio('old', 1000, 'shy'), ...closed })); assert.equal(s.id, 'soft_smile');
});

test('older segments cannot replace a current segment and stopped audio does not revive', () => {
  const d = new Director();
  let s = d.sample(input(.1, { requestId: 'r1', cue: audio('r1', 2, 'warm'), ...closed })); assert.equal(s.id, 'soft_smile');
  s = d.sample(input(.2, { requestId: 'r1', cue: audio('r1', 1, 'shy'), ...closed })); assert.equal(s.id, 'soft_smile');
  s = d.sample(input(.3, { requestId: 'r1', cue: audio('r1', 2, 'warm', 'stopped'), ...closed })); assert.equal(s.id, 'neutral');
  s = d.sample(input(.4, { requestId: 'r1', cue: audio('r1', 2, 'warm'), ...closed })); assert.equal(s.id, 'neutral');
});

test('manual emotion wins; unrelated manual performance does not inject a competing blink', () => {
  const d = new Director(), cue = audio('r1', 1, 'shy');
  let s = d.sample(input(.1, { requestId: 'r1', manualAction: 'warm', cue, ...closed })); assert.equal(s.id, 'soft_smile'); assert.equal(s.owner, 'manual');
  for (const at of [.2, .5, 1, 2]) {
    s = d.sample(input(at, { requestId: 'r1', manualAction: 'palm-explain', cue }));
    assert.equal(s.id, 'soft_smile'); assert.equal(s.blink, 0); assert.equal(s.pending, null);
  }
  s = d.sample(input(2.1, { requestId: 'r1', cue, ...closed })); assert.equal(s.id, 'shy');
});

test('mid-blink desired changes coalesce to one face owner without a second face layer', () => {
  const d = new Director();
  d.sample(input(.1, { requestId: 'r1', cue: text('r1', 1, 'warm'), leftBlink: .5, rightBlink: .5 }));
  let s = d.sample(input(.12, { requestId: 'r1', cue: text('r1', 2, 'shy'), leftBlink: .8, rightBlink: .8 }));
  assert.equal(s.id, 'neutral'); assert.equal(s.pending, 'shy');
  s = d.sample(input(.14, { requestId: 'r1', cue: text('r1', 2, 'shy'), ...closed })); assert.equal(s.id, 'shy'); assert.equal(s.pending, null);
  const last = s; assert.strictEqual(d.sample(input(.05)), last, 'backward clock cannot replay an old selection');
});

test('composition preserves body pose, manual art and time fields and changes only supported face ownership', () => {
  const pose = Object.freeze({ leftBlink: .2, rightBlink: .3, forearm: .4, wrist: .6, nearKnee: .12, headYaw: .0011 });
  const art = {}, frame = Object.freeze({ phase: 'heart-hold', art, bodySupport: .8, x: 0, lift: 0 });
  const expression = { id: 'shy' }, library = { shy: expression };
  let result = compose(pose, frame, { id: 'shy', blink: 0 }, library);
  assert.strictEqual(result.pose, pose); assert.strictEqual(result.frame.art, art); assert.strictEqual(result.frame.face, expression);
  assert.equal(result.frame.phase, 'heart-hold'); assert.equal(result.frame.bodySupport, .8);
  result = compose(pose, frame, { id: 'shy', blink: .9 }, library);
  for (const key of ['forearm', 'wrist', 'nearKnee', 'headYaw']) assert.equal(result.pose[key], pose[key]);
  assert.equal(result.pose.leftBlink, .9); assert.equal(result.pose.rightBlink, .9);
});

test('unsupported expressions stay neutral and only listening activity maps without a cue', () => {
  for (const intent of ['crying', 'proud', 'concern', 'angry', 'unknown']) {
    const d = new Director(); assert.equal(d.sample(input(.1, { requestId: 'r1', cue: text('r1', 1, intent), ...closed })).id, 'neutral');
  }
  const d = new Director(); assert.equal(d.sample(input(.1, { activity: 'listening', ...closed })).id, 'listening');
  assert.equal(d.sample(input(.2, { activity: 'thinking', ...closed })).id, 'neutral');
});


test('an explicit listening gesture can hand off from partial lids without waiting several seconds', () => {
  const d = new Director();
  const request = at => input(at, { activity: 'listening', manualAction: 'listen-greet', leftBlink: .45, rightBlink: .35 });
  d.sample(request(.1)); d.sample(request(.3));
  const s = d.sample(request(.39));
  assert.equal(s.id, 'listening'); assert.equal(s.blink, 1); assert.equal(s.owner, 'manual');
  assert.equal(d.sample(request(.61)).blink, 0, 'transition releases to the action-owned eyelids');
});


test('stopped then late ended cannot revive the same segment; newer epoch can own the face', () => {
  const d = new Director();
  d.sample(input(.1, { requestId: 'r1', cue: audio('r1', 1, 'shy'), ...closed }));
  assert.equal(d.sample(input(.2, { requestId: 'r1', cue: audio('r1', 1, 'shy', 'stopped'), ...closed })).id, 'neutral');
  for (const [at, state] of [[.3, 'ended'], [.4, 'playing'], [.5, 'paused'], [.6, 'ended']]) {
    assert.equal(d.sample(input(at, { requestId: 'r1', cue: audio('r1', 1, 'shy', state), ...closed })).id, 'neutral');
  }
  assert.equal(d.sample(input(.7, { requestId: 'r1', cue: audio('r1', 2, 'warm'), ...closed })).id, 'soft_smile');
});

test('ended hold has a fixed deadline and repeated terminal callbacks cannot extend it', () => {
  const d = new Director();
  d.sample(input(.1, { requestId: 'r1', cue: audio('r1', 1, 'shy'), ...closed }));
  assert.equal(d.sample(input(.2, { requestId: 'r1', cue: audio('r1', 1, 'shy', 'ended'), ...closed })).id, 'shy');
  d.sample(input(.7, { requestId: 'r1', cue: audio('r1', 1, 'shy', 'ended'), ...closed }));
  assert.equal(d.sample(input(.8, { requestId: 'r1', cue: audio('r1', 1, 'shy', 'ended'), ...closed })).id, 'neutral');
  assert.equal(d.sample(input(.9, { requestId: 'r1', cue: audio('r1', 1, 'shy', 'playing'), ...closed })).id, 'neutral');
});

test('null cue retires an infinite audio hold within the same active request', () => {
  const d = new Director();
  d.sample(input(.1, { requestId: 'r1', cue: audio('r1', 1, 'shy'), ...closed }));
  assert.equal(d.sample(input(.2, { requestId: 'r1', cue: null, ...closed })).id, 'shy');
  assert.equal(d.sample(input(.8, { requestId: 'r1', cue: null, ...closed })).id, 'neutral');
  assert.equal(d.sample(input(.9, { requestId: 'r1', cue: audio('r1', 1, 'shy'), ...closed })).id, 'neutral');
});

test('pause and resume within a live epoch preserve its face; terminal-before-playing stays terminal', () => {
  const d = new Director();
  d.sample(input(.1, { requestId: 'r1', cue: audio('r1', 1, 'warm'), ...closed }));
  assert.equal(d.sample(input(1, { requestId: 'r1', cue: audio('r1', 1, 'warm', 'paused'), ...closed })).id, 'soft_smile');
  assert.equal(d.sample(input(4, { requestId: 'r1', cue: audio('r1', 1, 'warm', 'paused'), ...closed })).id, 'soft_smile');
  assert.equal(d.sample(input(4.1, { requestId: 'r1', cue: audio('r1', 1, 'warm', 'playing'), ...closed })).id, 'soft_smile');
  assert.equal(d.sample(input(4.2, { requestId: 'r1', cue: audio('r1', 2, 'shy', 'stopped'), ...closed })).id, 'neutral');
  assert.equal(d.sample(input(4.3, { requestId: 'r1', cue: audio('r1', 2, 'shy', 'playing'), ...closed })).id, 'neutral');
});

test('model emotions retain distinct, eased brow and lid detail on the shared source faces', () => {
  const cases = {};
  for (const emotion of ['concerned', 'curious', 'proud', 'focused']) {
    const director = new Director();
    const cue = { ...text('r1', 1, emotion === 'concerned' ? 'concern' : emotion === 'curious' ? 'question'
      : emotion === 'focused' ? 'explain' : 'proud'), modelEmotion: emotion };
    for (const at of [.1, .2, .3, .4, .5, .6]) cases[emotion] = director.sample(input(at, { requestId: 'r1', cue, ...closed }));
    assert.ok(cases[emotion].modulation);
  }
  assert.ok(cases.concerned.modulation.browTilt > .45);
  assert.ok(cases.curious.modulation.browLift > .35);
  assert.ok(cases.proud.modulation.leftLid > cases.proud.modulation.rightLid);
  assert.ok(cases.focused.modulation.browLift < -.20);
  const director = new Director(), cue = { ...text('r1', 1, 'happy'), modelEmotion: 'happy' };
  director.sample(input(.1, { requestId: 'r1', cue }));
  const early = director.sample(input(.2, { requestId: 'r1', cue })).modulation.mouthCurve;
  const late = director.sample(input(.3, { requestId: 'r1', cue })).modulation.mouthCurve;
  assert.ok(early > 0 && late > early && late < .84);
});

test('joy, warmth and pride have distinct open-eyed holds after their first facial beat', () => {
  const expressions = {};
  for (const emotion of ['happy', 'warm', 'proud']) {
    const director = new Director();
    const cue = { ...text('r1', 1, emotion), modelEmotion: emotion };
    let peakLid = 0;
    for (let frame = 0; frame <= 120; frame++) {
      const selection = director.sample(input(frame / 60, { requestId: 'r1', cue }));
      peakLid = Math.max(peakLid, selection.modulation?.leftLid ?? 0);
      if (frame === 120) expressions[emotion] = { ...selection.modulation, peakLid };
    }
    assert.ok(expressions[emotion].leftLid < .25, 'held expression keeps at least three quarters of the left eye open: ' + emotion);
    assert.ok(expressions[emotion].rightLid < .20, 'held expression keeps the right eye attentive: ' + emotion);
  }
  assert.ok(expressions.happy.mouthCurve > expressions.proud.mouthCurve + .20);
  assert.ok(expressions.proud.mouthCurve > expressions.warm.mouthCurve + .10);
  assert.ok(expressions.happy.browLift > .20 && expressions.proud.browLift < -.20);
  assert.ok(expressions.happy.peakLid > expressions.happy.leftLid + .10, 'the smile eyes release');
  assert.ok(expressions.proud.leftLid > expressions.proud.rightLid + .025, 'pride keeps mild asymmetry');
  assert.ok(expressions.warm.peakLid < .06, 'warmth remains attentive');
});

test('a repeated clause sustains the reaction without repeating its opening beat', () => {
  const director = new Director();
  const first = { ...audio('r1', 1, 'happy'), modelEmotion: 'happy' };
  for (let frame = 0; frame <= 90; frame++) director.sample(input(frame / 60, { requestId: 'r1', cue: first }));
  const next = { ...audio('r1', 2, 'happy'), modelEmotion: 'happy' };
  let maximum = 0;
  for (let frame = 91; frame <= 150; frame++) {
    const selection = director.sample(input(frame / 60, { requestId: 'r1', cue: next }));
    maximum = Math.max(maximum, selection.modulation?.leftLid ?? 0);
  }
  assert.ok(maximum < .23, 'a new audio segment cannot restart the initial squint');
  const warmth = { ...audio('r1', 3, 'warm'), modelEmotion: 'warm' };
  const selection = director.sample(input(2.6, { requestId: 'r1', cue: warmth }));
  assert.ok(selection.modulation.mouthCurve > .60, 'a generic warm tag does not abruptly replace joy');
});

test('emotional detail is bounded, fades after Stop and cannot be revived by an old request', () => {
  for (const emotion of ['happy', 'warm', 'proud', 'shy', 'curious', 'concerned', 'focused']) {
    const director = new Director();
    const cue = { ...audio('old', 1, emotion === 'concerned' ? 'concern' : emotion),
      modelEmotion: emotion };
    for (let frame = 0; frame <= 120; frame++) {
      const selection = director.sample(input(frame / 60, { requestId: 'old', cue }));
      for (const value of Object.values(selection.modulation ?? {})) assert.ok(Math.abs(value) <= 1);
      assert.ok((selection.modulation?.leftLid ?? 0) < .40);
      assert.ok((selection.modulation?.rightLid ?? 0) < .35);
    }
    director.interrupt(2.01);
    let selection;
    for (let frame = 121; frame <= 180; frame++) {
      selection = director.sample(input(frame / 60, { requestId: 'new', cue: audio('old', 999, 'happy') }));
    }
    assert.equal(selection.owner, 'neutral');
    assert.equal(selection.modulation, undefined);
    const pose = { leftBlink: 1, rightBlink: 1 };
    const composed = compose(pose, undefined, selection, { neutral: { id: 'neutral' } });
    assert.strictEqual(composed.pose, pose, 'closed eyes stay fully owned by the original blink');
  }
});
