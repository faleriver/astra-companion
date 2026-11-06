import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(name, dependencies = {}) {
  const src = readFileSync(new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url), 'utf8');
  const code = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => { assert.ok(name in dependencies); return dependencies[name]; } });
  return exports;
}

test('face expression writes a bounded patch, preserves alpha and restores the source byte for byte', () => {
  const rig = load('white-dragon-rig');
  const { createOriginalDragonFace } = load('white-dragon-original-face', { './white-dragon-rig': rig });
  let original;
  const writes = [];
  const image = (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
  const artwork = { width: 903, height: 1379, getContext: () => ({
    getImageData: (_left, _top, w, h) => {
      original = image(w, h);
      for (let i = 0; i < original.data.length; i += 4) original.data.set([210 + i % 29, 193, 205, 255], i);
      return original;
    },
    createImageData: image,
    putImageData: (value, left, top) => writes.push({ left, top, width: value.width, height: value.height, data: Uint8ClampedArray.from(value.data) }),
  }) };
  const face = createOriginalDragonFace(artwork);
  const neutral = { eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0, mouth: 0 };
  face.apply(neutral);
  assert.equal(writes.length, 0);
  face.apply({ ...neutral, eyeX: .5, rightBlink: 1, blush: .4, mouth: .6 });
  const [animated] = writes;
  assert.ok(animated.left > 350 && animated.left + animated.width < 500);
  assert.ok(animated.top > 130 && animated.top + animated.height < 250);
  assert.notDeepEqual(animated.data, original.data);
  for (let i = 3; i < animated.data.length; i += 4) assert.equal(animated.data[i], original.data[i]);
  face.apply(neutral);
  assert.deepEqual(writes[1].data, original.data);
  face.apply(neutral);
  assert.equal(writes.length, 2);
});
