import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(name, dependencies = {}) {
  const source = readFileSync(new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url), 'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports, require: name => dependencies[name] });
  return exports;
}
const rig = load('white-dragon-rig');
const { finishWhiteDragonFace } = load('white-dragon-face-finish', { './white-dragon-rig': rig });
const width = 123, height = 97;
const raster = () => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < data.length; p += 4) data.set([252, 241, 243, 255], p);
  return data;
};

test('real original-eye pigment gains bounded depth while bright pixels and hue stay intact', () => {
  const data = raster();
  // Original registered source ROI x28..38/y38..46, RGB only, no synthetic detail.
  const eye = Buffer.from('ZExjclpzfmWBeWB9d158c1p5hWyLeF98X0ZgaVFpcFhui3aOk32YmYKgn4inpY2uoImtkHmboIiqq5S1jHSSeV98lH6amIOfmYSgnoiqo42zp5G2iHKYwKrQ7db50rvilX2jk3+amoahnoqppJCyp5O2t6LIfGaQnoiy79n8xbDajXiikYCZnYumpJGwqZa3sp/DpZK6hHGZdmGNnoq2lH+rkHynloKdn4unppKxsp2+p5G4qZO9tJ7JeGKOX0l0dmCLnYexpZCsqZWxsZu6qJO1rZe8y7Xcz7njrpfEdV2KfmeUsJnFo4+qw6/LrZi3tJ/BybPY1cDm0brk1b/pqZK9o4y2y7Xgt6O+p5SvvKfFzrnZ0r3g1b/k1b/l0bvg073i18Hn4cvw', 'base64');
  for (let y = 0; y < 9; y++) for (let x = 0; x < 11; x++) {
    data.set(eye.subarray((y * 11 + x) * 3, (y * 11 + x) * 3 + 3), ((y + 38) * width + x + 28) * 4);
  }
  const original = data.slice();
  finishWhiteDragonFace(data, width, height);
  let changed = 0;
  for (let p = 0; p < data.length; p += 4) {
    assert.equal(data[p + 3], original[p + 3]);
    for (let k = 0; k < 3; k++) {
      assert.ok(data[p + k] <= original[p + k], 'no artificial bright edge or highlight');
      assert.ok(original[p + k] - data[p + k] <= 8, 'pigment change stays bounded');
    }
    if (data[p] !== original[p] || data[p + 1] !== original[p + 1] || data[p + 2] !== original[p + 2]) {
      changed++;
      const ratios = [0, 1, 2].map(k => data[p + k] / original[p + k]);
      assert.ok(Math.max(...ratios) - Math.min(...ratios) < .018, 'common RGB scale preserves the original violet hue');
    }
  }
  assert.ok(changed > 45, 'actual painted iris and lash pixels respond');
});

test('mouth, skin, existing highlights, alpha edges and all pixels outside the eyes remain exact', () => {
  const data = raster();
  for (let p = 0; p < data.length; p += 4) data.set([106, 72, 126, 255], p);
  const points = [[33, 43, [248, 244, 250, 255]], [89, 26, [255, 255, 255, 255]],
    [34, 44, [247, 218, 225, 255]], [36, 43, [80, 45, 95, 244]], [88, 27, [80, 45, 95, 0]]];
  for (const [x, y, pixel] of points) data.set(pixel, (y * width + x) * 4);
  const original = data.slice();
  finishWhiteDragonFace(data, width, height);
  let changed = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    assert.equal(data[p + 3], original[p + 3]);
    const inEye = rig.dragonLandmarks.eyeSlopes.some((slope, index) => {
      const [cx, cy, rx, ry] = [rig.dragonLandmarks.leftEye, rig.dragonLandmarks.rightEye][index];
      const nx = (x + .5 + 359 - cx * 903) / (rx * 903);
      const ny = (y + .5 + 139 - cy * 1379 - slope * (x + .5 + 359 - cx * 903)) / (ry * 1379);
      return Math.abs(nx) < 1.2 && Math.abs(ny) < 1.25;
    });
    if (!inEye) assert.deepEqual(data.subarray(p, p + 4), original.subarray(p, p + 4));
    if (data[p] !== original[p]) changed++;
  }
  for (const [x, y] of points) {
    const p = (y * width + x) * 4;
    assert.deepEqual(data.subarray(p, p + 4), original.subarray(p, p + 4));
  }
  assert.ok(changed > 100);
});

test('unregistered dimensions or malformed buffers are left untouched', () => {
  for (const [w, h, data] of [[124, 97, new Uint8ClampedArray(124 * 97 * 4)],
    [123, 98, new Uint8ClampedArray(123 * 98 * 4)], [123, 97, new Uint8ClampedArray(8)]]) {
    data.fill(95);
    const original = data.slice();
    finishWhiteDragonFace(data, w, h);
    assert.deepEqual(data, original);
  }
});
