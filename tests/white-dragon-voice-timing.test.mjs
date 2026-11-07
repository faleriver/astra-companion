import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function load(source) {
  const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, require: path => load(new URL(`${path}.ts`, source)) });
  return exports;
}

const { WhiteDragonPerformanceController: Controller } = load(
  new URL('../src/renderer/src/utils/white-dragon-performance-controller.ts', import.meta.url),
);

function confirmation(duration) {
  const actor = new Controller();
  const cue = { source: 'audio', requestId: 'voice', segmentId: 'segment-1', playbackEpoch: 1,
    state: 'playing', position: 0, duration, intent: 'confirm', emphasis: .42 };
  assert.ok(actor.setState('speaking', .1, cue.requestId));
  const sample = (position, state = 'playing', at = 1 + position) => {
    assert.ok(actor.playback({ ...cue, position, state }, at));
    return actor.sample(at);
  };
  return { actor, cue, sample, start: duration * .42 - .33 };
}

test('1, 3 and 8 second voice clips preserve nod stroke and blink timing', () => {
  const samples = [1, 3, 8].map(duration => {
    const { actor, sample, start } = confirmation(duration);
    sample(0);
    assert.equal(actor.getAction(), 'none');
    const stroke = [.12, .25, .33, .41, .51].map(age => sample(start + age));
    assert.equal(actor.getAction(), 'nod');
    assert.ok(stroke[2].headPitch > .4 && stroke[2].rightBlink > .2);
    assert.equal(stroke[2].spineFlex, 0);
    sample(Math.min(duration, start + 1.39));
    assert.equal(actor.getAction(), 'none');
    return stroke;
  });
  for (const other of samples.slice(1)) for (let index = 0; index < other.length; index++) {
    for (const channel of ['headPitch', 'gazeY', 'leftBlink', 'rightBlink']) {
      assert.ok(Math.abs(other[index][channel] - samples[0][index][channel]) < .000001, channel);
    }
  }
});

test('a moving gaze channel has no speed fold at the candidate accent', () => {
  for (const duration of [1, 3, 8]) {
    const { sample, start } = confirmation(duration);
    sample(0);
    const peak = start + .33, step = .0001;
    const before = sample(peak - step).gazeY, at = sample(peak).gazeY, after = sample(peak + step).gazeY;
    const entry = (at - before) / step, exit = (after - at) / step;
    assert.ok(Math.abs(entry) > .1 && Math.abs(exit - entry) < .05, { duration, entry, exit });
  }
});

test('a short greeting picks a neck acknowledgement or no stroke instead of squeezing a bow', () => {
  for (const duration of [1, .45]) {
    const actor = new Controller();
    const cue = { source: 'audio', requestId: 'voice', segmentId: 'short-greet', playbackEpoch: 1,
      state: 'playing', position: 0, duration, intent: 'greet', emphasis: .34 };
    assert.ok(actor.setState('speaking', .1, cue.requestId));
    assert.ok(actor.playback(cue, 1));
    assert.ok(actor.playback({ ...cue, position: .34 }, 1.34));
    const pose = actor.sample(1.34);
    assert.equal(pose.spineFlex, 0);
    assert.equal(pose.hipShift, 0);
    assert.equal(pose.forearm, 0);
    assert.equal(actor.getAction(), duration === 1 ? 'nod' : 'none');
  }
});

test('pause and buffer hold semantic position while the in-flight blink releases', () => {
  for (const state of ['paused', 'waiting']) {
    const { actor, sample, start } = confirmation(3);
    sample(0);
    const position = start + .33;
    const before = sample(position);
    assert.ok(before.leftBlink > .25);
    const held = sample(position, state, 1 + position + .01);
    assert.equal(held.headPitch, before.headPitch);
    const relaxed = sample(position + .05, state, 1 + position + .5);
    assert.equal(relaxed.headPitch, before.headPitch);
    assert.equal(relaxed.leftBlink, 0);
    assert.equal(relaxed.rightBlink, 0);
    assert.equal(actor.getAction(), 'nod');
    const resumed = sample(position + .01, 'playing', 1 + position + .55);
    assert.equal(resumed.leftBlink, 0);
    assert.equal(resumed.rightBlink, 0);
    assert.ok(Math.abs(resumed.headPitch - before.headPitch) < .03);
  }
});

test('late metadata, seeking and stopping cannot replay an expired voice stroke', () => {
  const { actor, cue, sample, start } = confirmation(3);
  assert.ok(actor.playback({ ...cue, duration: undefined }, 1));
  assert.equal(actor.getAction(), 'none');
  sample(1.35);
  assert.equal(actor.getAction(), 'none');
  sample(1.55);
  assert.equal(actor.getAction(), 'none');

  const active = confirmation(3);
  active.sample(0);
  const before = active.sample(start + .33);
  const seekAt = 1 + start + .34;
  const seeking = active.sample(2.4, 'seeking', seekAt);
  assert.ok(Math.abs(seeking.headPitch - before.headPitch) < .01);
  active.sample(.3, 'playing', seekAt + .25);
  const settled = active.sample(.68, 'playing', seekAt + .65);
  assert.equal(settled.leftBlink, 0);
  assert.equal(active.actor.getAction(), 'none');
  assert.ok(active.actor.playback({ ...active.cue, position: .7, state: 'stopped' }, seekAt + .67));
  assert.equal(active.actor.getActivity(), 'listening');
  assert.equal(active.actor.playback({ ...active.cue, position: .75 }, seekAt + .72), false);
});
