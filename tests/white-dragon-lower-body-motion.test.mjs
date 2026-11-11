import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const utility = name => new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url);
function load(source) {
  const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, require: path => load(new URL(`${path}.ts`, source)) });
  return exports;
}

const { sampleWhiteDragonPerformance: sample, neutralWhiteDragonPerformancePose: neutral } =
  load(utility('white-dragon-performance-motion'));
const { WhiteDragonPerformanceController: Controller, constrainWhiteDragonPerformance: constrain } =
  load(utility('white-dragon-performance-controller'));
const { sampleWhiteDragonStance: stance } = load(utility('white-dragon-stance'));
const channels = ['hipShift', 'hipTurn', 'nearKnee', 'farKnee', 'nearAnkle', 'farAnkle'];

test('bow transfers weight first, then softens the near knee against the far support leg', () => {
  const ready = sample('greet', .20);
  assert.ok(ready.hipShift > .10 && ready.spineFlex === 0 && ready.nearKnee === 0);
  assert.ok(ready.hipShift > ready.hipTurn && ready.hipTurn > ready.nearAnkle);

  const loading = sample('greet', .44);
  assert.ok(loading.hipShift > .35 && loading.spineFlex === 0 && loading.nearKnee < .06);
  const planted = sample('greet', .68);
  assert.ok(planted.hipShift > .54 && planted.spineFlex < .3 && planted.nearKnee < .26);

  const hold = sample('greet', 1.24);
  assert.ok(hold.hipShift > .56 && hold.hipTurn > .25);
  assert.ok(hold.nearKnee > .44 && hold.farKnee > .15 && hold.farKnee < .23);
  assert.ok(hold.nearAnkle > .17 && hold.farAnkle > .08 && hold.farAnkle < .13);
  for (const key of channels) assert.equal(sample('greet', 2.98)[key], 0);
});

test('bow rises over the support foot before returning the pelvis and ankle to rest', () => {
  const hold = sample('greet', 1.24);
  const rise = sample('greet', 1.60);
  assert.ok(rise.spineFlex < .85 && rise.nearKnee > .43);
  assert.equal(rise.hipShift, hold.hipShift);
  const transferBack = sample('greet', 2.22);
  assert.ok(transferBack.spineFlex < .025 && transferBack.nearKnee < .10);
  assert.ok(transferBack.hipShift > .20 && transferBack.nearAnkle > .035);
  assert.ok(sample('greet', 2.49).hipShift < .07);
  for (const key of channels) assert.equal(sample('greet', 2.83)[key], 0);
});

test('joint constraints preserve independent ankle control and discourage bending the loaded leg', () => {
  const right = constrain({ ...neutral, hipShift: 1, hipTurn: 1, nearKnee: 1, farKnee: 1, nearAnkle: .12 });
  assert.ok(right.hipShift < 1 && right.hipTurn < 1);
  assert.ok(right.nearKnee > right.farKnee);
  assert.equal(right.nearAnkle, .12);
  assert.equal(right.farAnkle, 0);
  const left = constrain({ ...neutral, hipShift: -1, nearKnee: 1, farKnee: 1, farAnkle: .12 });
  assert.ok(left.nearKnee < right.nearKnee && left.farKnee > right.farKnee);
  assert.equal(left.nearAnkle, 0);
  assert.equal(left.farAnkle, .12);
});

test('an interrupted bow keeps its current lower pose, then settles into listening', () => {
  const actor = new Controller();
  assert.equal(actor.preview('greet', 1), true);
  const before = actor.sample(2.24);
  assert.ok(before.nearKnee > .44);
  assert.equal(actor.interrupt(2.24), true);
  const start = actor.sample(2.24);
  for (const key of channels) assert.ok(Math.abs(start[key] - before[key]) < .001, key);
  const after = actor.sample(2.80);
  assert.ok(after.nearKnee < .05 && after.farKnee < .03);
  assert.ok(after.hipShift > 0 && after.hipShift < .06);
  assert.equal(after.nearAnkle, 0);
  assert.equal(after.farAnkle, 0);
});

test('a bow and stop in the same frame preserve the incoming listening movement', () => {
  const actor = new Controller();
  actor.setState('listening', .2, 'listen');
  actor.preview('listen', 1);
  const cut = 1.6;
  const step = 1 / 240;
  const previous = actor.sample(cut - step);
  const current = actor.sample(cut);

  assert.equal(actor.preview('greet', cut), true);
  assert.equal(actor.interrupt(cut), true);
  const atStop = actor.sample(cut);
  const next = actor.sample(cut + step);
  for (const key of ['headRoll', 'hipShift']) {
    assert.ok(Math.abs(atStop[key] - current[key]) < .001, key);
    const incomingSpeed = (current[key] - previous[key]) / step;
    const outgoingSpeed = (next[key] - atStop[key]) / step;
    assert.ok(incomingSpeed > .2, key);
    assert.ok(Math.abs(outgoingSpeed - incomingSpeed) < .13, `${key}: ${incomingSpeed} → ${outgoingSpeed}`);
  }

  assert.equal(actor.getAction(cut + step), 'none');
  const settled = actor.sample(cut + .56);
  assert.equal(settled.spineFlex, 0);
  assert.equal(settled.hipShift, .045);
  assert.equal(settled.headRoll, .17);
});

test('the listening greeting keeps its handoff pose, loads the supporting foot and returns to the original stance', () => {
  const actor = new Controller();
  const listening = new Controller();
  assert.equal(actor.previewGreeting(1), true);
  assert.equal(listening.preview('listen', 1), true);
  assert.equal(actor.setState('idle', 2.41, null), false);
  actor.sample(2.41);
  assert.equal(actor.getAction(), 'listen');
  assert.equal(actor.previewGreeting(2.42), false);

  const handoff = 2.72;
  const atBow = actor.sample(handoff);
  assert.equal(actor.getAction(), 'greet');
  const expected = listening.sample(handoff);
  for (const key of Object.keys(neutral)) assert.ok(Math.abs(atBow[key] - expected[key]) < .001, key);

  const planted = actor.sample(handoff + .44);
  assert.ok(planted.hipShift > .34 && planted.spineFlex === 0);
  const deepest = actor.sample(handoff + 1.24);
  assert.ok(deepest.hipShift > .56 && deepest.nearKnee > deepest.farKnee && deepest.spineFlex > .95);
  const standing = stance(neutral);
  for (const pose of [atBow, planted, deepest, actor.sample(handoff + 2.16)]) {
    const placed = stance(pose);
    for (const side of ['near', 'far']) {
      assert.deepEqual(placed[side].sole, standing[side].sole);
      assert.deepEqual(placed[side].ankle, standing[side].ankle);
    }
  }
  const done = actor.sample(handoff + 3);
  assert.equal(actor.getAction(), 'none');
  for (const key of channels) assert.equal(done[key], 0, key);
  assert.equal(done.spineFlex, 0);
});

test('stopped, replaced and skipped listening greetings never cue a delayed bow', () => {
  const cancellations = [
    ['stop', actor => actor.interrupt(1.6)],
    ['new request', actor => actor.setState('thinking', 1.6, 'next')],
    ['motion disabled', actor => actor.sample(1.6, 0)],
    ['another gesture', actor => actor.preview('nod', 1.6)],
    ['standalone listening', actor => actor.preview('listen', 1.6)],
  ];
  for (const [reason, cancel] of cancellations) {
    const actor = new Controller();
    assert.equal(actor.previewGreeting(1), true);
    actor.sample(1.5);
    cancel(actor);
    actor.sample(2.8);
    assert.notEqual(actor.getAction(), 'greet', reason);
    assert.equal(actor.sample(5.2).spineFlex, 0, reason);
  }

  const hidden = new Controller();
  hidden.previewGreeting(1);
  hidden.sample(1.5);
  assert.equal(hidden.sample(4.05).spineFlex, 0);
  assert.equal(hidden.getAction(), 'none');

  const actor = new Controller();
  actor.previewGreeting(1);
  actor.sample(2.72);
  const beforeRequest = actor.sample(3.92);
  assert.ok(beforeRequest.spineFlex > .95);
  actor.setState('thinking', 3.92, 'next');
  assert.equal(actor.getAction(), 'none');
  assert.ok(Math.abs(actor.sample(3.92).spineFlex - beforeRequest.spineFlex) < .001);
  assert.equal(actor.sample(4.5).spineFlex, 0);
});

test('a spoken greeting drives the same lower-body channels through the audio cue', () => {
  const actor = new Controller();
  const cue = { source: 'audio', requestId: 'greeting', segmentId: 'segment-1', playbackEpoch: 1,
    state: 'playing', position: 0, duration: 4.5, intent: 'greet', emphasis: .34 };
  assert.equal(actor.setState('speaking', 1, cue.requestId), true);
  assert.equal(actor.playback(cue, 1), true);
  assert.equal(actor.playback({ ...cue, position: 1.53 }, 2.53), true);
  const pose = actor.sample(2.53);
  assert.ok(pose.hipShift > .4 && pose.nearKnee > .35);
  assert.ok(pose.nearKnee > pose.farKnee && pose.nearAnkle > pose.farAnkle);
  for (const key of channels) assert.equal(actor.sample(2.54, 0)[key], 0);
});
