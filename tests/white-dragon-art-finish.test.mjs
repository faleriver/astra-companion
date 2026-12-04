import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const path = new URL('../src/renderer/src/utils/white-dragon-art-finish.ts', import.meta.url);
const code = ts.transpileModule(readFileSync(path, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
vm.runInNewContext(code, { exports, Uint8Array, Uint8ClampedArray });
const { finishWhiteDragonArtwork: finish, finishWhiteDragonArtworkPatch: patch } = exports;
const width = 903, height = 1379;
const at = (x, y) => (y * width + x) * 4;
const rgba = (data, x, y) => [...data.slice(at(x, y), at(x, y) + 4)];

test('finish preserves face, warm skin, translucent edges, alpha and transparent RGB exactly', () => {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 132; y <= 252; y++) for (let x = 345; x <= 504; x++) pixels.set([199, 190, 213, 255], at(x, y));
  const fixed = [[375, 850, [235, 218, 222, 255]], [319, 250, [205, 198, 215, 254]],
    [300, 250, [205, 198, 215, 0]], [12, 750, [205, 198, 215, 255]], [420, 280, [30, 22, 36, 255]],
    [419, 95, [253, 250, 255, 255]]];
  for (const [x, y, color] of fixed) pixels.set(color, at(x, y));
  const before = pixels.slice();
  finish(pixels, width, height);
  for (let y = 132; y <= 252; y++) for (let x = 345; x <= 504; x++) assert.deepEqual(rgba(pixels, x, y), rgba(before, x, y));
  for (const [x, y, color] of fixed) assert.deepEqual(rgba(pixels, x, y), color);
  for (let i = 3; i < pixels.length; i += 4) assert.equal(pixels[i], before[i]);
});

test('existing silver shadows, white folds and metallic accents receive bounded neutral-lightness relief', () => {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const samples = [[319, 250, [204, 198, 216, 255]], [431, 820, [214, 209, 222, 255]],
    [443, 555, [245, 243, 249, 255]], [418, 100, [247, 244, 251, 255]]];
  for (const [x, y, color] of samples) pixels.set(color, at(x, y));
  finish(pixels, width, height);
  for (const [index, [x, y, before]] of samples.entries()) {
    const after = rgba(pixels, x, y), deltas = after.slice(0, 3).map((v, i) => v - before[i]);
    assert.ok(deltas.every(delta => delta >= -7 && delta <= 4));
    assert.equal(new Set(deltas).size, 1, 'the finish cannot tint the original purple/white palette');
    assert.ok(index < 2 ? deltas[0] < 0 : deltas[0] > 0);
    assert.equal(after[3], before[3]);
  }
});

test('registered atlas patch receives the same finish as the main source, including local detail', () => {
  const source = new Uint8ClampedArray(width * height * 4);
  const left = 350, top = 506, w = 200, h = 125;
  const local = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const tone = 160 + ((x * 3 + y * 5) % 85), color = [tone + 3, tone, tone + 9, 255];
    source.set(color, at(left + x, top + y));
    local.set(color, (y * w + x) * 4);
  }
  finish(source, width, height);
  patch(local, w, h, left, top);
  for (let y = 4; y < h - 4; y++) for (let x = 4; x < w - 4; x++) {
    assert.deepEqual([...local.slice((y * w + x) * 4, (y * w + x) * 4 + 4)], rgba(source, left + x, top + y));
  }
});

test('invalid sizes and patch registration are rejected without partial mutation', () => {
  const pixels = new Uint8ClampedArray([201, 198, 211, 255]);
  const before = pixels.slice();
  assert.throws(() => finish(pixels, 2, 2), /DRAGON_FINISH_DIMENSIONS/);
  assert.throws(() => finish(pixels, 1.5, 1), /DRAGON_FINISH_DIMENSIONS/);
  assert.throws(() => patch(pixels, 1, 1, NaN, 0), /DRAGON_FINISH_DIMENSIONS/);
  assert.deepEqual(pixels, before);
});
