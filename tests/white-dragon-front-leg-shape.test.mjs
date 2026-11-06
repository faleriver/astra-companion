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

const { sampleFrontLegCycle, sampleFrontLegBend, transformFrontLegPoint, frontLegCorrectionWeight,
  frontLegCorrectionKeys, frontLegCorrectionStations, frontLegFlexionDegrees } = load('white-dragon-front-leg-shape');
const { fullBodyLegs, sampleFullBodyPose, transformFullBodyLegPoint } = load('white-dragon-full-body-poses');
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const around = (actual, target, tolerance = 1e-7) => assert.ok(Math.abs(actual - target) < tolerance, `${actual} ≠ ${target}`);
const samples = Array.from({ length: 181 }, (_, frame) => sampleFrontLegCycle(frame / 180));

test('the continuous review cycle uses the original stand and F4 endpoints, with a symmetric return', () => {
  const stand = sampleFullBodyPose('F0');
  assert.deepEqual(samples[0], { amount: 0, pose: stand });
  assert.deepEqual(samples[90], { amount: 1, pose: sampleFullBodyPose('F4') });
  assert.deepEqual(samples[180], samples[0]);
  assert.deepEqual(sampleFrontLegBend(NaN), stand);
  for (let i = 0; i <= 90; i++) {
    around(samples[i].amount, samples[180 - i].amount);
    around(distance(samples[i].pose.legs.left.joint, samples[180 - i].pose.legs.left.joint), 0);
    if (i) assert.ok(samples[i].amount > samples[i - 1].amount);
  }
});

test('each intermediate pose is solved at authored bone lengths and preserves the rear sole contact', () => {
  for (const { amount, pose } of samples) {
    for (const side of ['left', 'right']) {
      const source = fullBodyLegs[side], leg = pose.legs[side];
      assert.ok(leg.reached);
      around(distance(leg.root, leg.joint), distance(source.hip, source.knee));
      around(distance(leg.joint, leg.ankle), distance(source.knee, source.ankle));
      around(distance(leg.ankle, leg.ankleTarget), 0);
      for (const sole of [leg.heel, leg.ball, leg.toe]) assert.ok(sole[1] <= leg.supportY + 1e-7);
    }
    assert.equal(pose.legs.left.supporting, amount === 0);
    assert.ok(pose.legs.right.supporting);
    around(distance(pose.legs.right.contactPoint, fullBodyLegs.right.ball), 0);
    around(distance(pose.legs.right.contactTarget, fullBodyLegs.right.ball), 0);
  }
});

test('three shape keys use measured knee angles, with zero correction at the painted stand', () => {
  assert.equal(frontLegCorrectionKeys.length, 3);
  for (const [index, key] of frontLegCorrectionKeys.entries()) {
    around(key.flexion, frontLegFlexionDegrees(sampleFrontLegBend(index / 2).legs.left));
    assert.equal(key.outline.length, frontLegCorrectionStations.length);
    assert.deepEqual(key.outline[0], [0, 0]);
    assert.deepEqual(key.outline.at(-1), [0, 0]);
  }
  assert.ok(frontLegCorrectionKeys[0].outline.flat().every(value => value === 0));
  let previous = -1;
  for (const { pose } of samples.slice(0, 91)) {
    const weight = frontLegCorrectionWeight(pose.legs.left);
    assert.ok(weight > previous && weight <= 1);
    previous = weight;
  }
  assert.equal(frontLegCorrectionWeight(samples[0].pose.legs.left), 0);
  assert.equal(previous, 1);
});

test('hip, knee, ankle, attached shoe and jewelry bands retain their existing transforms', () => {
  const source = fullBodyLegs.left;
  for (const { pose } of samples) {
    const leg = pose.legs.left;
    for (const [original, target] of [[source.hip, leg.root], [source.knee, leg.joint], [source.ankle, leg.ankle]]) {
      around(distance(transformFrontLegPoint(original, leg), target), 0);
    }
    for (const attached of [[339, 744], [357, 779], [382, 1107], [397, 1150], [369, 1214]]) {
      assert.deepEqual(transformFrontLegPoint(attached, leg), transformFullBodyLegPoint(attached, 'left', leg));
    }
    for (const tag of ['heel', 'ball', 'toe']) {
      around(distance(transformFrontLegPoint(source[tag], leg, 'shoe'), leg[tag]), 0);
      around(distance(source[tag], source.ankle), distance(leg[tag], leg.ankle));
    }
  }
});

test('every sampled knee patch preserves orientation, limits two-axis strain and retains leg width', () => {
  let triangles = 0, areaMinimum = Infinity, stretchMin = Infinity, stretchMax = 0;
  let widthMin = Infinity, widthMax = 0, correctionMax = 0;
  const step = 6;
  for (const { pose } of samples) {
    const leg = pose.legs.left, deform = point => transformFrontLegPoint(point, leg);
    for (let y = 748; y < 980; y += step) for (let x = 326; x < 423; x += step) {
      const a = deform([x, y]), b = deform([x + step, y]), c = deform([x, y + step]), d = deform([x + step, y + step]);
      correctionMax = Math.max(correctionMax, distance(a, transformFullBodyLegPoint([x, y], 'left', leg)));
      for (const [origin, u, v] of [[a, b, c], [d, c, b]]) {
        const ux = (u[0] - origin[0]) / step, uy = (u[1] - origin[1]) / step;
        const vx = (v[0] - origin[0]) / step, vy = (v[1] - origin[1]) / step;
        const det = ux * vy - uy * vx, trace = ux * ux + uy * uy + vx * vx + vy * vy;
        const delta = Math.sqrt(Math.max(0, trace * trace - 4 * det * det));
        areaMinimum = Math.min(areaMinimum, det);
        stretchMin = Math.min(stretchMin, Math.sqrt((trace - delta) / 2));
        stretchMax = Math.max(stretchMax, Math.sqrt((trace + delta) / 2));
        triangles++;
      }
    }
    for (let y = 788; y <= 965; y += step) {
      const widthRatio = distance(deform([340, y]), deform([407, y])) / 67;
      widthMin = Math.min(widthMin, widthRatio);
      widthMax = Math.max(widthMax, widthRatio);
    }
  }
  assert.ok(areaMinimum > .64);
  assert.ok(stretchMin > .62 && stretchMax < 1.37);
  assert.ok(widthMin > .94 && widthMax < 1.04);
  assert.ok(correctionMax > 2 && correctionMax <= 2.8);
  console.log({ triangles, areaMinimum, stretchMin, stretchMax, widthMin, widthMax, correctionMax });
});

test('the sampled outer contour spreads the sharpest knee-to-calf turn across neighboring stations', () => {
  const leg = samples[90].pose.legs.left;
  const contour = [[340, 798], [343, 819], [344, 842], [342, 864], [339, 887], [336, 908], [334, 927], [337, 950], [340, 972]];
  function largestTurn(points) {
    let turn = 0;
    for (let i = 1; i < points.length - 1; i++) {
      const [a, b, c] = points.slice(i - 1, i + 2);
      const ax = b[0] - a[0], ay = b[1] - a[1], bx = c[0] - b[0], by = c[1] - b[1];
      turn = Math.max(turn, Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * 180 / Math.PI);
    }
    return turn;
  }
  const prior = largestTurn(contour.map(point => transformFullBodyLegPoint(point, 'left', leg)));
  const revised = largestTurn(contour.map(point => transformFrontLegPoint(point, leg)));
  assert.ok(prior - revised > 2, `${prior.toFixed(2)} → ${revised.toFixed(2)} degrees`);
  console.log({ sampledPeakContourTurnDegrees: { prior, revised } });
});
