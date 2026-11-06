import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = new URL('../src/renderer/src/utils/white-dragon-coordinated-greeting.ts', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const clip = {};
vm.runInNewContext(outputText, { exports: clip }, { filename: source.pathname });
const {
  whiteDragonCoordinatedGreetingDuration: duration,
  whiteDragonCoordinatedGreetingKeys: keys,
  sampleWhiteDragonCoordinatedGreeting: sample,
  sampleWhiteDragonCoordinatedGreetingFrame: atFrame,
} = clip;

test('the 3.8s candidate reaches each named pose exactly and restores the original', () => {
  const beats = [
    ['K0', 0, 0, 0], ['K1', .6, .3, 0], ['K2', 1.2, 1, .12],
    ['K3', 1.8, .64, 1], ['K4', 2.8, .08, .15], ['K5', 3.8, 0, 0],
  ];
  assert.equal(duration, 3.8);
  assert.deepEqual(Array.from(keys, key => [key.id, key.seconds, key.leg, key.arm]), beats);
  for (const [, seconds, leg, arm] of beats) {
    assert.equal(sample(seconds).leg, leg);
    assert.equal(sample(seconds).arm, arm);
  }
  for (const seconds of [-1, 0, duration, duration + 1, NaN]) {
    assert.deepEqual(sample(seconds), sample(0));
  }
  assert.deepEqual(Object.values(sample(duration).face), [0, 0, 0]);
});

test('joint curves stay between their neighboring keys with continuous velocity', () => {
  for (const axis of ['leg', 'arm']) {
    for (const [index, before] of keys.entries()) {
      const after = keys[index + 1];
      if (!after) break;
      const min = Math.min(before[axis], after[axis]);
      const max = Math.max(before[axis], after[axis]);
      for (let step = 0; step <= 120; step++) {
        const value = sample(before.seconds + (after.seconds - before.seconds) * step / 120)[axis];
        assert.ok(value >= min - 1e-12 && value <= max + 1e-12, `${axis} at ${before.id}+${step}: ${value}`);
      }
    }
    for (const key of keys) {
      const atKey = sample(key.seconds)[axis];
      const incoming = (atKey - sample(key.seconds - 1e-6)[axis]) / 1e-6;
      const outgoing = (sample(key.seconds + 1e-6)[axis] - atKey) / 1e-6;
      assert.ok(Math.abs(incoming - outgoing) < 1e-5, `${axis} at ${key.id}`);
    }
  }
  assert.ok(sample(.6001).leg > .30005, 'weight transfer keeps moving through K1');
  assert.ok(sample(2.8001).arm < .14998, 'arm keeps moving through K4');
});

test('the eye accent leads the first body beat and resolves to the authored gaze', () => {
  assert.equal(sample(.24).face.eyeX, .28);
  assert.ok(sample(.24).leg < .1);
  assert.equal(sample(.24).arm, 0);
  assert.ok(sample(1.8).face.blush > sample(.6).face.blush);
  assert.deepEqual(sample(duration).face, sample(0).face);
});

test('30 and 60 Hz are sampled by independent frame indices on the shared clock', () => {
  const take = hz => Array.from({ length: duration * hz + 1 }, (_, frame) => atFrame(frame, hz));
  const slow = take(30);
  const fast = take(60);
  assert.equal(slow.length, 115);
  assert.equal(fast.length, 229);
  for (let frame = 0; frame < slow.length; frame++) {
    assert.deepEqual(slow[frame], fast[frame * 2]);
  }
  assert.notDeepEqual(fast[37], slow[18]);
  assert.notDeepEqual(fast[37], slow[19]);
  assert.throws(() => atFrame(1.2, 60), /Invalid coordinated greeting capture/);
  assert.throws(() => atFrame(1, 24), /Invalid coordinated greeting capture/);
});
