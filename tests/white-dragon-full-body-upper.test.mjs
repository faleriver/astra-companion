import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function imageData(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function fixtureCanvas(width, height) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const ctx = {
    createImageData: imageData,
    drawImage: image => pixels.set(image.pixels),
    getImageData(x, y, w, h) {
      const image = imageData(w, h);
      for (let row = 0; row < h; row++) {
        const offset = ((row + y) * width + x) * 4;
        image.data.set(pixels.subarray(offset, offset + w * 4), row * w * 4);
      }
      return image;
    },
    putImageData(image, x, y) {
      for (let row = 0; row < image.height; row++) {
        const offset = row * image.width * 4;
        pixels.set(image.data.subarray(offset, offset + image.width * 4), ((row + y) * width + x) * 4);
      }
    },
  };
  return { width, height, pixels, getContext: () => ctx };
}

const { createFullBodyUpper, sampleFullBodyWrist } = loadUtilities();
function loadUtilities() {
  const modules = new Map([
    ['./white-dragon-arm-torso-assets', { canvas: fixtureCanvas, context: canvas => canvas.getContext() }],
    ['./white-dragon-rig', { dragonArtworkCrop: { width: 903, height: 1379 } }],
  ]);
  function load(name) {
    if (modules.has(name)) return modules.get(name);
    const source = readFileSync(new URL(`../src/renderer/src/utils/${name.slice(2)}.ts`, import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    } }).outputText;
    const exports = {};
    vm.runInThisContext(`(function(exports, require) {${compiled}\n})`)(exports, load);
    modules.set(name, exports);
    return exports;
  }
  return load('./white-dragon-full-body-upper');
}

const travel = ({ source, posed }) => Math.hypot(posed[0] - source[0], posed[1] - source[1]);

test('upper-body wrist range preserves every triangle and pins the original torso and sleeve roots', () => {
  for (let degrees = -6; degrees <= 6; degrees += .25) {
    const { landmarks, minAreaRatio, vertices, positions, region } = sampleFullBodyWrist(degrees);
    assert.ok(minAreaRatio > .3, `area ratio at ${degrees}°: ${minAreaRatio}`);
    for (const name of ['shoulder', 'elbow', 'sleeveRoot', 'sleeveUpper']) {
      assert.equal(travel(landmarks[name]), 0, name);
    }
    for (let i = 0; i < vertices.length; i += 2) {
      const x = vertices[i], y = vertices[i + 1];
      if (x === region.x || x === region.x + region.width || y === region.y || y === region.y + region.height) {
        assert.equal(positions[i], x);
        assert.equal(positions[i + 1], y);
      }
    }
  }
  assert.equal(sampleFullBodyWrist(360).degrees, 6);
  assert.equal(sampleFullBodyWrist(-360).degrees, -6);
  const invalid = sampleFullBodyWrist(Infinity);
  assert.deepEqual(invalid.positions, invalid.vertices);
});

test('distal arm and cuff move with the hand while preserving forearm and hand reference lengths', () => {
  const { landmarks } = sampleFullBodyWrist();
  assert.ok(travel(landmarks.wrist) > 2);
  assert.ok(travel(landmarks.cuff) > 1);
  assert.ok(travel(landmarks.tip) > 10);
  const forearm = Math.hypot(landmarks.wrist.source[0] - landmarks.elbow.source[0], landmarks.wrist.source[1] - landmarks.elbow.source[1]);
  const posedForearm = Math.hypot(landmarks.wrist.posed[0] - landmarks.elbow.posed[0], landmarks.wrist.posed[1] - landmarks.elbow.posed[1]);
  assert.ok(Math.abs(forearm - posedForearm) < 1e-10);
  const hand = Math.hypot(landmarks.tip.source[0] - landmarks.wrist.source[0], landmarks.tip.source[1] - landmarks.wrist.source[1]);
  const posedHand = Math.hypot(landmarks.tip.posed[0] - landmarks.wrist.posed[0], landmarks.tip.posed[1] - landmarks.wrist.posed[1]);
  assert.ok(Math.abs(hand - posedHand) < 1e-10);
});

test('rest reuses the reference and a posed sample only resamples the bounded distal patch', () => {
  const reference = fixtureCanvas(903, 1379);
  for (let i = 0; i < reference.pixels.length; i += 4) {
    reference.pixels.set([(i / 4) % 255, 48, 142, 255], i);
  }
  const before = reference.pixels.slice();
  const upper = createFullBodyUpper(reference);
  assert.equal(upper.torsoArmsBase, reference);
  assert.equal(upper.renderLocalWrist(0).source, reference);
  const { source, debug } = upper.renderLocalWrist();
  assert.notEqual(source, reference);
  assert.deepEqual(reference.pixels, before);
  const { x, y, width, height } = debug.region;
  let altered = 0;
  for (let row = 0; row < reference.height; row++) {
    const start = row * reference.width * 4, end = start + reference.width * 4;
    if (row < y || row >= y + height) {
      assert.deepEqual(source.pixels.subarray(start, end), before.subarray(start, end));
    } else {
      const patchStart = start + x * 4, patchEnd = patchStart + width * 4;
      assert.deepEqual(source.pixels.subarray(start, patchStart), before.subarray(start, patchStart));
      assert.deepEqual(source.pixels.subarray(patchEnd, end), before.subarray(patchEnd, end));
      for (let i = patchStart; i < patchEnd; i += 4) if (source.pixels[i] !== before[i]) altered++;
    }
  }
  assert.ok(altered > 500);
  assert.equal(upper.renderLocalWrist(0).source, reference);
});
