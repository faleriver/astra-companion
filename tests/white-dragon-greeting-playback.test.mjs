import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const source = readFileSync(new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  modules.set(name, exports);
  vm.runInThisContext(`(function (exports, require) {${code}\n})`)(exports, dependency => load(dependency.slice(2)));
  return exports;
}

const { createWhiteDragonGreetingPlayback: playback, whiteDragonGreetingPlaybackDuration: duration } = load('white-dragon-greeting-playback');
const { solveWaistTrim, stillWaistTrim } = load('white-dragon-waist-trim');

test('the chained trim uses fixed endpoints and preserves each painted chain span', () => {
  const rest = solveWaistTrim(stillWaistTrim);
  for (const sway of [-1.45, -.5, 0, .5, 1.45]) {
    const shape = solveWaistTrim({ sway, angles: [.10, -.12, .08] });
    for (let run = 0; run < rest.lengths.length; run++) {
      assert.ok(Math.abs(shape.lengths[run] - rest.lengths[run]) < 1e-5);
      assert.deepEqual(shape.mounts[run], rest.mounts[run]);
    }
    assert.deepEqual(shape.deform([340, 470]), [340, 470]);
  }
  const tassel = solveWaistTrim({ sway: 0, angles: [.10, 0, 0] });
  const a = [431.4, 581], b = [431.4, 606];
  const [ax, ay] = tassel.deform(a), [bx, by] = tassel.deform(b);
  assert.ok(Math.abs(Math.hypot(ax - bx, ay - by) - 25) < 1e-8);
  assert.ok(Math.abs(bx - b[0]) > 2);
});

test('the same fixed-time physics advances independently at both capture rates and outlasts the body', () => {
  const at = hz => Array.from({ length: Math.round(duration * hz) + 1 }, (_, i) => i / hz);
  const draw = hz => { const action = playback(); return at(hz).map(time => action.sample(time)); };
  const fast = draw(60), slow = draw(30);
  assert.deepEqual(slow, fast.filter((_, i) => i % 2 === 0));
  assert.ok(fast.some(frame => !frame.leg && !frame.arm && frame.waist.angles.some(angle => Math.abs(angle) > .001)));
  assert.ok(fast.some(frame => frame.waist.angles.some(angle => Math.abs(angle) > .03)));
  assert.deepEqual(fast[0].waist, stillWaistTrim);
  assert.deepEqual(fast.at(-1).waist, stillWaistTrim);
});

test('stopping from the current pose preserves trim inertia and returns the whole character to rest', () => {
  const action = playback(), time = 1.4;
  const before = action.sample(time);
  action.stop(time);
  assert.deepEqual(action.sample(time), before);
  const early = action.sample(time + .02);
  assert.notDeepEqual(early.waist, stillWaistTrim);
  assert.ok(Math.abs(early.leg - before.leg) < .06);
  const rest = action.sample(time + 2);
  assert.equal(rest.done, true);
  assert.equal(rest.leg, 0);
  assert.equal(rest.arm, 0);
  assert.deepEqual(rest.waist, stillWaistTrim);
});
