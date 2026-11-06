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

const { buildLowerSkinSeam, lowerReveal, transformBodyPelvisPoint, transformLowerCostumePoint } =
  load('white-dragon-body-lower');
const { sampleCoordinatedLegBend, createCoordinatedLegTransform } = load('white-dragon-coordinated-leg');
const { coordinatedFrontLiftOff, coordinatedLegPath } = load('white-dragon-coordinated-leg-path');
const { correctRetakeKnee, retakeKneeWeight } = load('white-dragon-retake-paint');
const { fullBodyLegs } = load('white-dragon-full-body-poses');
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const samples = Array.from({ length: 181 }, (_, frame) => sampleCoordinatedLegBend(Math.min(frame, 180 - frame) / 90));

test('the heel takes weight before lift, and the rigid shoes preserve their planted contacts', () => {
  const { left, right } = fullBodyLegs;
  const transfer = sampleCoordinatedLegBend(coordinatedFrontLiftOff);
  assert.ok(transfer.transfer > .8 && transfer.lift === 0);
  assert.deepEqual(transfer.legs.left.ankle, left.ankle);
  for (const { legs, lift } of samples) {
    const shoe = legs.left;
    if (lift === 0) {
      assert.ok(shoe.supporting);
      assert.deepEqual(shoe.ankle, left.ankle);
      assert.equal(shoe.footRotation, 0);
    } else {
      assert.equal(shoe.supporting, false);
    }
    assert.ok(distance(legs.right.contactPoint, right.ball) < 1e-8);
    assert.deepEqual(legs.right.ankle, right.ankle);
    const mountShoe = createCoordinatedLegTransform('left', shoe, 'shoe');
    for (const sole of ['heel', 'ball', 'toe']) {
      assert.deepEqual(shoe[sole], mountShoe(left[sole]));
      assert.deepEqual(legs.right[sole], right[sole]);
      assert.ok(Math.abs(distance(shoe.ankle, shoe[sole]) - distance(left.ankle, left[sole])) < 1e-8);
      assert.ok(shoe[sole][1] <= shoe.supportY + 1e-8);
    }
  }
});

test('the ankle and shoe opening stay coincident through perspective shortening', () => {
  const points = [fullBodyLegs.left.ankle, [401, 1187], [371, 1204], [425, 1199]];
  for (const { legs } of samples) {
    const transform = createCoordinatedLegTransform('left', legs.left);
    const mountShoe = createCoordinatedLegTransform('left', legs.left, 'shoe');
    for (const point of points) assert.ok(distance(transform(point), mountShoe(point)) < 1e-7);
    const transformRear = createCoordinatedLegTransform('right', legs.right);
    assert.ok(distance(transformRear(fullBodyLegs.right.ankle), legs.right.ankle) < 1e-7);
  }
});

test('the knee corrective follows real depth and preserves all mounting anchors', () => {
  let peak = 0;
  for (const pose of samples) {
    const leg = pose.legs.left, weight = retakeKneeWeight(pose);
    const transform = createCoordinatedLegTransform('left', leg);
    const corrected = point => correctRetakeKnee(point, transform(point), leg.joint, leg.ankle, weight);
    for (const point of [fullBodyLegs.left.hip, fullBodyLegs.left.knee, fullBodyLegs.left.ankle, [353, 768], [401, 1187]]) {
      assert.deepEqual(corrected(point), transform(point));
    }
    const contour = [345, 843];
    peak = Math.max(peak, distance(corrected(contour), transform(contour)));
  }
  assert.equal(retakeKneeWeight(samples[0]), 0);
  assert.equal(retakeKneeWeight(samples[90]), 1);
  assert.ok(peak >= 3.6 && peak < 4);
});

test('all 41 Blender samples preserve the projected knee and shorten it in depth rather than pulling sideways', () => {
  for (const [i, sample] of coordinatedLegPath.entries()) {
    const pose = sampleCoordinatedLegBend(i / 40), { left } = pose.legs;
    assert.ok(distance(left.joint, sample[5].slice(0, 2)) < .001);
    assert.ok(distance(left.ankle, sample[6].slice(0, 2)) < .003);
    assert.ok(Math.abs(left.footRotation * 180 / Math.PI - sample[7]) < .0001);
  }
  const rest = samples[0].legs.left, peak = samples[90].legs.left;
  assert.ok(Math.max(...samples.map(pose => Math.abs(pose.legs.left.joint[0] - rest.joint[0]))) < 12);
  assert.ok(samples[90].kneeForwardPx > 19);
  assert.ok(distance(peak.joint, peak.ankle) < distance(rest.joint, rest.ankle) - 19);
  assert.deepEqual(samples[0], samples[180]);
});

test('same pelvis transform anchors both hip joints and preserves hip spacing', () => {
  for (const pose of samples) {
    const near = transformBodyPelvisPoint(fullBodyLegs.left.hip, pose);
    const far = transformBodyPelvisPoint(fullBodyLegs.right.hip, pose);
    assert.ok(distance(near, pose.legs.left.root) < .001);
    assert.ok(distance(far, pose.legs.right.root) < .001);
    assert.ok(Math.abs(distance(near, far) - distance(fullBodyLegs.left.hip, fullBodyLegs.right.hip)) < 1e-8);
    assert.deepEqual(transformLowerCostumePoint(fullBodyLegs.left.hip, pose), fullBodyLegs.left.hip);
  }
});

test('original rest, neighboring upper border and skirt hem retain exact coordinates', () => {
  for (const pose of samples) {
    for (const p of [[440, 350], [440, 756], [441, 600], [420, 1210], [425, 1320], [310, 1150], [238, 829]]) {
      assert.deepEqual(transformLowerCostumePoint(p, pose), p);
    }
  }
  for (let x = 238; x <= 440; x += 4) for (let y = 486; y <= 1036; y += 4) {
    assert.deepEqual(transformLowerCostumePoint([x, y], samples[0]), [x, y]);
    assert.deepEqual(transformLowerCostumePoint([x, y], samples[180]), [x, y]);
  }
});

test('contact-shaped fabric motion is locally bounded with no folds in the warp field', () => {
  let minimumArea = 1, maximumMovement = 0;
  for (const pose of samples) {
    const move = (x, y) => transformLowerCostumePoint([x, y], pose);
    const step = 6;
    for (let x = 238; x < 440; x += step) for (let y = 486; y < 1036; y += step) {
      const a = move(x, y), b = move(x + step, y), c = move(x, y + step), d = move(x + step, y + step);
      for (const [origin, u, v] of [[a, b, c], [d, c, b]]) {
        const area = ((u[0] - origin[0]) * (v[1] - origin[1]) - (u[1] - origin[1]) * (v[0] - origin[0])) / step ** 2;
        minimumArea = Math.min(minimumArea, area);
      }
      maximumMovement = Math.max(maximumMovement, distance([x, y], a));
    }
  }
  assert.ok(minimumArea > .73, String(minimumArea));
  assert.ok(maximumMovement > 7 && maximumMovement < 9, String(maximumMovement));
});

test('reveal, material correction and lining all ease continuously with actual knee travel', () => {
  const sequence = samples.map(lowerReveal);
  assert.deepEqual(sequence[0], { underpaint: 0, correction: 0, lining: 0, closure: 1 });
  assert.deepEqual(sequence.at(-1), sequence[0]);
  assert.deepEqual(sequence[90], { underpaint: 1, correction: 1, lining: 1, closure: 0 });
  for (const name of ['underpaint', 'correction', 'lining']) {
    assert.ok(sequence[1][name] < .002);
    for (let i = 1; i <= 90; i++) {
      assert.ok(sequence[i][name] >= sequence[i - 1][name]);
      assert.ok(Math.abs(sequence[i][name] - sequence[180 - i][name]) < 1e-12);
    }
  }
  assert.equal(sequence[1].closure, 1);
  for (let i = 1; i <= 90; i++) {
    assert.ok(sequence[i].closure <= sequence[i - 1].closure);
    assert.ok(Math.abs(sequence[i].closure - sequence[180 - i].closure) < 1e-12);
  }
});

test('calibrated skin overlay softens an inside seam while retaining source pixels, ink and exterior alpha', () => {
  const width = 24, height = 22;
  const plate = () => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
  const original = plate(), continuation = plate(), previous = plate(), correction = plate();
  const index = (x, y) => (y * width + x) * 4;
  for (let y = 2; y < 20; y++) for (let x = 0; x < width; x++) {
    if (x >= 2 && x <= 13) original.data.set([240, 205, 219, 255], index(x, y));
    if (x >= 14 && x <= 20) continuation.data.set([246, 228, 225, 255], index(x, y));
  }
  previous.data.set([249, 229, 232, 112], index(10, 10));
  original.data.set([113, 78, 96, 255], index(13, 11));
  original.data.set([234, 201, 220, 145], index(13, 12));
  const raw = original.data.slice();
  const count = buildLowerSkinSeam(original, continuation, previous, correction.data);
  assert.ok(count > 10);
  assert.deepEqual(original.data, raw);
  assert.deepEqual([...correction.data.slice(index(13, 10), index(13, 10) + 3)], [246, 228, 225]);
  assert.ok(correction.data[index(13, 10) + 3] > correction.data[index(8, 10) + 3]);
  for (const [x, y] of [[13, 11], [13, 12], [14, 10], [2, 10], [13, 0]]) {
    assert.equal(correction.data[index(x, y) + 3], 0);
  }
});
