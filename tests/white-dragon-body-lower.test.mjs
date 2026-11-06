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

const { buildLowerSkinSeam, lowerReveal, transformBodyPelvisPoint, transformLowerCostumePoint } = load('white-dragon-body-lower');
const { sampleFrontLegCycle } = load('white-dragon-front-leg-shape');
const { fullBodyLegs } = load('white-dragon-full-body-poses');
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const samples = Array.from({ length: 181 }, (_, frame) => sampleFrontLegCycle(frame / 180).pose);

test('same pelvis transform anchors both hip joints and preserves hip spacing', () => {
  for (const pose of samples) {
    const near = transformBodyPelvisPoint(fullBodyLegs.left.hip, pose);
    const far = transformBodyPelvisPoint(fullBodyLegs.right.hip, pose);
    assert.ok(distance(near, pose.legs.left.root) < 1e-8);
    assert.ok(distance(far, pose.legs.right.root) < 1e-8);
    assert.ok(Math.abs(distance(near, far) - distance(fullBodyLegs.left.hip, fullBodyLegs.right.hip)) < 1e-8);
    assert.ok(distance(near, transformLowerCostumePoint(fullBodyLegs.left.hip, pose)) < 1e-8);
    assert.deepEqual(transformLowerCostumePoint(fullBodyLegs.left.hip, pose, true), fullBodyLegs.left.hip);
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
  const sequence = samples.map(pose => lowerReveal(pose.legs.left));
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
