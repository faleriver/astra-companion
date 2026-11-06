import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/renderer/src/utils/white-dragon-gentle-greeting.ts', import.meta.url), 'utf8');
const exports = {};
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText, { exports });
const { createGentleGreeting, gentleGreetingDuration, sampleDragonGreeting } = exports;

const interruptionTimes = [.15, .45, .75, 1.15, 1.45, 1.85, 2.35];
const armChannels = ['shoulder', 'elbow', 'palm'];

function assertNeutral(pose) {
  for (const [name, value] of Object.entries(pose)) assert.equal(value, 0, name);
}

function assertContinuousAt(controller, time, change = () => {}) {
  const step = 1e-5;
  const before2 = controller.sample(time - 2 * step);
  const before1 = controller.sample(time - step);
  const current = controller.sample(time);
  change();
  assert.deepEqual(controller.sample(time), current);
  const after1 = controller.sample(time + step);
  const after2 = controller.sample(time + 2 * step);
  for (const name of Object.keys(current)) {
    const incoming = (3 * current[name] - 4 * before1[name] + before2[name]) / (2 * step);
    const outgoing = (-3 * current[name] + 4 * after1[name] - after2[name]) / (2 * step);
    assert.ok(Math.abs(incoming - outgoing) < 1e-5, `${name} velocity at ${time}s: ${incoming} -> ${outgoing}`);
  }
}

test('notice leads the lift and returns to the exact initial pose in three seconds', () => {
  assert.equal(gentleGreetingDuration, 3);
  for (const direction of [-1, 1]) {
    const start = 21.2;
    const controller = createGentleGreeting();
    const sample = elapsed => controller.sample(start + elapsed);
    controller.start(start, direction);

    assertNeutral(sample(-.1));
    assertNeutral(sample(0));
    assert.ok(direction * sample(.10).gazeX > .1);
    assert.equal(sample(.10).yaw, 0);
    assert.equal(sample(.10).hair, 0);
    assert.ok(direction * sample(.26).yaw > .01);
    assert.equal(sample(.30).shoulder, 0);
    assert.ok(sample(.36).shoulder < 0);
    assert.equal(sample(.36).elbow, 0);
    assert.ok(sample(.75).elbow < -.05);
    assert.ok(sample(.93).elbow < -.12);
    assert.ok(direction * sample(2.4).yaw > .04);
    assertContinuousAt(controller, start + 2.95);
    assertNeutral(sample(2.95));
    for (const fps of [30, 60]) assertNeutral(sample(gentleGreetingDuration - 1 / fps));
    assertNeutral(sample(3));
    assertNeutral(sample(4));
  }
});

test('the authored timeline is pure, centered on request, and safe at and beyond its edges', () => {
  for (const direction of [-1, 0, 1]) {
    for (const age of [-1, NaN, -Infinity, 0, 3, 15, Infinity]) {
      assertNeutral(sampleDragonGreeting(age, direction));
    }
    for (const age of [.25, .35, .60, .90, .95, 1.55, 1.65, 2.10, 2.20, 2.65]) {
      const sampled = sampleDragonGreeting(age, direction);
      assert.deepEqual(sampled, sampleDragonGreeting(age, direction));
      for (const [name, value] of Object.entries(sampled)) {
        const before = sampleDragonGreeting(age - 1e-5, direction)[name];
        const after = sampleDragonGreeting(age + 1e-5, direction)[name];
        assert.ok(Math.abs(value - before) < 1e-4 && Math.abs(value - after) < 1e-4, `${name} at ${age}s`);
      }
    }
  }
  const centered = sampleDragonGreeting(.5, 0);
  assert.equal(centered.gazeX, 0);
  assert.equal(centered.yaw, 0);
  assert.ok(centered.gazeY > 0);
  assert.ok(centered.shoulder < 0);
});

test('the palm makes two small alternating waves while the upper arm holds its lift', () => {
  const controller = createGentleGreeting();
  controller.start(0);
  for (const [time, direction] of [[1.00, -1], [1.15, 1], [1.31, -1], [1.46, 1]]) {
    const pose = controller.sample(time);
    assert.ok(direction * pose.palm > .09 && Math.abs(pose.palm) < .13);
    assert.ok(direction * pose.palm > direction * controller.sample(time - .035).palm);
    assert.ok(direction * pose.palm > direction * controller.sample(time + .035).palm);
    assert.ok(pose.shoulder > -.08 && pose.shoulder < -.06);
    assert.ok(pose.elbow > -.13 && pose.elbow < -.11);
  }
});

test('the sleeve follows the wrist and hair and tail continue into settle', () => {
  const controller = createGentleGreeting();
  controller.start(0);
  assert.equal(controller.sample(.31).sleeve, 0);
  // The first full outward swing has peak wrist speed at 1.075s.
  assert.ok(controller.sample(1.15).sleeve < controller.sample(1.075).sleeve - .035);
  const settling = controller.sample(2.4);
  for (const name of armChannels) assert.equal(settling[name], 0, name);
  assert.ok(Math.abs(settling.sleeve) > .001);
  const afterHead = controller.sample(2.8);
  assert.equal(afterHead.yaw, 0);
  assert.ok(Math.abs(afterHead.hair) > .005);
  assert.ok(Math.abs(afterHead.tail) > .0005);
});

test('all seven interruptions preserve position and velocity and recover without a new lift', () => {
  for (const time of interruptionTimes) {
    const controller = createGentleGreeting();
    controller.start(0);
    assertContinuousAt(controller, time, () => controller.cancel(time));
    for (let index = 0; index <= 54; index++) {
      const current = controller.sample(time + index / 60);
      const next = controller.sample(time + (index + 1) / 60);
      for (const name of armChannels) {
        if (time === .15) assert.equal(current[name], 0, name);
        if (time >= 1.85) assert.ok(Math.abs(next[name]) <= Math.abs(current[name]), `${name} lifted during recovery`);
      }
    }
    assert.ok(Object.values(controller.sample(time + .89)).every(value => Math.abs(value) < 1e-5));
    assertContinuousAt(controller, time + .9);
    assertNeutral(controller.sample(time + .9));
  }
});

test('retriggering at all seven checkpoints joins the current pose and follows the new gaze direction', () => {
  for (const time of interruptionTimes) {
    const controller = createGentleGreeting();
    controller.start(0);
    assertContinuousAt(controller, time, () => controller.start(time, -1));
    assert.ok(controller.sample(time + .3).gazeX < -.5);
    assert.ok(controller.sample(time + .90).shoulder < -.07);
    assertNeutral(controller.sample(time + gentleGreetingDuration));
  }
});

test('a second greeting while the arm is up carries the lift into the next wave', () => {
  const controller = createGentleGreeting();
  controller.start(0);
  const repeatAt = 1.2;
  const firstLift = controller.sample(repeatAt);
  assertContinuousAt(controller, repeatAt, () => controller.start(repeatAt));
  for (let frame = 0; frame <= 54; frame++) {
    const pose = controller.sample(repeatAt + frame / 60);
    assert.ok(pose.shoulder < firstLift.shoulder * .65);
    assert.ok(pose.elbow < firstLift.elbow * .65);
  }
});

test('30 FPS and 60 FPS produce identical poses across playback, cancel, and restart', () => {
  function replay(fps, interrupt) {
    const controller = createGentleGreeting();
    controller.start(0);
    const samples = [];
    for (let frame = 0; frame <= 5 * fps; frame++) {
      const time = frame / fps;
      const previous = (frame - 1) / fps;
      if (interrupt && previous < 1.15 && time >= 1.15) controller.cancel(1.15);
      if (interrupt && previous < 1.85 && time >= 1.85) controller.start(1.85, -1);
      const pose = controller.sample(time);
      if (frame % (fps / 30) === 0) samples.push(pose);
    }
    return samples;
  }

  for (const interrupt of [false, true]) assert.deepEqual(replay(30, interrupt), replay(60, interrupt));
});

test('sampling stays deterministic after a frame drop or time spent hidden', () => {
  const regular = createGentleGreeting();
  const skipped = createGentleGreeting();
  regular.start(10);
  skipped.start(10);
  for (let frame = 0; frame <= 180; frame++) regular.sample(10 + frame / 60);
  for (const time of [10.25, 10.8, 11.67, 12.6]) {
    assert.deepEqual(skipped.sample(time), regular.sample(time));
  }
  assertNeutral(skipped.sample(90));
  assertNeutral(skipped.sample(NaN));
  assertNeutral(skipped.sample(-1));
  skipped.start(100);
  assertNeutral(skipped.sample(100));
  assert.deepEqual(skipped.sample(100.5), regular.sample(10.5));
});
