import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const file = new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInThisContext(`(function(exports, require) {${outputText}\n})`, { filename: file.pathname })(
    exports, dependency => load(dependency.slice(2)));
  modules.set(name, exports);
  return exports;
}

const { fullBodyPoseCases, fullBodyLegs, sampleFullBodyPose, fullBodyLegWeights, transformFullBodyLegPoint } =
  load('white-dragon-full-body-poses');
const sides = ['left', 'right'];
const sole = ['heel', 'ball', 'toe'];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const area = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function near(value, expected, tolerance = 1e-7) {
  assert.ok(Math.abs(value - expected) < tolerance, `${value} differs from ${expected}`);
}

test('F0 and F10 retain exact independent painted landmarks and separate support depths', () => {
  assert.deepEqual(fullBodyPoseCases.map(({ id }) => id), Array.from({ length: 11 }, (_, i) => 'F' + i));
  const rest = sampleFullBodyPose('F0'), returned = sampleFullBodyPose('F10');
  assert.deepEqual(rest.legs, returned.legs);
  assert.notEqual(rest.legs.left.supportY, rest.legs.right.supportY);
  for (const side of sides) {
    const source = fullBodyLegs[side], leg = rest.legs[side];
    assert.deepEqual([leg.root, leg.joint, leg.ankle], [source.hip, source.knee, source.ankle]);
    assert.deepEqual(sole.map(key => leg[key]), sole.map(key => source[key]));
    assert.deepEqual(leg.contactPoint, source.ball);
    assert.equal(leg.footRotation, 0);
  }
});

test('eleven static poses preserve femur and calf lengths, reachability and independent knee bend sides', () => {
  for (const { id } of fullBodyPoseCases) {
    const { legs } = sampleFullBodyPose(id);
    for (const side of sides) {
      const source = fullBodyLegs[side], leg = legs[side];
      assert.ok(leg.reached, id + ' ' + side);
      near(distance(leg.root, leg.joint), distance(source.hip, source.knee));
      near(distance(leg.joint, leg.ankle), distance(source.knee, source.ankle));
      near(distance(leg.ankle, leg.ankleTarget), 0);
      assert.equal(Math.sign(area(leg.root, leg.ankle, leg.joint)), source.bend, id + ' ' + side);
    }
  }
});

test('heel, ball and toe share a rigid shoe transform and never cross their projected sole envelope', () => {
  for (const { id } of fullBodyPoseCases) {
    const { legs } = sampleFullBodyPose(id);
    for (const side of sides) {
      const source = fullBodyLegs[side], leg = legs[side];
      for (const a of sole) {
        assert.ok(leg[a][1] <= leg.supportY + 1e-7, id + ' ' + side + ' ' + a);
        for (const b of sole) near(distance(leg[a], leg[b]), distance(source[a], source[b]));
        near(distance(leg[a], leg.ankle), distance(source[a], source.ankle));
        near(distance(transformFullBodyLegPoint(source[a], side, leg, 'shoe'), leg[a]), 0);
      }
      near(area(leg.heel, leg.ball, leg.toe), area(source.heel, source.ball, source.toe));
    }
  }
});

test('toe, heel and ball placements keep their authored pivot during shoe rotation', () => {
  const cases = [
    ['F2', 'left', 'toe', [-28, 3]],
    ['F3', 'right', 'heel', [25, 5]],
    ['F9', 'left', 'ball', [-7, 0]],
    ['F9', 'right', 'heel', [9, 0]],
  ];
  for (const [id, side, contact, shift] of cases) {
    const leg = sampleFullBodyPose(id).legs[side], source = fullBodyLegs[side][contact];
    assert.equal(leg.contact, contact);
    assert.ok(leg.supporting && leg.footRotation !== 0);
    near(distance(leg.contactPoint, [source[0] + shift[0], source[1] + shift[1]]), 0);
  }
});

test('only the tucked air pose releases both feet and landing re-establishes supports', () => {
  for (const { id } of fullBodyPoseCases) {
    const pose = sampleFullBodyPose(id), supported = sides.filter(side => pose.legs[side].supporting);
    assert.equal(supported.length === 0, id === 'F8');
    for (const side of sides) {
      const leg = pose.legs[side];
      assert.equal(leg.contactPoint === null, !leg.supporting);
      assert.equal(leg.contactTarget === null, !leg.supporting);
      if (leg.contactPoint) near(distance(leg.contactPoint, leg.contactTarget), 0);
    }
  }
  const air = sampleFullBodyPose('F8'), landing = sampleFullBodyPose('F9');
  assert.equal(air.mode, 'airborne');
  assert.ok(sides.every(side => air.legs[side].toe[1] < air.legs[side].supportY - 60));
  assert.equal(landing.mode, 'landing');
  assert.ok(landing.pelvis[1] > 0 && sides.every(side => landing.legs[side].supporting));
});

test('the crossed pose swaps the foreground side, with one foot free and one held at a projected support', () => {
  const neutral = sampleFullBodyPose('F0'), crossed = sampleFullBodyPose('F6');
  assert.equal(neutral.nearSide, 'left');
  assert.equal(crossed.nearSide, 'right');
  assert.ok(neutral.legs.left.toe[0] < neutral.legs.right.toe[0]);
  assert.ok(crossed.legs.left.toe[0] > crossed.legs.right.toe[0]);
  assert.ok(crossed.legs.left.toe[1] < crossed.legs.right.toe[1]);
  assert.ok(!crossed.legs.left.supporting && crossed.legs.right.supporting);
});

test('leg weighting preserves the hip, knee, ankle and a continuous normalized knee and ankle band', () => {
  for (const side of sides) {
    const rig = fullBodyLegs[side];
    assert.deepEqual(fullBodyLegWeights(rig.hip, side), { thigh: 1, calf: 0, foot: 0 });
    assert.deepEqual(fullBodyLegWeights(rig.knee, side), { thigh: .5, calf: .5, foot: 0 });
    assert.deepEqual(fullBodyLegWeights(rig.ankle, side), { thigh: 0, calf: 0, foot: 1 });
    for (let y = rig.hip[1]; y < rig.toe[1]; y += 3) {
      const weights = Object.values(fullBodyLegWeights([rig.knee[0] - 24, y], side));
      assert.ok(weights.every(weight => weight >= 0 && weight <= 1));
      near(weights.reduce((sum, weight) => sum + weight), 1);
    }
    for (const { id } of fullBodyPoseCases) {
      const posed = sampleFullBodyPose(id).legs[side];
      near(distance(transformFullBodyLegPoint(rig.hip, side, posed), posed.root), 0);
      near(distance(transformFullBodyLegPoint(rig.knee, side, posed), posed.joint), 0);
      near(distance(transformFullBodyLegPoint(rig.ankle, side, posed), posed.ankle), 0);
    }
  }
});

test('sampled knee and ankle-band triangles retain orientation across authored poses', () => {
  for (const { id } of fullBodyPoseCases) {
    const { legs } = sampleFullBodyPose(id);
    for (const side of sides) {
      const { knee: [kx, ky], ankle: [ax, ay] } = fullBodyLegs[side];
      const transform = point => transformFullBodyLegPoint(point, side, legs[side]);
      for (let x = Math.min(kx, ax) - 45; x < Math.max(kx, ax) + 45; x += 6) {
        for (let y = ky - 100; y < ay + 25; y += 8) {
          const a = transform([x, y]), b = transform([x + 6, y]);
          const c = transform([x, y + 8]), d = transform([x + 6, y + 8]);
          assert.ok(Math.min(area(a, b, c), area(b, d, c)) > 0, id + ' ' + side);
        }
      }
    }
  }
});
