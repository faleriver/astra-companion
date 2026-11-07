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
const channels = ['hipShift', 'hipTurn', 'nearKnee', 'farKnee', 'nearAnkle', 'farAnkle'];

test('bow transfers weight first, then softens the near knee against the far support leg', () => {
  const ready = sample('greet', .20);
  assert.ok(ready.hipShift > .14 && Math.abs(ready.spineFlex) < .05);
  assert.ok(ready.hipShift > ready.hipTurn && ready.hipTurn > ready.nearAnkle);

  const hold = sample('greet', 1.24);
  assert.ok(hold.hipShift > .5 && hold.hipTurn > .25);
  assert.ok(hold.nearKnee > .44 && hold.farKnee > .15 && hold.farKnee < .23);
  assert.ok(hold.nearAnkle > .17 && hold.farAnkle > .08 && hold.farAnkle < .13);
  for (const key of channels) assert.equal(sample('greet', 2.98)[key], 0);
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
