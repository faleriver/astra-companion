import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function loadUtilities() {
  const modules = new Map();
  function load(name) {
    if (modules.has(name)) return modules.get(name);
    const source = readFileSync(new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    const exports = {};
    const run = vm.runInThisContext(`(function(exports, require) {${compiled}\n})`, { filename: `${name}.ts` });
    run(exports, dependency => load(dependency.slice(2)));
    modules.set(name, exports);
    return exports;
  }
  return { ...load('white-dragon-arm-torso-art'), ...load('white-dragon-arm-torso-poses') };
}

const { armTorsoArt, armTorsoPoseCases, armTorsoSupplementalPoseCases, sampleArmTorsoPose, placeArmTorsoPoint,
  deformArmTorsoSleevePoint } = loadUtilities();
const sample = id => sampleArmTorsoPose(id, armTorsoArt);
const sides = ['left', 'right'];
const allPoseCases = [...armTorsoPoseCases, ...armTorsoSupplementalPoseCases];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const near = (actual, expected, tolerance = 1e-6) => {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
};
const sideOf = (a, b, point) => (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);

function assertPaintedArm(pose, arm) {
  assert.deepEqual(pose.root, arm.shoulder);
  assert.deepEqual(pose.joint, arm.elbow);
  assert.deepEqual(pose.end, arm.wrist);
  assert.equal(pose.upperRotation, 0);
  assert.equal(pose.lowerRotation, 0);
}

test('P0 through P7 preserve the exact painted rest and return geometry', () => {
  assert.deepEqual(armTorsoPoseCases.map(({ id }) => id),
    ['rest', 'raise30', 'raise45', 'raise60', 'bend', 'fold', 'fold-hold', 'return']);
  const rest = sample('rest');
  const returned = sample('return');
  for (const side of sides) {
    assertPaintedArm(rest[side], armTorsoArt[side]);
    assert.equal(rest[side].handRotation, 0);
    assert.deepEqual(returned[side], rest[side]);
  }
});

test('all wrist targets are reachable at painted bone lengths and the painted hands fit in frame', () => {
  for (const { id } of allPoseCases) {
    const pose = sample(id);
    for (const side of sides) {
      const arm = armTorsoArt[side];
      const moved = pose[side];
      assert.equal(moved.reached, true);
      near(distance(moved.root, moved.joint), distance(arm.shoulder, arm.elbow));
      near(distance(moved.joint, moved.end), distance(arm.elbow, arm.wrist));
      near(distance(moved.end, moved.wristTarget), 0);
      for (const point of arm.hand) {
        const [x, y] = placeArmTorsoPoint(point, arm.wrist, moved.end, moved.handRotation);
        assert.ok(x > 0 && x < 903 && y > 0 && y < 1379, `${id} ${side} clips at ${x}, ${y}`);
      }
    }
  }
});

test('the raises move the right upper arm by the labeled angles and elbow and wrist have isolated checks', () => {
  for (const angle of [30, 45, 60]) {
    const pose = sample(`raise${angle}`);
    assertPaintedArm(pose.left, armTorsoArt.left);
    near(pose.right.upperRotation, -angle * Math.PI / 180);
  }
  const bend = sample('bend');
  assertPaintedArm(bend.left, armTorsoArt.left);
  near(distance(bend.right.joint, armTorsoArt.right.elbow), 0);
  near(bend.right.lowerRotation, -50 * Math.PI / 180);
  near(bend.right.handRotation, bend.right.lowerRotation);
  const wrist = sample('wrist');
  assertPaintedArm(wrist.left, armTorsoArt.left);
  assertPaintedArm(wrist.right, armTorsoArt.right);
  near(wrist.right.handRotation, -33 * Math.PI / 180);
  assert.deepEqual(wrist.right.sleeveAnchors, sample('rest').right.sleeveAnchors);
});

test('all three sleeve anchors are exact and between-anchor cloth changes shape when raised or folded', () => {
  for (const { id } of allPoseCases) {
    for (const side of sides) {
      const { sleeveAnchors } = sample(id)[side];
      for (const { source, destination } of Object.values(sleeveAnchors)) {
        assert.deepEqual(deformArmTorsoSleevePoint(source, sleeveAnchors), destination);
      }
      for (const source of armTorsoArt[side].sleeve) {
        const [x, y] = deformArmTorsoSleevePoint(source, sleeveAnchors);
        assert.ok(x > 0 && x < 903 && y > 0 && y < 1379, `${id} ${side} sleeve clips at ${x}, ${y}`);
        if (id === 'rest' || id === 'return') near(distance([x, y], source), 0);
      }
    }
  }
  for (const id of ['raise60', 'fold-mid']) {
    const moved = sample(id).right;
    const { shoulder, upper, cuff } = moved.sleeveAnchors;
    near(distance(shoulder.destination, shoulder.source), distance(moved.root, armTorsoArt.right.shoulder));
    assert.ok(distance(upper.destination, upper.source) > 5);
    assert.ok(distance(cuff.destination, cuff.source) > 25);
    assert.ok(Math.abs(distance(upper.source, cuff.source) - distance(upper.destination, cuff.destination)) > 5);
  }
});

test('folded forearms cross with the left in front and both palms touch the opposite upper sleeve', () => {
  const { left, right, nearSide, contacts } = sample('fold');
  assert.equal(nearSide, 'left');
  assert.ok(sideOf(left.joint, left.end, right.joint) * sideOf(left.joint, left.end, right.end) < 0);
  assert.ok(sideOf(right.joint, right.end, left.joint) * sideOf(right.joint, right.end, left.end) < 0);
  for (const [side, otherSide, arm] of [['left', 'right', right], ['right', 'left', left]]) {
    const contact = contacts[side];
    assert.equal(contact.otherSide, otherSide);
    near(distance(contact.point, contact.palm), 0, .01);
    const upperLength = distance(arm.root, arm.joint);
    assert.ok(Math.abs(sideOf(arm.root, arm.joint, contact.point)) / upperLength < 25);
    assert.ok(distance(arm.root, contact.point) < upperLength);
  }
  const mid = sample('fold-mid');
  assert.equal(mid.nearSide, nearSide);
  assert.deepEqual(mid.contacts, {});
  for (const side of sides) {
    assert.ok(distance(mid[side].end, armTorsoArt[side].wrist) > 25);
    assert.ok(distance(mid[side].end, sample('fold')[side].end) > 25);
  }
});

test('the fold hold settles the hem with identical contact, arm geometry, and sleeve attachment points', () => {
  const folded = sample('fold');
  const hold = sample('fold-hold');
  assert.deepEqual(hold.contacts, folded.contacts);
  assert.equal(hold.nearSide, folded.nearSide);
  for (const side of sides) {
    const { sleeveAnchors: foldedAnchors, ...foldedArm } = folded[side];
    const { sleeveAnchors: holdAnchors, ...holdArm } = hold[side];
    assert.deepEqual(holdArm, foldedArm);
    for (const name of Object.keys(holdAnchors)) {
      assert.deepEqual(holdAnchors[name].destination, foldedAnchors[name].destination);
    }
    const hem = armTorsoArt[side].sleeve.reduce((bottom, point) => point[1] > bottom[1] ? point : bottom);
    assert.ok(distance(deformArmTorsoSleevePoint(hem, holdAnchors),
      deformArmTorsoSleevePoint(hem, foldedAnchors)) > 1);
  }
});
