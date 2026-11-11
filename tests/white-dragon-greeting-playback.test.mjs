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
const { waistJewelryBounds, whiteDragonWaistJewelryTransforms } = load('white-dragon-waist-jewelry');
const { stancePlate } = load('white-dragon-stance');
const { createWhiteDragonMaterialMotion } = load('white-dragon-material-motion');
const { WhiteDragonPerformanceController: Controller } = load('white-dragon-performance-controller');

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

test('independent chain and short tassels keep their mounts and do not enter the stance atlas', () => {
  const { left, top, width, height } = waistJewelryBounds;
  assert.ok(top + height <= stancePlate.top);
  const paintedTassels = [[421, 570, 440, 617], [466, 576, 483, 623], [518, 572, 535, 621]];
  for (const sway of [-1.45, 0, 1.45]) for (const angle of [-.23, 0, .23]) {
    const trim = solveWaistTrim({ sway, angles: [0, 0, 0] });
    for (const [a, b] of trim.mounts) {
      assert.equal(trim.chainOffsetAt(a[0]), 0);
      assert.equal(trim.chainOffsetAt(b[0]), 0);
    }
    for (const [index, transform] of whiteDragonWaistJewelryTransforms(trim, angle).entries()) {
      const [x, y] = transform.pin;
      assert.equal(transform.drop, trim.chainOffsetAt(x));
      if (!angle) assert.equal(transform.angle, 0);
      const sin = Math.sin(transform.angle), cos = Math.cos(transform.angle);
      const [x0, y0, x1, y1] = paintedTassels[index];
      for (const sx of [x0, x1]) for (const sy of [y0, y1]) {
        const px = x + cos * (sx - x) - sin * (sy - y);
        const py = y + transform.drop + sin * (sx - x) + cos * (sy - y);
        assert.ok(px > left + 2 && px < left + width - 2);
        assert.ok(py > top + 2 && py < top + height - 2 && py < stancePlate.top - 2);
      }
    }
  }
});

test('a second interrupted bow carries metal motion and both rounds settle to exact zero', () => {
  const actor = new Controller(), materials = createWhiteDragonMaterialMotion();
  for (const origin of [1, 6]) {
    assert.equal(actor.preview('greet', origin), true);
    let active = 0, afterStop = 0, rest;
    for (let frame = 0; frame <= 210; frame++) {
      const at = origin + frame / 60;
      if (frame === 74) actor.interrupt(at);
      actor.setState('idle', at);
      const material = materials.sample(actor.sample(at), at);
      const sway = material.waistChain.sag, angle = material.pendant.angle;
      const trim = solveWaistTrim({ sway, angles: [0, 0, 0] });
      const amount = Math.abs(sway) + whiteDragonWaistJewelryTransforms(trim, angle)
        .reduce((sum, part) => sum + Math.abs(part.angle), 0);
      if (frame < 74) active = Math.max(active, amount);
      else if (frame < 104) afterStop = Math.max(afterStop, amount);
      rest = amount;
    }
    assert.ok(active > .1 && afterStop > .1);
    assert.equal(rest, 0);
  }
});
