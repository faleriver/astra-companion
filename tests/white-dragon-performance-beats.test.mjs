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

const { whiteDragonPerformanceActions: actions, whiteDragonPerformanceBeats: beats,
  whiteDragonPerformanceChannels: channels, sampleWhiteDragonPerformance: sample,
  sampleWhiteDragonPerformanceEdit: edit, neutralWhiteDragonPerformancePose: neutral } = load(utility('white-dragon-performance-motion'));
const { whiteDragonLocalPerformancePoses: localPoses } = load(utility('white-dragon-local-performance-poses'));

test('all gestures expose ordered visible keys and breakdowns with a whole-body intent', () => {
  assert.equal(Object.keys(beats).length, actions.length);
  for (const { id, duration } of actions) {
    let previous = 0;
    const kinds = new Set();
    for (const { seconds, kind, label, intent } of beats[id]) {
      assert.ok(seconds > previous && seconds < duration, id);
      assert.match(label, /\p{Script=Han}/u);
      assert.match(intent, /\p{Script=Han}/u);
      assert.deepEqual(Object.keys(sample(id, seconds)), Object.keys(neutral));
      previous = seconds;
      kinds.add(kind);
    }
    assert.deepEqual([...kinds].sort(), ['breakdown', 'key'], id);
  }
  assert.equal(new Set(channels.map(channel => channel.id)).size, channels.length);
  for (const { id, min, max } of channels) {
    assert.ok(Object.hasOwn(neutral, id) && min <= 0 && max > 0, id);
  }
});

test('the main gesture checkpoints distinguish gaze lead, support, accent, and follow-through', () => {
  const [gaze, weight, bow, rise, look] = beats.greet.map(({ seconds }) => sample('greet', seconds));
  assert.ok(gaze.gazeX > .4 && gaze.spineFlex === 0);
  assert.ok(weight.hipShift > .5 && weight.spineFlex < .3 && weight.nearKnee > weight.farKnee);
  assert.ok(bow.spineFlex === 1 && bow.gazeY < -.65);
  // The accepted shallow greeting preserves the original arm and cuff;
  // palm-up explanation owns the separate arm gesture.
  assert.equal(bow.upperArm, 0);
  assert.equal(bow.forearm, 0);
  assert.equal(bow.wrist, 0);
  assert.ok(rise.hipShift === bow.hipShift && rise.spineFlex < bow.spineFlex);
  assert.ok(look.gazeY > 0 && look.spineFlex < .03);

  const [nodPrepare, nodAccent, nodRelease] = beats.nod.map(({ seconds }) => sample('nod', seconds));
  assert.ok(nodPrepare.headPitch < 0 && nodAccent.headPitch > .8 && nodRelease.headPitch < 0);
  for (const pose of [nodPrepare, nodAccent, nodRelease]) assert.equal(pose.spineFlex + pose.hipShift, 0);

  const [lead, left, blink, right, returnGaze] = beats['look-around'].map(({ seconds }) => sample('look-around', seconds));
  assert.ok(lead.gazeX < -.9 && Math.abs(lead.headYaw) < .1);
  assert.ok(left.headYaw < -.65 && right.headYaw > .65);
  assert.ok(blink.leftBlink > .8 && Math.abs(returnGaze.gazeX) < .3);

  const [anticipate, riseFirst, land, riseSecond, settle] = beats.delight.map(({ seconds }) => sample('delight', seconds));
  assert.ok(anticipate.spineFlex > 0 && riseFirst.spineFlex < riseSecond.spineFlex && riseSecond.spineFlex < 0);
  assert.ok(land.nearKnee > riseFirst.nearKnee && land.farKnee > riseFirst.farKnee);
  assert.ok(land.tail > riseFirst.tail && settle.tail > 0);
  assert.ok(riseFirst.headRoll > .3 && riseSecond.headRoll < -.35);
  assert.ok(riseSecond.leftBlink < .15 && riseSecond.rightBlink < .15 && riseSecond.shrug < riseFirst.shrug * .35);
  for (let seconds = .72; seconds < 2.18; seconds += .01) {
    const before = sample('delight', seconds), after = sample('delight', seconds + .01);
    assert.ok(after.wing <= before.wing + 1e-12 && after.tail <= before.tail + 1e-12);
  }
});

test('pose correction is local, continuous at adjacent marks, and leaves the base layer unmodified', () => {
  const [start, key, end, other] = beats.greet;
  const offsets = [{ seconds: key.seconds, offsets: { headPitch: .2, nearKnee: -.06 } }];
  const delta = time => edit('greet', time, offsets).headPitch - sample('greet', time).headPitch;
  assert.ok(Math.abs(delta(key.seconds) - .2) < 1e-10);
  assert.ok(Math.abs(delta((start.seconds + key.seconds) / 2) - .1) < 1e-10);
  assert.ok(Math.abs(delta((key.seconds + end.seconds) / 2) - .1) < 1e-10);
  for (const time of [start.seconds, end.seconds, other.seconds, 0, 2.98]) {
    assert.deepEqual(edit('greet', time, offsets), sample('greet', time));
  }
  const step = .0001;
  for (const time of [start.seconds, key.seconds, end.seconds]) {
    assert.ok(Math.abs((delta(time + step) - delta(time - step)) / (2 * step)) < .001);
  }
  assert.equal(edit('greet', key.seconds, offsets).hipShift, sample('greet', key.seconds).hipShift);
  assert.ok(Math.abs(edit('greet', key.seconds, offsets).nearKnee - sample('greet', key.seconds).nearKnee + .06) < 1e-10);
});

test('local acting poses keep feet separate and give shy and listening different readable beats', () => {
  for (const [action, keys] of Object.entries(localPoses)) {
    for (const { seconds, offsets } of keys) {
      assert.ok(beats[action].some(beat => beat.seconds === seconds), `${action} ${seconds}`);
      for (const channel of ['hipShift', 'hipTurn', 'nearKnee', 'farKnee', 'nearAnkle', 'farAnkle']) {
        assert.equal(offsets[channel], undefined, channel);
      }
    }
  }

  const shyLead = sample('shy', .24), shyHold = sample('shy', 1.28), glance = sample('shy', 2.24);
  assert.ok(shyLead.gazeX < -.60 && shyLead.gazeY < -.40 && shyLead.headPitch < .08);
  assert.ok(shyHold.headPitch > .60 && shyHold.gazeY < -.60 && Math.abs(shyHold.headYaw) < .30);
  assert.ok(glance.gazeX > .45 && glance.gazeY > .04 && glance.headPitch > .15);

  const listenLead = sample('listen', .20), listenHold = sample('listen', .98);
  const blink = sample('listen', 1.41), reopen = sample('listen', 1.71), acknowledge = sample('listen', 2.28);
  assert.ok(listenLead.gazeX > .39 && listenLead.lean < .02);
  for (const pose of [listenHold, blink, reopen]) {
    assert.ok(pose.gazeX > .36 && pose.lean < .13 && pose.spineFlex < .03);
  }
  assert.ok(blink.leftBlink > .8 && blink.rightBlink > .8 && reopen.leftBlink < .05);
  assert.ok(acknowledge.headPitch > .30 && acknowledge.headPitch < .35 && acknowledge.spineFlex < .03);
});

test('edits preserve neutral endpoints and ignore out-of-range marks and non-editable channels', () => {
  const { seconds } = beats.nod[1];
  const offsets = [{ seconds: 0, offsets: { lean: 1 } }, { seconds: 1.38, offsets: { lean: 1 } },
    { seconds, offsets: { headPitch: 2, leftBlink: -3, gazeY: Infinity, bow: 1 } }];
  const corrected = edit('nod', seconds, offsets);
  assert.equal(corrected.headPitch, 1);
  assert.equal(corrected.leftBlink, 0);
  assert.equal(corrected.gazeY, sample('nod', seconds).gazeY);
  assert.equal(corrected.bow, 0);
  for (const time of [0, 1.38, NaN, Infinity]) assert.equal(edit('nod', time, offsets), neutral);
  assert.equal(edit('toString', 1, offsets), neutral);
  assert.equal(edit('nod', seconds, []).headPitch, sample('nod', seconds).headPitch);
});
