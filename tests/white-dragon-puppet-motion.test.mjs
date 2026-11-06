import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// CPU-only execution of the actual source modules, with no DOM or GPU fixture.
const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const exports = {};
  modules.set(name, exports);
  const source = readFileSync(new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  vm.runInNewContext(code, { exports, require: name => load(name.replace(/^\.\//, '')) });
  return exports;
}
const { createDragonPuppetMotion, whiteDragonPuppetRest: rest, dragonPuppetBoneNames: names,
  transformDragonPuppetPoint: transform } = load('white-dragon-puppet-motion');
const near = (a, b, epsilon = 1e-7) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const frame = (elapsed, extra = {}) => ({ elapsed, dt: 1 / 60, ...extra });
function checkBones(pose) {
  assert.equal(Object.keys(pose.bones).length, names.length);
  for (const name of names) {
    const bone = pose.bones[name], source = rest.bones[name];
    assert.ok([...bone.start, ...bone.end, bone.rotation, ...bone.matrix].every(Number.isFinite), name);
    near(distance(bone.start, bone.end), source.length);
    near(bone.length, source.length);
    near(distance(transform(bone.matrix, source.start), bone.start), 0);
    near(distance(transform(bone.matrix, source.end), bone.end), 0);
    near(bone.matrix[0] * bone.matrix[3] - bone.matrix[1] * bone.matrix[2], 1);
  }
}
function replay(motion, seconds, extra = () => ({})) {
  let pose;
  for (let index = 0; index <= Math.round(seconds * 60); index++) pose = motion.sample(frame(index / 60, extra(index / 60)));
  return pose;
}

test('canonical skeleton exposes complete connected parts with rigid length-preserving transforms', () => {
  assert.equal(rest.width, 903); assert.equal(rest.height, 1379); assert.equal(rest.groundY, 1360);
  assert.equal(new Set(names).size, names.length);
  const motion = createDragonPuppetMotion();
  for (let index = 0; index < 180; index++) {
    const pose = motion.sample(frame(index / 60, { cue: { gesture: 'wave', emotion: 'warm' }, cueAge: index / 60 }));
    checkBones(pose);
    for (const side of ['left', 'right']) {
      near(distance(pose.bones[`${side}UpperArm`].start, pose.bones[`${side}Clavicle`].end), 0);
      near(distance(pose.bones[`${side}Forearm`].start, pose.bones[`${side}UpperArm`].end), 0);
      near(distance(pose.bones[`${side}Hand`].start, pose.bones[`${side}Forearm`].end), 0);
      near(distance(pose.bones[`${side}Calf`].start, pose.bones[`${side}Thigh`].end), 0);
      near(distance(pose.bones[`${side}Foot`].start, pose.bones[`${side}Calf`].end), 0);
    }
  }
});

test('all existing accents and emotions use one skeleton without invalid or resized limbs', () => {
  for (const gesture of ['peek', 'flutter', 'nestle', 'wave', 'bow', 'stretch', 'sway', 'delight',
    'proud', 'bashful', 'listen', 'comfort', 'ponder', 'surprise', 'lookaround']) {
    const motion = createDragonPuppetMotion();
    for (let index = 0; index <= 160; index++) {
      const time = index / 30;
      const pose = motion.sample({ elapsed: time, dt: 1 / 30, cue: { gesture, emotion: 'shy' }, cueAge: time });
      checkBones(pose);
      assert.ok(Math.abs(pose.face.yaw) <= .18 && Math.abs(pose.face.pitch) <= .10);
    }
  }
});

test('actual eased native travel plants both heels exactly in either direction', () => {
  for (const direction of [-1, 1]) {
    const motion = createDragonPuppetMotion(), anchors = new Map();
    for (let index = 0; index <= 16 * 60; index++) {
      const elapsed = index / 60;
      const pose = motion.sample(frame(elapsed, { walk: { elapsed, duration: 16, distance: 3300, direction } }));
      checkBones(pose);
      for (const side of ['left', 'right']) {
        const foot = pose.feet[side];
        assert.ok(foot.heel[1] <= rest.groundY + 1e-6, 'heel penetrated floor');
        assert.ok(foot.toe[1] <= rest.groundY + 1e-6, 'toe penetrated floor');
        if (!foot.supporting) continue;
        const cycle = Math.floor(pose.travel.distance / (rest.height * .20) + (side === 'left' ? .31 : .81));
        const key = `${side}:${cycle}`;
        near(foot.heel[1], rest.groundY);
        if (!anchors.has(key)) anchors.set(key, foot.worldHeel[0]);
        near(foot.worldHeel[0], anchors.get(key), 1e-6);
      }
    }
    assert.ok(anchors.size > 20);
  }
});

test('gait bends the knee during recovery and keeps the airborne shoe above the floor', () => {
  const motion = createDragonPuppetMotion();
  let largestLift = 0, smallestKneeAngle = Math.PI;
  for (let index = 0; index < 8 * 60; index++) {
    const elapsed = index / 60;
    const pose = motion.sample(frame(elapsed, { walk: { elapsed, duration: 10, distance: 2100, direction: 1 } }));
    for (const side of ['left', 'right']) {
      const foot = pose.feet[side];
      largestLift = Math.max(largestLift, rest.groundY - Math.max(foot.heel[1], foot.toe[1]));
      if (foot.supporting) continue;
      const thigh = pose.bones[`${side}Thigh`], calf = pose.bones[`${side}Calf`];
      const u = [thigh.start[0] - thigh.end[0], thigh.start[1] - thigh.end[1]];
      const v = [calf.end[0] - calf.start[0], calf.end[1] - calf.start[1]];
      const angle = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (thigh.length * calf.length))));
      smallestKneeAngle = Math.min(smallestKneeAngle, angle);
    }
  }
  assert.ok(largestLift > 34, `lift was ${largestLift}`);
  assert.ok(smallestKneeAngle < 2.6, `knee stayed too straight: ${smallestKneeAngle}`);
});

test('the shoe follows the solved calf through steady swing and eases into grounded stance', () => {
  let middleSamples = 0, matches = 0, maxRotationStep = 0;
  for (const direction of [-1, 1]) {
    const motion = createDragonPuppetMotion(), previous = {};
    for (let index = 0; index <= 16 * 60; index++) {
      const elapsed = index / 60;
      const pose = motion.sample(frame(elapsed, { walk: { elapsed, duration: 16, distance: 3300, direction } }));
      for (const side of ['left', 'right']) {
        const shoe = pose.bones[`${side}Foot`], calf = pose.bones[`${side}Calf`], foot = pose.feet[side];
        if (previous[side] !== undefined) maxRotationStep = Math.max(maxRotationStep, Math.abs(shoe.rotation - previous[side]));
        previous[side] = shoe.rotation;
        if (foot.supporting) near(shoe.rotation, 0);
        if (pose.travel.activity < .98 || foot.supporting) continue;
        if (foot.phase > .7 && foot.phase < .93) assert.ok(Math.max(foot.heel[1], foot.toe[1]) < rest.groundY - 1);
        if (foot.phase >= .75 && foot.phase <= .89) {
          middleSamples++;
          if (Math.abs(shoe.rotation - calf.rotation) < 1e-7) matches++;
        }
      }
    }
  }
  assert.ok(middleSamples > 400 && matches > middleSamples * .9, `${matches} of ${middleSamples} middle swing samples`);
  assert.ok(maxRotationStep < Math.PI / 30, `shoe stepped ${maxRotationStep * 180 / Math.PI}° between frames`);
});

test('cancel and reverse restart carry the actually drawn shoe rotation and ankle', () => {
  const motion = createDragonPuppetMotion();
  let previous;
  for (let index = 0; index <= 522; index++) {
    const elapsed = index / 60;
    previous = motion.sample(frame(elapsed, { walk: { elapsed, duration: 16, distance: 3300, direction: 1 } }));
  }
  assert.ok(Math.abs(previous.bones.leftFoot.rotation) > .2 && !previous.feet.left.supporting);
  const stopped = motion.sample(frame(523 / 60));
  const reversed = motion.sample(frame(524 / 60, { walk: { elapsed: 0, duration: 16, distance: 3300, direction: -1 } }));
  for (const side of ['left', 'right']) {
    near(stopped.bones[`${side}Foot`].rotation, previous.bones[`${side}Foot`].rotation);
    near(reversed.bones[`${side}Foot`].rotation, stopped.bones[`${side}Foot`].rotation);
    near(distance(stopped.feet[side].ankle, previous.feet[side].ankle), 0);
    near(distance(reversed.feet[side].ankle, stopped.feet[side].ankle), 0);
  }
});

test('short routes and restarting during a settling step keep ankle targets reachable and continuous', () => {
  for (const distanceToTravel of [31, 50, 90, 126]) {
    const motion = createDragonPuppetMotion(), duration = distanceToTravel / 210 + .7;
    let previous;
    for (let index = 0; index <= 180; index++) {
      const elapsed = index / 60;
      const walk = elapsed <= duration ? { elapsed, duration, distance: distanceToTravel, direction: 1 }
        : elapsed >= duration + .25 && elapsed <= duration + 1.1
          ? { elapsed: elapsed - duration - .25, duration: 3, distance: 420, direction: -1 } : null;
      const pose = motion.sample(frame(elapsed, { walk }));
      checkBones(pose);
      for (const side of ['left', 'right']) {
        assert.ok(pose.feet[side].heel[1] <= rest.groundY + 1e-6);
        assert.ok(pose.feet[side].toe[1] <= rest.groundY + 1e-6);
        if (previous) assert.ok(distance(pose.feet[side].ankle, previous.feet[side].ankle) < 16,
          `${distanceToTravel}px route reentry jumped at ${elapsed}`);
      }
      previous = pose;
    }
  }
});

test('natural route completion and abrupt cancellation return feet through real settling steps', () => {
  for (const cancelledAt of [1.17, 2.83, 4.0]) {
    const motion = createDragonPuppetMotion();
    let previous, largestJump = 0, settled;
    for (let index = 0; index <= (cancelledAt + 2) * 60; index++) {
      const elapsed = index / 60;
      const pose = motion.sample(frame(elapsed, { walk: elapsed <= cancelledAt
        ? { elapsed, duration: 4, distance: 700, direction: -1 } : null }));
      if (previous) for (const name of names) largestJump = Math.max(largestJump,
        distance(pose.bones[name].start, previous.bones[name].start), distance(pose.bones[name].end, previous.bones[name].end));
      for (const side of ['left', 'right']) {
        assert.ok(pose.feet[side].heel[1] <= rest.groundY + .01);
        assert.ok(pose.feet[side].toe[1] <= rest.groundY + .01);
      }
      checkBones(pose); previous = pose; settled = pose;
    }
    assert.ok(largestJump < 25, `visible snap at ${cancelledAt}: ${largestJump}px`);
    for (const side of ['left', 'right']) {
      near(distance(settled.feet[side].ankle, rest.bones[`${side}Foot`].start), 0, 1e-5);
      assert.equal(settled.feet[side].supporting, true);
    }
  }
});

test('interrupting and replacing a gesture preserves local motion instead of snapping to rest', () => {
  const motion = createDragonPuppetMotion();
  let previous, before, after;
  for (let index = 0; index < 360; index++) {
    const elapsed = index / 60;
    const cue = elapsed < 1.7 ? { gesture: 'wave' } : elapsed < 3.4 ? { choreography: 'armsfold' } : null;
    const pose = motion.sample(frame(elapsed, { cue, cueAge: elapsed < 1.7 ? elapsed : elapsed - 1.7,
      pointer: { x: elapsed < 2.2 ? 1 : -1, y: .3 } }));
    if (previous) for (const name of names) assert.ok(distance(pose.bones[name].end, previous.bones[name].end) < 13,
      `${name} jumped at ${elapsed}`);
    if (index === 203) before = pose;
    if (index === 204) after = pose;
    previous = pose;
  }
  assert.ok(distance(after.bones.rightHand.start, rest.bones.rightHand.start) > 40,
    'cancel must retain the current arm pose while settling');
  assert.ok(distance(before.bones.rightHand.start, after.bones.rightHand.start) < 8);
});

test('folding keeps both elbows below the shoulder and returns to the same canonical body', () => {
  const motion = createDragonPuppetMotion();
  let peak;
  for (let index = 0; index <= 6 * 60; index++) {
    const elapsed = index / 60;
    const pose = motion.sample(frame(elapsed, { cue: { choreography: 'armsfold' }, cueAge: elapsed }));
    for (const side of ['left', 'right']) {
      const arm = pose.bones[`${side}UpperArm`];
      assert.ok(arm.end[1] > arm.start[1] + 30, `${side} elbow folded above shoulder`);
    }
    if (index === 120) peak = pose;
  }
  assert.ok(peak.bones.leftHand.start[0] > 440);
  assert.ok(peak.bones.rightHand.start[0] < 410);
  assert.ok(peak.bones.leftHand.start[1] < 475 && peak.bones.rightHand.start[1] < 460);
});

test('greeting presents an upright hand outside the front hair while its elbow stays below the shoulder', () => {
  const motion = createDragonPuppetMotion();
  let visible = 0;
  for (let index = 0; index <= 210; index++) {
    const elapsed = index / 60;
    const pose = motion.sample(frame(elapsed, { cue: { gesture: 'wave', emotion: 'warm' }, cueAge: elapsed }));
    const upper = pose.bones.rightUpperArm, hand = pose.bones.rightHand;
    assert.ok(upper.end[1] > upper.start[1] + 25, 'elbow must not rise into a loop beside the face');
    if (elapsed >= 1.5 && elapsed <= 1.95) {
      assert.ok(hand.start[0] > 675, `wrist hidden in front-hair region: ${hand.start[0]}`);
      assert.ok(hand.start[1] > 270 && hand.start[1] < 335, `wrist height: ${hand.start[1]}`);
      assert.ok(hand.end[0] > 665 && hand.end[1] < hand.start[1] - 45, 'fingers should point naturally upward');
      visible++;
    }
  }
  assert.ok(visible >= 25);
});

test('second settling step releases reach correction gradually while the support foot stays exact', () => {
  const motion = createDragonPuppetMotion();
  let before, largestRise = 0, anchor;
  for (let index = 0; index <= 14 * 30; index++) {
    const elapsed = index / 30;
    const pose = motion.sample({ elapsed, dt: 1 / 30,
      cue: elapsed >= 2 && elapsed < 5 ? { gesture: 'wave', emotion: 'warm' } : undefined,
      cueAge: elapsed - 2,
      walk: elapsed >= 5 && elapsed < 12 ? { elapsed: elapsed - 5, duration: 7,
        distance: 476.583333333, direction: -1 } : undefined });
    if (elapsed >= 12.65 && elapsed <= 13.3) {
      if (before) largestRise = Math.max(largestRise, before.bones.pelvis.start[1] - pose.bones.pelvis.start[1]);
      if (anchor === undefined) anchor = pose.feet.right.heel[0];
      near(pose.feet.right.heel[0], anchor, 1e-6);
      near(pose.feet.right.heel[1], rest.groundY, 1e-6);
    }
    checkBones(pose); before = pose;
  }
  assert.ok(largestRise < 1.35, `torso popped upward by ${largestRise}px in one 30fps frame`);
});

test('cloth and hair remain attached, delayed, bounded and driven by body changes', () => {
  const motion = createDragonPuppetMotion();
  let headPeak = 0, hairPeak = 0, lagSeen = false;
  for (let index = 0; index < 300; index++) {
    const elapsed = index / 60;
    const pose = motion.sample(frame(elapsed, { pointer: { x: elapsed > 1 && elapsed < 3 ? 1 : 0, y: 0 } }));
    headPeak = Math.max(headPeak, Math.abs(pose.bones.head.rotation));
    hairPeak = Math.max(hairPeak, Math.abs(pose.bones.leftHair3.rotation));
    if (elapsed > 1 && elapsed < 1.3 && Math.abs(pose.bones.head.rotation) > Math.abs(pose.bones.leftHair3.rotation) * 3) lagSeen = true;
    for (const prefix of ['leftHair', 'rightHair', 'backHair', 'skirtFront', 'skirtBack', 'skirtLeft', 'skirtRight',
      'leftSleeve', 'rightSleeve', 'tail', 'wingL', 'wingR']) {
      const chain = names.filter(name => name.startsWith(prefix));
      for (const name of chain) {
        const bone = pose.bones[name], source = rest.bones[name], parent = pose.bones[source.parent];
        near(distance(bone.start, transform(parent.matrix, source.start)), 0, 1e-6);
        assert.ok(Math.abs(bone.rotation) <= .205);
      }
    }
  }
  assert.ok(headPeak > .01 && hairPeak > .001 && lagSeen);
});

test('voice mouth stays real and independent of gestures, including reduced motion', () => {
  const motion = createDragonPuppetMotion();
  for (const mouth of [0, .7, 0, 1, -.5, Infinity]) {
    const pose = motion.sample(frame(1, { mouth, cue: { gesture: 'delight' }, cueAge: 1.5, reducedMotion: true }));
    near(pose.face.mouth, Number.isFinite(mouth) ? Math.max(0, Math.min(1, mouth)) : 0);
  }
});

test('reset and fixed-step replay are deterministic; invalid and suspended inputs stay finite', () => {
  const motion = createDragonPuppetMotion();
  const extra = time => ({ cue: { gesture: 'bow', emotion: 'warm' }, cueAge: time, pointer: { x: .4, y: -.2 } });
  const first = JSON.stringify(replay(motion, 3, extra));
  motion.reset();
  assert.equal(JSON.stringify(replay(motion, 3, extra)), first);
  for (const bad of [frame(NaN, { dt: Infinity, pointer: { x: NaN, y: Infinity }, mouth: NaN }),
    frame(10000, { dt: 10000, cue: { gesture: 'invalid' }, cueAge: Infinity }),
    frame(10001, { walk: { elapsed: 2, duration: 0, distance: NaN, direction: 0 } })]) {
    const pose = motion.sample(bad); checkBones(pose);
    assert.ok(Object.values(pose.face).every(Number.isFinite));
  }
});
