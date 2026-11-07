import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = new URL('../src/renderer/src/utils/white-dragon-frame-pacer.ts', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exports = {};
vm.runInNewContext(outputText, { exports });
const { createWhiteDragonFramePacer: pacer } = exports;

function sampledFrames(refresh, target) {
  const draw = pacer(), times = [];
  for (let frame = 0; frame <= refresh; frame++) {
    const at = frame * 1000 / refresh;
    if (draw(at, target)) times.push(at);
  }
  return times;
}

test('30 fps stays evenly spaced on both 60 and 90 Hz refresh', () => {
  for (const refresh of [60, 90]) {
    const times = sampledFrames(refresh, 30);
    assert.equal(times.length, 31);
    for (const [index, at] of times.entries()) assert.ok(Math.abs(at - index * 1000 / 30) < 1e-8);
  }
});

test('60 fps on a 90 Hz display does not drift down to 45 fps', () => {
  const times = sampledFrames(90, 60);
  assert.equal(times.length, 61);
  for (const [index, at] of times.entries()) {
    if (index) assert.ok(at - times[index - 1] <= 2 * 1000 / 90 + 1e-8);
  }
});

test('a missed callback never queues old frames and rate changes remain bounded', () => {
  const draw = pacer();
  assert.equal(draw(0, 60), true);
  assert.equal(draw(900, 60), true);
  assert.equal(draw(900, 60), false);
  assert.equal(draw(910, 60), false);
  assert.equal(draw(917, 60), true);
  assert.equal(draw(930, 30), false);
  assert.equal(draw(951, 30), true);
  assert.equal(draw(968, 60), true);
});
