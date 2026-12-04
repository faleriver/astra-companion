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
  vm.runInNewContext(outputText.replaceAll('import.meta.url', JSON.stringify(source.href)),
    { exports, require: path => path.endsWith('.json')
      ? { default: JSON.parse(readFileSync(new URL(path, source), 'utf8')) }
      : load(new URL(`${path}.ts`, source)) }, { filename: source.pathname });
  return exports;
}

const { whiteDragonOriginalActions } = load(utility('white-dragon-original-motion'));
const { whiteDragonPerformanceActions: actions, sampleWhiteDragonPerformance: sample,
  neutralWhiteDragonPerformancePose: neutral } = load(utility('white-dragon-performance-motion'));
const { sampleWhiteDragonPerformanceSurface: surface } = load(utility('white-dragon-performance-renderer'));
const { sampleWhiteDragonDialogue: dialogue } = load(new URL('../performance-lab/dialogue.ts', import.meta.url));
const { WhiteDragonPerformanceController: Controller } = load(utility('white-dragon-performance-controller'));
const { sampleWhiteDragonStance: stance, paintWhiteDragonStance, stancePlate } = load(utility('white-dragon-stance'));
const { bindWhiteDragonHead, prepareWhiteDragonHead, whiteDragonHeadSource,
  whiteDragonHeadLandmarks: landmarks } = load(utility('white-dragon-head-keyforms'));
const { dragonArtworkCrop: { width: artWidth, height: artHeight } } = load(utility('white-dragon-rig'));

test('all original actions expose bounded tracks and return exactly to the source pose', () => {
  assert.deepEqual(Array.from(actions, action => action.id), Array.from(whiteDragonOriginalActions, action => action.id));
  for (const { id, label, detail, duration } of actions) {
    assert.match(label, /\p{Script=Han}/u);
    assert.match(detail, /\p{Script=Han}/u);
    for (const seconds of [-1, 0, duration, duration + .1, Infinity, NaN]) assert.equal(sample(id, seconds), neutral);
    assert.notDeepEqual(sample(id, duration * .4), neutral);
    for (let frame = 0; frame <= Math.ceil(duration * 120); frame++) {
      const pose = sample(id, frame / 120);
      assert.deepEqual(Object.keys(pose), Object.keys(neutral));
      assert.ok(Object.values(pose).every(value => Number.isFinite(value) && Math.abs(value) <= 1), id);
      assert.ok(pose.leftBlink >= 0 && pose.rightBlink >= 0 && pose.blush >= 0, id);
      if (frame % 4 === 0) assert.deepEqual(pose, sample(id, frame / 4 / 30));
    }
  }
  for (const id of ['unregistered', 'toString', '__proto__']) assert.equal(sample(id, 1), neutral);
});

test('the side bow anticipates with the eyes, holds its apex and recovers in stages', () => {
  const anticipation = sample('greet', .23);
  assert.ok(anticipation.gazeX > .4 && Math.abs(anticipation.spineFlex) < .07 && Math.abs(anticipation.lean) < .07);
  for (const seconds of [1.10, 1.24, 1.40]) {
    const pose = sample('greet', seconds);
    assert.equal(pose.spineFlex, 1);
    assert.ok(pose.turn > .45 && pose.lean > .5 && pose.gazeY < -.65);
  }
  const recovering = sample('greet', 2.08);
  assert.ok(recovering.gazeY > .1 && recovering.spineFlex < .3 && recovering.settle < -.2);
  assert.ok(sample('greet', 2.38).settle > .1);
});

test('other reactions use distinct timing, asymmetry and attention beats', () => {
  assert.ok(sample('nod', .33).headPitch > .8 && sample('nod', .65).headPitch < 0);
  assert.ok(sample('curious', .23).gazeX > .7 && sample('curious', .92).headRoll > .65);
  assert.ok(sample('look-around', .23).gazeX < -.9 && sample('look-around', 1.35).gazeX > .9);
  assert.ok(sample('look-around', 1.35).headYaw < 0);
  assert.ok(sample('wink', .36).rightBlink === 1 && sample('wink', .36).leftBlink < .08);
  assert.ok(sample('shy', 1.5).gazeY < -.6 && sample('shy', 1.5).blush > .9 && sample('shy', 2.24).gazeX > 0);
  assert.ok(sample('delight', .46).spineFlex < -.3 && sample('delight', .67).spineFlex > .15 && sample('delight', .94).spineFlex < -.25);
  assert.ok(sample('proud', 1.60).headPitch < -.6 && sample('proud', 1.60).spineFlex < -.4 && sample('proud', 1.60).breath > .5);
  assert.ok(sample('listen', 1.4).leftBlink > .8 && sample('listen', 1.4).rightBlink > .8);
  assert.ok(sample('ponder', 1.03).gazeY > .6 && sample('ponder', 2.57).gazeX > 0);
  assert.ok(sample('warm', 1.03).leftBlink > .6 && sample('warm', 1.8).shrug < -.3);
  assert.ok(sample('surprised', .29).shrug > .75 && sample('surprised', .74).rightBlink > .8);
});

function inverseHeadDelta([x, y], transform) {
  const [dx, dy] = whiteDragonHeadSource(bindWhiteDragonHead(x / artWidth, y / artHeight), transform);
  return [dx * artWidth, dy * artHeight];
}

test('registered turn reshapes each eye and leads with the nose in both directions', () => {
  for (const direction of [-1, 1]) {
    const turn = prepareWhiteDragonHead({ ...neutral, headYaw: direction });
    const near = direction > 0 ? landmarks.leftEye : landmarks.rightEye;
    const far = direction > 0 ? landmarks.rightEye : landmarks.leftEye;
    const displacement = landmark => -direction * inverseHeadDelta(landmark, turn)[0];
    const sourceWidth = ([x, y]) => 12 + inverseHeadDelta([x + 6, y], turn)[0] - inverseHeadDelta([x - 6, y], turn)[0];
    assert.ok(displacement(landmarks.nose) > displacement(far) + 3);
    assert.ok(displacement(far) > displacement(near) + 1);
    assert.ok(displacement(landmarks.frontHair) < displacement(far));
    assert.ok(sourceWidth(far) > sourceWidth(near) + .65);
  }
});

test('nod projects the head, leaves the chest fixed and returns to exact neutral', () => {
  const chest = [429, 324];
  for (let frame = 0; frame <= 83; frame++) {
    const pose = sample('nod', frame / 60);
    for (const channel of ['spineFlex', 'lean', 'turn', 'breath', 'shrug', 'hipShift', 'nearKnee', 'farKnee']) {
      assert.equal(pose[channel], 0, channel);
    }
    assert.deepEqual(inverseHeadDelta(chest, prepareWhiteDragonHead(pose)), [0, 0]);
    assert.deepEqual(Array.from(surface(chest[0] / artWidth, chest[1] / artHeight, pose)), [chest[0] / artWidth, chest[1] / artHeight]);
  }
  const peak = prepareWhiteDragonHead(sample('nod', .33));
  assert.ok(inverseHeadDelta(landmarks.nose, peak)[1] < -10);
  assert.ok(inverseHeadDelta(landmarks.chin, peak)[1] < -5);
  assert.ok(inverseHeadDelta(landmarks.frontHair, peak)[1] > -5);
  assert.equal(prepareWhiteDragonHead(sample('nod', 1.38)), undefined);
});

test('head key forms keep continuous geometry at the hair and collar boundaries', () => {
  const directions = [-1, 1];
  const poses = directions.flatMap(headPitch => directions.flatMap(headYaw =>
    directions.map(headRoll => ({ headPitch, headYaw, headRoll }))));
  const roll = prepareWhiteDragonHead({ ...neutral, headRoll: 1 });
  assert.deepEqual(inverseHeadDelta(landmarks.neck, roll), [0, 0]);
  for (const pose of poses) {
    const shape = prepareWhiteDragonHead(pose);
    for (let y = 5; y <= 310; y += 5) for (let x = 205; x <= 650; x += 5) {
      const [u, v] = inverseHeadDelta([x, y], shape);
      const [a, b] = inverseHeadDelta([x + 1, y], shape);
      const [c, d] = inverseHeadDelta([x, y + 1], shape);
      assert.ok((1 + a - u) * (1 + d - v) - (b - v) * (c - u) > .40, `${x},${y}`);
    }
  }
});

test('shoes and hem stay anchored and the sampled upper surface does not fold', () => {
  const anchors = [[.44, .97], [.52, .93], [.91, .94]];
  for (const { id, duration } of actions) for (let index = 0; index <= Math.ceil(duration * 30); index++) {
    const pose = sample(id, index / 30);
    for (const [x, y] of anchors) assert.deepEqual(Array.from(surface(x, y, pose)), [x, y], id);
    for (let y = .04; y <= .61; y += .05) for (let x = .07; x < 1; x += .07) {
      const [u, v] = surface(x, y, pose);
      const [a, b] = surface(x + .001, y, pose);
      const [c, d] = surface(x, y + .001, pose);
      assert.ok(((a - u) * (d - v) - (b - v) * (c - u)) * 1e6 > .40, `${id} at ${x},${y}`);
    }
  }
});

test('a shallow bow preserves chest-waist height instead of crumpling above the planted legs', () => {
  // A positive Jacobian only rules out inversion. It previously allowed the
  // skirt slit to collapse to roughly 63% height while the soles stayed still.
  const probes = [[415, 591, .94], [490, 565, .94], [390, 664, .90]];
  const mapped = (x, y, pose) => {
    const [u, v] = surface(x / artWidth, y / artHeight, pose);
    return [u * artWidth, v * artHeight];
  };
  for (let frame = 0; frame <= 90; frame++) {
    const pose = sample('greet', frame / 30);
    for (const [x, y, minHeight] of probes) {
      const [u, v] = mapped(x, y, pose);
      const [a, b] = mapped(x + 1, y, pose), [c, d] = mapped(x, y + 1, pose);
      const A = a - u, B = b - v, C = c - u, D = d - v, determinant = A * D - B * C;
      const width = Math.hypot(D, B) / determinant, height = Math.hypot(C, A) / determinant;
      assert.ok(determinant > 0 && width >= .92 && height >= minHeight,
        `${frame / 30}s at ${x},${y}: displayed width=${width}, height=${height}`);
    }
  }
});

test('the shallow greeting keeps the visible wrist and sleeve transition from folding', () => {
  // Regression for the visible wrist/sleeve edge missed by the broad grid.
  // The previous combined counter-gesture inverted this source region even
  // though it still passed the coarse whole-body determinant check.
  const points = [[720, 659], [725, 662], [730, 665], [695, 676]];
  const mapped = (x, y, pose) => {
    const [u, v] = surface(x / artWidth, y / artHeight, pose);
    return [u * artWidth, v * artHeight];
  };
  for (let frame = 0; frame <= 90; frame++) {
    const pose = sample('greet', frame / 30);
    for (const [x, y] of points) {
      const [u, v] = mapped(x, y, pose);
      const [a, b] = mapped(x + 1, y, pose), [c, d] = mapped(x, y + 1, pose);
      const determinant = (a - u) * (d - v) - (b - v) * (c - u);
      assert.ok(determinant >= .50, `${frame / 30}s at ${x},${y}: ${determinant}`);
    }
  }
});

test('a planted bow moves the pelvis and both knees, with fixed ankle and sole coordinates', () => {
  const rest = stance(neutral);
  let kneeTravel = 0;
  for (let frame = 0; frame <= 179; frame++) {
    const pose = stance(sample('greet', frame / 60));
    assert.deepEqual(pose.near.ankle, rest.near.ankle);
    assert.deepEqual(pose.far.ankle, rest.far.ankle);
    assert.deepEqual(pose.near.sole, rest.near.sole);
    assert.deepEqual(pose.far.sole, rest.far.sole);
    kneeTravel = Math.max(kneeTravel, Math.hypot(pose.near.knee[0] - rest.near.knee[0], pose.near.knee[1] - rest.near.knee[1]));
  }
  const apex = stance(sample('greet', 1.24));
  assert.ok(apex.dx > 10 && apex.roll > .008 && kneeTravel > 6);
  assert.ok(apex.far.knee[0] > rest.far.knee[0] && apex.near.ankleFlex > apex.far.ankleFlex);
  assert.deepEqual(stance(sample('greet', 2.98)), rest);
});

test('quiet idle weight changes keep both soles planted and honor the existing intensity control', () => {
  const actor = new Controller();
  const reduced = new Controller();
  const disabled = new Controller();
  const rest = stance(neutral);
  let minWeight = 0, maxWeight = 0, minTail = 0, maxTail = 0;
  for (let frame = 0; frame <= 45 * 30; frame++) {
    const at = frame / 30;
    const pose = actor.sample(at);
    const quiet = reduced.sample(at, .24);
    const planted = stance(pose);
    assert.deepEqual(planted.near.ankle, rest.near.ankle);
    assert.deepEqual(planted.far.ankle, rest.far.ankle);
    assert.deepEqual(planted.near.sole, rest.near.sole);
    assert.deepEqual(planted.far.sole, rest.far.sole);
    assert.ok(Math.abs(pose.hipShift) <= .034 && Math.abs(pose.breath) < .08);
    if (at > .6) assert.ok(Math.abs(quiet.hipShift - pose.hipShift * .24) < 1e-10);
    assert.equal(Object.values(disabled.sample(at, 0)).some(value => value !== 0), false);
    minWeight = Math.min(minWeight, pose.hipShift);
    maxWeight = Math.max(maxWeight, pose.hipShift);
    minTail = Math.min(minTail, pose.tail);
    maxTail = Math.max(maxTail, pose.tail);
  }
  assert.ok(minWeight < -.03 && maxWeight > .03);
  assert.ok(minTail < -.016 && maxTail > .016);
  const before = actor.sample(45.01);
  actor.setState('listening', 45.01);
  const change = actor.sample(45.01);
  assert.ok(Math.abs(before.hipShift - change.hipShift) < 1e-8);
  assert.ok(Math.abs(actor.sample(46).hipShift - .045) < .001);
});

test('emotional support changes keep both ankles and soles planted through preparation and recovery', () => {
  const rest = stance(neutral);
  for (const [emotion, intent] of [
    ['happy', 'happy'], ['concerned', 'concern'], ['shy', 'shy'], ['curious', 'question'],
    ['proud', 'proud'], ['focused', 'explain'], ['warm', 'warm'],
  ]) {
    const actor = new Controller();
    actor.setState('text', 0, 'one');
    actor.observeEmotion({ source: 'text', requestId: 'one', segmentId: 'one', playbackEpoch: 1,
      intent, modelEmotion: emotion }, .1);
    for (let frame = 0; frame <= 4 * 30; frame++) {
      const pose = actor.sample(frame / 30);
      const planted = stance(pose);
      assert.deepEqual(planted.near.ankle, rest.near.ankle);
      assert.deepEqual(planted.far.ankle, rest.far.ankle);
      assert.deepEqual(planted.near.sole, rest.near.sole);
      assert.deepEqual(planted.far.sole, rest.far.sole);
      assert.ok(Math.abs(pose.hipShift) <= .04 && pose.nearKnee < .02 && pose.farKnee < .02, emotion);
    }
  }
});

test('the stance compositor fades into the source and preserves shoe contact pixels', () => {
  const imageData = (width, height, fill) => ({
    width, height, data: new Uint8ClampedArray(width * height * 4).fill(fill),
  });
  const original = imageData(190, artHeight, 255);
  const atlas = imageData(stancePlate.width * stancePlate.layers, stancePlate.height, 175);
  const pose = stance(sample('greet', 1.24));
  paintWhiteDragonStance(original, atlas, { left: -350, top: 0, width: artWidth, height: artHeight }, pose);
  const pixel = y => original.data[(y * original.width + 65) * 4];
  assert.ok(pixel(1182) < pixel(1206) && pixel(1206) < 255);
  const lowerAnkle = Math.max(pose.near.ankle[1], pose.far.ankle[1]);
  assert.ok(original.data.subarray(lowerAnkle * original.width * 4).every(value => value === 255));
});

test('scripted and live interruptions preserve the current pose and suppress the next emphasis', () => {
  for (const version of ['baseline', 'performance']) for (const interruption of [true, 1.8, 2.9]) {
    const cut = interruption === true ? 2.48 : interruption;
    const pose = entry => entry.original ?? entry.performance;
    assert.deepEqual(dialogue(version, cut - .0001, interruption), dialogue(version, cut - .0001));
    assert.deepEqual(pose(dialogue(version, cut, interruption)), pose(dialogue(version, cut)));
    const interrupted = dialogue(version, 3.70, interruption);
    assert.equal(interrupted.state, 'listening');
    assert.equal(interrupted.secondAccent, false);
    assert.equal(dialogue(version, 3.70).secondAccent, true);
    assert.deepEqual(pose(dialogue(version, 5.2, interruption)), pose(dialogue(version, 0)));
  }
});

test('real-media segment phases keep an explanation stance and interrupted cues cannot return', () => {
  const actor = new Controller();
  const clip = {source:'audio', requestId:'first', segmentId:'one', playbackEpoch:1,
    position:0, duration:2, state:'playing', intent:'explain', emphasis:.48};
  assert.equal(actor.setState('speaking', 1, 'first'), true);
  actor.playback(clip, 1);
  actor.playback({...clip,position:.96}, 1.96);
  const peak = actor.sample(1.96);
  assert.ok(peak.forearm > .3);
  actor.playback({...clip,position:.96,state:'waiting'}, 1.97);
  assert.ok(actor.sample(2.52).forearm > .3);
  actor.playback({...clip,position:2,state:'ended'}, 2.7);
  assert.ok(actor.sample(3.17).forearm > .2);
  const second = {...clip, segmentId:'two', playbackEpoch:2};
  actor.playback(second, 3.18);
  actor.playback({...second,position:.84}, 4.02);
  const before = actor.sample(4.02);
  assert.equal(actor.interrupt(4.02, 'first'), true);
  assert.equal(actor.getActivity(), 'listening');
  assert.ok(Math.abs(actor.sample(4.02).forearm - before.forearm) < .001);
  assert.equal(actor.playback({...second,position:1.03}, 4.21), false);
  assert.equal(actor.getAction(4.21), 'none');
  assert.ok(Math.abs(actor.sample(4.7).forearm) < .01);
  assert.equal(actor.setState('text', 4.8, 'next'), true);
  assert.equal(actor.textSegment('first', 'old-text', 'greet', 4.8), false);
  assert.equal(actor.textSegment('next', 'text', 'confirm', 4.9), true);
  assert.equal(actor.textSegment('next', 'text', 'confirm', 4.91), false);
  assert.equal(actor.sample(5.0, 0).forearm, 0);
});
