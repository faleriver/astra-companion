import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = new URL('../src/renderer/src/utils/white-dragon-original-motion.ts', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const motion = {};
vm.runInNewContext(outputText, { exports: motion }, { filename: source.pathname });
const {
  whiteDragonOriginalActions: actions,
  neutralWhiteDragonOriginalPose: neutral,
  sampleWhiteDragonOriginalAction: sample,
  whiteDragonOriginalActionForActivity: forActivity,
} = motion;

test('each original gesture exposes one label and starts and ends at exact original pose', () => {
  assert.equal(actions.length, 12);
  assert.equal(new Set(actions.map(({ id }) => id)).size, actions.length);
  assert.equal(new Set(actions.map(({ label }) => label)).size, actions.length);
  for (const { id, label, detail, duration } of actions) {
    assert.match(label, /\p{Script=Han}/u);
    assert.match(detail, /\p{Script=Han}/u);
    for (const seconds of [-1, 0, duration, duration + .1, NaN, Infinity]) {
      assert.equal(sample(id, seconds), neutral);
    }
    assert.notDeepEqual(sample(id, duration * .4), neutral);
  }
  assert.equal(sample('unregistered', .3), neutral);
  assert.equal(sample('toString', .3), neutral);
});

test('original motion is bounded to a rigid image transform and small face cues', () => {
  const radians = 2.2 * Math.PI / 180;
  for (const { id, duration } of actions) {
    for (let frame = 0; frame <= Math.ceil(duration * 120); frame++) {
      const pose = sample(id, frame / 120);
      const { offsetX, offsetY, rotation, eyeX, eyeY, leftBlink, rightBlink, blush } = pose;
      assert.ok(Math.abs(offsetX) <= 3 && Math.abs(offsetY) <= 5 && Math.abs(rotation) <= radians, id);
      assert.ok(Math.abs(eyeX) <= .85 && Math.abs(eyeY) <= .75, id);
      for (const value of [leftBlink, rightBlink, blush]) assert.ok(value >= 0 && value <= 1, id);
      assert.deepEqual(Object.keys(pose), Object.keys(neutral));
    }
  }
});

test('the performance beats are distinguishable in timing and channels', () => {
  assert.ok(sample('greet', .38).eyeX > .3);
  assert.equal(sample('greet', .38).rotation, 0);
  assert.ok(sample('nod', .25).offsetY > 4);
  assert.ok(sample('curious', .79).rotation > .03);
  assert.ok(sample('look-around', .49).eyeX < -.8 && sample('look-around', 1.56).eyeX > .8);
  assert.ok(sample('wink', .33).rightBlink > .95 && sample('wink', .33).leftBlink < .1);
  assert.ok(sample('shy', 1.02).eyeY < -.5 && sample('shy', 1.02).blush > .8);
  assert.ok(sample('delight', .43).offsetY < -4 && sample('delight', .66).offsetY > .5 && sample('delight', .91).offsetY < -3);
  assert.ok(sample('proud', .64).eyeY > .4 && sample('proud', 1.57).eyeY > .4);
  assert.ok(sample('listen', 1.41).leftBlink > .8 && sample('listen', 1.41).rightBlink > .8);
  assert.ok(sample('ponder', 1.03).eyeX < -.6 && sample('ponder', 1.03).eyeY > .5);
  assert.ok(sample('warm', 1.34).blush > .4 && sample('warm', 1.34).offsetY === 0);
  assert.ok(sample('surprised', .23).eyeY > .7 && sample('surprised', .23).offsetY < -4);
});

test('sampling is independent of playback cadence and intensity is applied once', () => {
  for (const { id, duration } of actions) {
    const slow = Array.from({ length: Math.ceil(duration * 30) + 1 }, (_, frame) => sample(id, frame / 30));
    const fast = Array.from({ length: slow.length * 2 }, (_, frame) => sample(id, frame / 60));
    slow.forEach((pose, frame) => assert.deepEqual(pose, fast[frame * 2]));
    assert.equal(sample(id, .6, 0), neutral);
    assert.equal(sample(id, .6, NaN), neutral);
    const full = sample(id, .6), quiet = sample(id, .6, .24);
    for (const axis of Object.keys(neutral)) assert.equal(quiet[axis], full[axis] * .24);
    assert.deepEqual(sample(id, .6, 2), full);
  }
});

test('local activity transitions suggest a one-shot clip without idle drift', () => {
  assert.equal(forActivity('idle'), null);
  assert.equal(forActivity('listening'), 'listen');
  assert.equal(forActivity('thinking'), 'ponder');
  assert.equal(forActivity('speaking'), 'warm');
  for (const activity of ['listening', 'thinking', 'speaking']) {
    const { id, duration } = actions.find(action => action.id === forActivity(activity));
    assert.equal(sample(id, 0), neutral);
    assert.equal(sample(id, duration), neutral);
  }
});
