import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = new URL('../src/renderer/src/utils/white-dragon-renderer.ts', import.meta.url);
const code = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
vm.runInNewContext(code, { exports, require: () => ({}), Uint8Array, Uint8ClampedArray });
const { refineDragonEdgeMatte: refine } = exports;

function field(width = 15, height = 11) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  return {
    width, height, pixels,
    set(x, y, color) { pixels.set(color, (y * width + x) * 4); },
    at(x, y) { return [...pixels.slice((y * width + x) * 4, (y * width + x) * 4 + 4)]; },
    refine() { refine(pixels, width, height); },
  };
}

test('local matte recovery preserves white-background color and removes a dark-background halo', () => {
  const image = field();
  for (let y = 3; y <= 7; y++) for (let x = 4; x <= 6; x++) image.set(x, y, [150, 130, 160, 255]);
  const fringe = [242, 240, 244, 255];
  image.set(3, 5, fringe);
  image.refine();
  const recovered = image.at(3, 5), alpha = recovered[3] / 255;
  assert.ok(alpha > .08 && alpha < .2);
  for (let channel = 0; channel < 3; channel++) {
    assert.ok(Math.abs(recovered[channel] * alpha + 254 * (1 - alpha) - fringe[channel]) < 1);
    assert.ok(recovered[channel] * alpha < fringe[channel] - 180);
  }
  assert.deepEqual(image.at(5, 5), [150, 130, 160, 255]);
});

test('isolated pale specks disappear while thin connected strands and opaque highlights remain', () => {
  const image = field(25, 15);
  image.set(2, 2, [247, 246, 248, 255]);
  image.set(2, 7, [245, 245, 246, 255]);
  image.set(3, 7, [245, 245, 246, 255]);
  for (let x = 10; x <= 20; x++) image.set(x, 3, [243, 241, 244, 255]);
  for (let y = 8; y <= 12; y++) for (let x = 12; x <= 17; x++) image.set(x, y, [235, 233, 239, 255]);
  image.refine();
  assert.equal(image.at(2, 2)[3], 0);
  assert.equal(image.at(2, 7)[3], 0);
  assert.equal(image.at(3, 7)[3], 0);
  for (let x = 10; x <= 20; x++) assert.equal(image.at(x, 3)[3], 255);
  assert.deepEqual(image.at(14, 10), [235, 233, 239, 255]);
});

test('existing antialias coverage and dark hair strokes keep their source pixels', () => {
  const image = field();
  image.set(5, 5, [160, 145, 175, 255]);
  image.set(7, 5, [235, 229, 242, 127]);
  const before = image.pixels.slice();
  image.refine();
  assert.deepEqual(image.pixels, before);
  assert.throws(() => refine(new Uint8ClampedArray(1), 2, 2), /DRAGON_EDGE_DIMENSIONS/);
});

test('gray outline transitions and compressed white paper recover coverage without repainting ink', () => {
  const image = field(20, 15);
  for (let y = 3; y <= 11; y++) for (let x = 5; x <= 9; x++) image.set(x, y, [54, 44, 74, 255]);
  image.set(4, 6, [154, 149, 164, 255]);
  image.set(4, 8, [255, 255, 255, 255]);
  image.refine();
  assert.ok(image.at(4, 6)[3] > 120 && image.at(4, 6)[3] < 135);
  assert.ok(image.at(4, 8)[3] <= 16);
  for (const [y, original] of [[6, [154, 149, 164]], [8, [255, 255, 255]]]) {
    const edge = image.at(4, y), alpha = edge[3] / 255;
    for (let channel = 0; channel < 3; channel++) {
      assert.ok(Math.abs(edge[channel] * alpha + 254 * (1 - alpha) - original[channel]) < 1);
    }
  }
  assert.deepEqual(image.at(7, 7), [54, 44, 74, 255]);
});

test('a separate dark contour across a transparent gap is not a color reference', () => {
  const image = field(15, 15);
  for (let y = 4; y <= 10; y++) image.set(5, y, [243, 241, 244, 255]);
  // Two pale neighbors bias the exterior normal toward the separate dark line.
  image.set(4, 6, [243, 241, 244, 255]);
  image.set(4, 8, [243, 241, 244, 255]);
  for (let y = 3; y <= 11; y++) image.set(7, y, [150, 130, 160, 255]);
  const before = image.at(5, 7);
  image.refine();
  assert.deepEqual(image.at(5, 7), before);
});
