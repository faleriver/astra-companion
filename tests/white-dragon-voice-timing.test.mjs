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
const { WhiteDragonDialogueCues: Cues, classifyWhiteDragonReply: classify } = load(
  new URL('../src/renderer/src/utils/white-dragon-dialogue-cues.ts', import.meta.url),
);

test('delivered replies favor relational meaning and discard quoted animation examples', () => {
  assert.equal(classify('我在这儿听，你慢慢讲。'), 'listen');
  assert.equal(classify('被你这么一夸，我都脸红了。'), 'shy');
  assert.equal(classify('我转过头看一眼。'), 'glance');
  assert.equal(classify('你看这样行吗？', ['shy']), 'shy');
  assert.equal(classify('> 我害羞了。\n\n首先看重试逻辑。'), 'explain');
  assert.equal(classify('`我在听`'), null);
  assert.equal(classify('听起来确实不容易。', ['happy']), 'concern');
});

test('the user cue is scoped to one accepted request and one reply segment', () => {
  let active = 'one';
  const cues = new Cues(id => id === active);
  cues.observeUser('one', '你笑起来真可爱。');
  assert.equal(cues.start('one', '谢谢你。', ['warm']).intent, 'shy');
  assert.equal(cues.start('one', '收到。').intent, 'confirm');
  active = 'two';
  cues.observeUser('two', '我想跟你聊点事。');
  cues.discardStale();
  cues.stop();
  active = 'three';
  assert.equal(cues.start('three', '好的。').intent, 'confirm');
  assert.equal(cues.start('two', '我在听。'), null);
});

test('delivered model emotion distinguishes identical wording and resists a generic warm tag', () => {
  const cues = new Cues(id => id === 'reply');
  for (const [tags, emotion, intent] of [
    [['happy', 'warm'], 'happy', 'happy'],
    [['happy', 'concerned'], 'concerned', 'concern'],
    [['proud', 'warm'], 'proud', 'proud'],
    [['focused'], 'focused', 'explain'],
  ]) {
    cues.text(cues.start('reply', '我明白。这对你意味着什么？', tags));
    assert.equal(cues.getSnapshot().modelEmotion, emotion);
    assert.equal(cues.getSnapshot().intent, intent);
  }
  const untagged = cues.start('reply', '太棒了！');
  assert.equal(untagged.modelEmotion, undefined);
  assert.equal(untagged.intent, null);
  assert.equal(cues.start('reply', '`happy`', ['happy']).modelEmotion, undefined);
  assert.equal(cues.start('reply', '', ['concerned']).modelEmotion, 'concerned');
  const empty = new Cues(id => id === 'empty');
  assert.equal(empty.start('empty', '', ['happy']).modelEmotion, undefined);
});

test('emotion gives the body a restrained posture and expires without retriggering text', () => {
  const actor = new Controller();
  const cue = { source: 'text', requestId: 'one', segmentId: 'one', playbackEpoch: 1,
    intent: 'happy', modelEmotion: 'happy' };
  actor.setState('text', 0, 'one');
  assert.ok(actor.observeEmotion(cue, .1));
  const joy = actor.sample(.8);
  assert.equal(actor.getEmotion(), 'happy');
  assert.ok(joy.wing > .08 && joy.headPitch < 0);
  assert.equal(actor.observeEmotion(cue, .85), false);
  assert.ok(actor.observeEmotion({ ...cue, intent: 'concern', modelEmotion: 'concerned',
    segmentId: 'two', playbackEpoch: 2 }, 1));
  const concern = actor.sample(1.7);
  assert.equal(actor.getEmotion(), 'concerned');
  assert.ok(concern.wing < 0 && concern.lean > 0 && concern.headPitch > 0);
  assert.equal(actor.observeEmotion(cue, 1.8), false);
  assert.equal(actor.sample(4.5).wing, 0);
});

test('voiced emotion waits for actual playback and cannot leak into a new turn', () => {
  const actor = new Controller();
  const cue = { source: 'audio', requestId: 'one', segmentId: 'one', playbackEpoch: 1,
    intent: 'shy', modelEmotion: 'shy', position: 0, duration: 2, emphasis: .5 };
  actor.setState('speaking', 0, 'one');
  assert.equal(actor.observeEmotion({ ...cue, state: 'waiting' }, .1), false);
  assert.equal(actor.getEmotion(), null);
  assert.ok(actor.observeEmotion({ ...cue, state: 'playing' }, .2));
  assert.ok(actor.sample(.65).blush > .12);
  actor.interrupt(.7, 'one');
  actor.setState('idle', .9, 'two');
  assert.equal(actor.observeEmotion({ ...cue, state: 'playing' }, 1), false);
  assert.equal(actor.getEmotion(), null);
});

test('an emotional beat leads with gaze, loads a planted stance and settles without restarting each clause', () => {
  const actor = new Controller();
  const cue = { source: 'text', requestId: 'one', segmentId: 'one', playbackEpoch: 1,
    intent: 'happy', modelEmotion: 'happy' };
  actor.setState('text', 0, 'one');
  actor.observeEmotion(cue, .1);
  const eyes = actor.sample(.24);
  assert.ok(eyes.gazeY > 0);
  assert.equal(eyes.wing, 0, 'the wings wait until the body has begun opening');
  assert.equal(eyes.hipShift, 0);
  const lifted = actor.sample(.70);
  assert.ok(lifted.hipShift > .02 && lifted.nearKnee > 0);
  assert.ok(lifted.wing > .10 && lifted.tail > 0);
  const hold = actor.sample(2.1);
  assert.equal(hold.hipShift, 0, 'the short support adjustment has finished');
  const beforeRenewal = actor.sample(2.2);
  assert.ok(actor.observeEmotion({ ...cue, playbackEpoch: 2, segmentId: 'two' }, 2.2));
  const renewed = actor.sample(2.2);
  for (const key of ['headPitch', 'gazeY', 'hipShift', 'wing', 'tail']) {
    assert.ok(Math.abs(renewed[key] - beforeRenewal[key]) < 1e-10, key);
  }
  assert.equal(actor.sample(2.8).hipShift, 0, 'a second clause keeps the held mood');
});

test('emotion release is continuous while each emotion has its own body beat', () => {
  const states = [
    ['happy', 'happy'], ['concerned', 'concern'], ['shy', 'shy'],
    ['curious', 'question'], ['proud', 'proud'], ['focused', 'explain'], ['warm', 'warm'],
  ];
  const signatures = new Set();
  for (const [modelEmotion, intent] of states) {
    const actor = new Controller();
    actor.setState('text', 0, 'one');
    actor.observeEmotion({ source: 'text', requestId: 'one', segmentId: 'one', playbackEpoch: 1,
      intent, modelEmotion }, .1);
    let previous = actor.sample(.1);
    const signature = [];
    for (let frame = 1; frame <= 240; frame++) {
      const at = .1 + frame / 60;
      const pose = actor.sample(at);
      for (const channel of ['headPitch', 'headRoll', 'gazeX', 'gazeY', 'lean', 'hipShift', 'wing', 'tail']) {
        assert.ok(Number.isFinite(pose[channel]) && Math.abs(pose[channel] - previous[channel]) < .045,
          `${modelEmotion} ${channel} at ${at}`);
      }
      if (frame === 45 || frame === 110) {
        signature.push(...['headPitch', 'headRoll', 'gazeX', 'lean', 'hipShift', 'wing'].map(channel => pose[channel].toFixed(3)));
      }
      previous = pose;
    }
    signatures.add(signature.join(','));
    assert.equal(actor.getEmotion(4.1), null);
  }
  assert.equal(signatures.size, states.length);
});

test('a changed emotion and a late renewal preserve pose and velocity at the handoff', () => {
  for (const [at, next] of [[1.2, 'concerned'], [2.95, 'happy']]) {
    const actor = new Controller();
    actor.setState('text', 0, 'one');
    const cue = { source: 'text', requestId: 'one', segmentId: 'one', playbackEpoch: 1,
      intent: 'happy', modelEmotion: 'happy' };
    actor.observeEmotion(cue, .1);
    const step = .0001;
    const before = actor.sample(at - step);
    const current = actor.sample(at);
    actor.observeEmotion({ ...cue, modelEmotion: next, intent: next === 'concerned' ? 'concern' : 'happy',
      playbackEpoch: 2, segmentId: 'two' }, at);
    const changed = actor.sample(at);
    const after = actor.sample(at + step);
    for (const channel of ['headPitch', 'gazeY', 'lean', 'hipShift', 'wing', 'tail']) {
      assert.ok(Math.abs(changed[channel] - current[channel]) < 1e-10, `${next} ${channel}`);
      const entry = (current[channel] - before[channel]) / step;
      const exit = (after[channel] - changed[channel]) / step;
      assert.ok(Math.abs(entry - exit) < .035, `${next} ${channel} speed ${entry} to ${exit}`);
    }
  }
});

test('short speech can play a small shy, listening or turning accent and hand off from the current pose', () => {
  for (const [intent, action, emphasis] of [['shy', 'shy', .49], ['listen', 'listen', .49], ['glance', 'look-around', .48]]) {
    const actor = new Controller();
    const duration = 1.86, position = duration * emphasis;
    const cue = { source: 'audio', requestId: intent, segmentId: 'one', playbackEpoch: 1,
      state: 'playing', position: 0, duration, intent, emphasis };
    assert.ok(actor.setState('speaking', .1, cue.requestId));
    assert.ok(actor.playback(cue, 1));
    assert.ok(actor.playback({ ...cue, position }, 1 + position));
    const before = actor.sample(1 + position);
    assert.equal(actor.getAction(), action);
    assert.equal(before.nearKnee, 0);
    assert.equal(before.spineFlex, 0);
    assert.equal(before.forearm, 0);
    assert.ok(actor.interrupt(1 + position, cue.requestId));
    const stopped = actor.sample(1 + position);
    for (const key of ['headPitch', 'headYaw', 'headRoll', 'gazeX', 'gazeY', 'blush']) {
      assert.ok(Math.abs(before[key] - stopped[key]) < .001, `${action} ${key}`);
    }
    assert.equal(actor.getActivity(), 'listening');
    assert.equal(actor.playback({ ...cue, position: position + .1 }, 1 + position + .1), false);
    assert.equal(actor.getAction(1.7 + position), 'none');
  }
});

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
