import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const file = new URL('../src/renderer/src/utils/white-dragon-body-attachments.ts', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exported = {};
vm.runInNewContext(outputText, { exports: exported }, { filename: file.pathname });
const { bodyAnkletMesh, mountBodyAnklet } = exported;

function rotate(angle, shift = [0, 0]) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return ([x, y]) => [393 + shift[0] + (x - 393) * cos - (y - 1125) * sin,
    1125 + shift[1] + (x - 393) * sin + (y - 1125) * cos];
}

const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angle = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);

test('the original pose is exact and the full anklet band remains on the moving shin', () => {
  const resting = mountBodyAnklet(point => point);
  const skin = rotate(-.34, [14, -12]), posed = mountBodyAnklet(skin);
  for (const x of bodyAnkletMesh.columns) for (const y of bodyAnkletMesh.rows) {
    assert.equal(gap(resting([x, y]), [x, y]), 0);
    if (y <= 1136) assert.equal(gap(posed([x, y]), skin([x, y])), 0);
  }
  for (const pivot of [[369, 1136], [385, 1136]]) assert.equal(gap(posed(pivot), skin(pivot)), 0);
});

test('each pendant retains its own attachment, length and hanging direction', () => {
  for (const tilt of [-.36, -.18, 0, .18, .36]) {
    const posed = mountBodyAnklet(rotate(tilt, [3, -17]));
    for (const [a, b] of [[[365, 1156], [355, 1214]], [[385, 1156], [383, 1174]]]) {
      assert.ok(Math.abs(gap(posed(a), posed(b)) - gap(a, b)) < 1e-9);
      assert.ok(Math.abs(angle(posed(a), posed(b)) - angle(a, b) - tilt / 3) < 1e-9);
    }
  }
});

test('the sampled accessory mesh keeps its winding through the hanging transition', () => {
  const columns = [348, ...bodyAnkletMesh.columns, 419], rows = [1106, ...bodyAnkletMesh.rows, 1220];
  let minimum = 1;
  for (let frame = 0; frame <= 80; frame++) {
    const posed = mountBodyAnklet(rotate((frame - 40) * .01, [5, -14]));
    for (let i = 0; i < columns.length - 1; i++) for (let j = 0; j < rows.length - 1; j++) {
      const a = posed([columns[i], rows[j]]), b = posed([columns[i + 1], rows[j]]);
      const c = posed([columns[i], rows[j + 1]]), d = posed([columns[i + 1], rows[j + 1]]);
      const area = (columns[i + 1] - columns[i]) * (rows[j + 1] - rows[j]);
      for (const [p, q, r] of [[a, b, c], [d, c, b]]) {
        minimum = Math.min(minimum, ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / area);
      }
    }
  }
  assert.ok(minimum > .3, String(minimum));
});
