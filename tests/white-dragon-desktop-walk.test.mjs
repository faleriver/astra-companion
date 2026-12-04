import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const modules = { './white-dragon-rig': { dragonArtworkCrop: { width: 903, height: 1379 } } };
const load = name => {
  const exports = {};
  const file = new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url);
  vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Math, Uint8Array, Uint16Array, Uint8ClampedArray, Float32Array, Float64Array,
    require: id => { assert.ok(modules[id], id); return modules[id]; } });
  modules[`./${name}`] = exports;
  return exports;
};
load('white-dragon-gait');
const { WhiteDragonDesktopLife: Life } = load('white-dragon-desktop-life');
const { sampleWhiteDragonStance: stance, paintWhiteDragonStance: paint, whiteDragonWalkPlate: plate,
  prepareWhiteDragonWalkingAtlas: prepare, whiteDragonWalkFeetFromCss: cssFeet } = load('white-dragon-stance');
const { whiteDragonGpuStanceInputs: inputs } = load('white-dragon-gpu-stance');
const image = (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });

test('walking moves ankle and full shoe equally while the normal stance keeps original soles', () => {
  const rest = stance({}), moved = stance({}, { near: { x: -43, y: 0 }, far: { x: 31, y: -18 } });
  assert.equal(rest.walking, false); assert.equal(moved.walking, true);
  for (const [name, dx, dy] of [['near', -43, 0], ['far', 31, -18]]) {
    assert.equal(moved[name].ankle[0] - rest[name].ankle[0], dx);
    assert.equal(moved[name].ankle[1] - rest[name].ankle[1], dy);
    rest[name].sole.forEach((point, i) => {
      assert.equal(moved[name].sole[i][0] - point[0], dx);
      assert.equal(moved[name].sole[i][1] - point[1], dy);
    });
  }
  const bad = stance({}, { near: { x: Infinity, y: 0 }, far: { x: 0, y: 0 } });
  assert.equal(bad.walking, false);
});

test('actual CPU-composited shoe markers remain planted in desktop world space', context => {
  const atlas = image(plate.width * 5, plate.height), scale = 450 / 1379, pixelRatio = 2;
  const marker = (layer, cx, cy, color) => {
    for (let y = cy - 5; y <= cy + 5; y++) for (let x = cx - 4; x <= cx + 4; x++) {
      atlas.data.set(color, ((y - plate.top) * atlas.width + layer * plate.width + x - plate.left) * 4);
    }
  };
  marker(1, 401, 1332, [250, 20, 20, 255]); marker(2, 480, 1272, [20, 20, 250, 255]);
  let worst = 0;
  for (const direction of ['left', 'right']) {
    const life = new Life(), references = new Map();
    const native = { runId: 1, moving: true, direction, distancePx: 126, durationMs: 2380, elapsedMs: 0, progress: 0 };
    for (let frame = 0; frame <= 140; frame += 2) {
      const at = frame / 60, { travel } = life.sample({ at, roam: native, roamReceivedAt: 0, renderHeight: 450 });
      const output = image(295 * pixelRatio, 450 * pixelRatio);
      const layout = { left: 0, top: 0, width: 903 * scale * pixelRatio, height: 450 * pixelRatio };
      const feet = cssFeet(travel, layout, pixelRatio);
      paint(output, atlas, layout, stance({}, feet));
      const sums = { near: [0, 0, 0], far: [0, 0, 0] };
      for (let y = 340 * pixelRatio; y < output.height; y++) for (let x = 75 * pixelRatio; x < 195 * pixelRatio; x++) {
        const index = (y * output.width + x) * 4, alpha = output.data[index + 3] / 255;
        if (!alpha) continue;
        const name = output.data[index] > output.data[index + 2] ? 'near' : 'far';
        sums[name][0] += (x + .5) * alpha; sums[name][1] += (y + .5) * alpha; sums[name][2] += alpha;
      }
      for (const [name, offset] of [['near', .31], ['far', .81]]) {
        const sum = sums[name]; assert.ok(sum[2] > 1, `Rendered ${name} shoe must exist`);
        if (!travel[name].supporting) continue;
        const p = [sum[0] / sum[2] / pixelRatio + travel.distance * (direction === 'left' ? -1 : 1), sum[1] / sum[2] / pixelRatio];
        const key = name + ':' + Math.floor(travel.distance / travel.strideLength + offset);
        if (!references.has(key)) references.set(key, p);
        const ref = references.get(key);
        worst = Math.max(worst, Math.hypot(p[0] - ref[0], p[1] - ref[1]));
      }
    }
  }
  assert.ok(worst < .30, `Actual raster shoe drift must remain subpixel: ${worst}`);
  context.diagnostic(`Measured raster centroid support drift: ${worst} CSS pixels`);
});

test('CSS foot cancellation remains identical at DPR 1, 2 and 3 backing resolutions', () => {
  const feet = { near: { x: -16, y: 0 }, far: { x: 12, y: -8 } };
  const expected = cssFeet(feet, { width: 903 * 450 / 1379, height: 450 }, 1);
  for (const dpr of [1, 2, 3]) {
    const converted = cssFeet(feet, { width: 903 * 450 / 1379 * dpr, height: 450 * dpr }, dpr);
    assert.ok(Math.abs(converted.near.x - expected.near.x) < 1e-12);
    assert.ok(Math.abs(converted.far.y - expected.far.y) < 1e-12);
  }
  assert.equal(cssFeet(feet, { width: 0, height: 450 }, 2), undefined);
});

test('GPU inputs preserve the same registered shoe translation and walking crop', () => {
  const state = stance({}, { near: { x: -40, y: 0 }, far: { x: 29, y: -13 } });
  const values = inputs({ left: 12, top: 4, width: 903, height: 1379 }, state);
  assert.deepEqual([...values.footShift], [-40, 0, 29, -13]);
  assert.deepEqual([...values.plateRegion], [222, 631, 374, 748]);
  assert.equal(values.walking, 1);
  assert.equal(values.stance[0], 1);
  const normal = inputs({ left: 0, top: 0, width: 903, height: 1379 }, stance({}));
  assert.equal(normal.walking, 0);
  assert.deepEqual([...normal.footShift], [0, 0, 0, 0]);
});

test('runtime walking atlas retains the full source toe below the old crop and keeps shoes separate', () => {
  const source = image(903, 1379), atlas = image(1350, 676), result = image(1870, 748);
  source.data.set([200, 194, 211, 255], (1337 * 903 + 404) * 4);
  atlas.data.set([235, 230, 241, 255], ((1260 - 631) * 1350 + 3 * 270 + 470 - 274) * 4);
  prepare(atlas, source, result);
  const sample = (layer, x, y) => [...result.data.slice(((y - 631) * 1870 + layer * 374 + x - 222) * 4,
    ((y - 631) * 1870 + layer * 374 + x - 222) * 4 + 4)];
  assert.deepEqual(sample(1, 404, 1337), [200, 194, 211, 255]);
  assert.deepEqual(sample(2, 470, 1260), [235, 230, 241, 255]);
  assert.deepEqual(sample(3, 470, 1260), [0, 0, 0, 0]);
});
