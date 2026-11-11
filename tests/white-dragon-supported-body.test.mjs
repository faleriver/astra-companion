import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const file = new URL('../src/renderer/src/utils/white-dragon-supported-body.ts', import.meta.url);
const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports });
const source = exports.whiteDragonSupportedBodySource;
const distances = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

test('turn and dance retain the drawn chest width, shoulder span and corset length', () => {
  const points = [[315, 307], [507, 311], [359, 393], [488, 393], [414, 535]];
  for (const sign of [-1, 1]) {
    const pose = { turn: .85 * sign, lean: .66 * sign, hipShift: .57 * sign,
      hipTurn: .42 * sign, nearKnee: .34, farKnee: .10, spineFlex: .30 };
    for (const a of points) for (const b of points) {
      assert.ok(Math.abs(distances(source(...a, pose), source(...b, pose)) - distances(a, b)) < 1e-9);
    }
  }
});

test('supported torso placement cannot relocate either shoe or the skirt train', () => {
  for (const point of [[391,1320], [408,1332], [441,1293], [508,1256], [850,1325]]) {
    assert.deepEqual([...source(...point, { lean: 1, hipShift: 1, spineFlex: 1, turn: 1 })], point);
  }
});

test('leaning right carries the upper body right relative to its pelvis', () => {
  // Inverse mapping at the resting chest must sample to its left.
  assert.ok(source(414,320,{lean:.6})[0] < 414 - 10);
  assert.ok(source(414,320,{lean:-.6})[0] > 414 + 10);
});

test('rest is exact and extreme supported transitions do not fold the waist', () => {
  for (let y = 300; y < 1100; y += 4) for (let x = 300; x < 540; x += 8) {
    assert.deepEqual([...source(x,y,{})], [x,y]);
    const pose = { lean: .7, turn: .9, hipShift: .65, nearKnee: .48, spineFlex: .54 };
    const p = source(x,y,pose), px = source(x+.1,y,pose), py = source(x,y+.1,pose);
    const determinant = ((px[0]-p[0])*(py[1]-p[1])-(py[0]-p[0])*(px[1]-p[1]))/.01;
    assert.ok(determinant > .85 && determinant < 1.2, `fold/scale ${determinant} at ${x},${y}`);
  }
});
