import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const utility = name => new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url);
const modules = new Map();
function load(source) {
  if (modules.has(source.href)) return modules.get(source.href);
  const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  modules.set(source.href, exports);
  vm.runInNewContext(outputText.replaceAll('import.meta.url', JSON.stringify(source.href)),
    { exports, require: path => load(new URL(`${path}.ts`, source)) }, { filename: source.pathname });
  return exports;
}

const { sampleWhiteDragonFlight: sample, sampleWhiteDragonFlightSurface: surface,
  whiteDragonFlightDuration: duration, whiteDragonFlightPeakLift: maxLift } = load(utility('white-dragon-flight'));
const { neutralWhiteDragonPerformancePose: neutral } = load(utility('white-dragon-performance-motion'));
const { sampleWhiteDragonPerformanceSurface: runtimeSurface } = load(utility('white-dragon-performance-renderer'));
const { dragonArtworkCrop: { width, height } } = load(utility('white-dragon-rig'));

test('flight crouches and extends before moving either contact point', () => {
  const prepare = sample(.16), load = sample(.74), push = sample(.98);
  assert.equal(prepare.phase, 'prepare');
  assert.ok(prepare.pose.gazeY > .15);
  assert.ok(load.pose.nearKnee > .42 && load.pose.farKnee > .30);
  assert.ok(load.pose.nearAnkle > .17 && load.pose.spineFlex > .49);
  assert.ok(push.pose.nearKnee < .08 && push.pose.farKnee < .05 && push.pose.nearAnkle < -.08);
  for (let t = 0; t < .98; t += 1 / 240) {
    assert.equal(sample(t).lift, 0);
    assert.equal(sample(t).x, 0);
  }
  assert.equal(push.lift, 0);
});

test('both shoes travel together in the air and return exactly to the original footprint', () => {
  assert.equal(sample(1.08).phase, 'takeoff');
  assert.equal(sample(1.84).phase, 'airborne');
  assert.equal(sample(2.41).phase, 'descent');
  assert.equal(sample(2.78).phase, 'touchdown');
  assert.equal(sample(3.05).phase, 'cushion');
  assert.equal(sample(3.6).phase, 'settle');
  assert.ok(sample(1.29).lift > .025 && sample(1.83).lift >= .036);
  assert.ok(sample(2.63).lift < .011 && sample(1.83).x < -.01);
  assert.ok(sample(3.06).pose.nearKnee > .44 && sample(3.06).pose.farKnee > .30);
  assert.ok(sample(3.06).pose.spineFlex > .51 && sample(3.55).pose.nearKnee < .10);
  let previous = sample(0);
  for (let t = 0; t < duration + .01; t += 1 / 240) {
    const current = sample(t);
    assert.ok(current.lift >= 0 && current.lift <= maxLift + 1e-12);
    if (t >= 2.78) {
      assert.equal(current.lift, 0);
      assert.equal(current.x, 0);
    }
    assert.ok(Math.abs(current.lift - previous.lift) < .00055);
    assert.ok(Object.values(current.pose).every(value => Number.isFinite(value) && Math.abs(value) <= 1));
    previous = current;
  }
  for (const t of [-1, 0, duration, duration + 1, NaN, Infinity]) assert.equal(sample(t), sample(0));
});

test('asymmetric wing strokes do not move the wing roots, sleeve, exposed tail or shoes', () => {
  const up = sample(.79), down = sample(1.16), coast = sample(1.73);
  assert.ok(up.wingStroke < -.8 && down.wingStroke > .9 && coast.wingStroke < -.65);
  assert.ok(down.wingStroke - down.farWingStroke > .20);
  const left = frame => surface(.075, .456, 1, 0, frame);
  const right = frame => surface(.92, .49, 0, 1, frame);
  assert.ok(left(up).y < -19 && right(up).y < -33);
  assert.ok(left(down).y > 15 && right(down).y > 40);
  const protectedRegions = [[.285, .37, 1, 0], [.676, .403, 0, 1], [.66, .47, 0, 0],
    [.875, .67, 0, 0], [.102, .856, 0, 0], [.455, .971, 0, 0], [.524, .922, 0, 0], [.576, .911, 0, 0]];
  for (let t = 0; t < duration; t += 1 / 60) {
    for (const region of protectedRegions) {
      const { x, y } = surface(...region, sample(t));
      assert.ok(x === 0 && y === 0, `${t},${region}`);
    }
  }
});

test('outer skirt panels have their own delayed recoil above the contact area', () => {
  const stroke = sample(1.16), billow = sample(1.33), touchdown = sample(2.78), cushion = sample(3.13);
  assert.ok(billow.skirtDrift > stroke.skirtDrift && cushion.skirtDrift < touchdown.skirtDrift);
  for (const [x, y] of [[.23, .82], [.68, .886]]) {
    assert.ok(surface(x, y, 0, 0, billow).x > 11);
    assert.ok(surface(x, y, 0, 0, cushion).x < -7);
  }
});

test('the runtime mapping keeps the visible wrist and wing transitions from inverting', () => {
  const points = [[720, 659], [725, 662], [730, 665], [695, 676], [740, 665], [835, 746], [840, 466]];
  for (let index = 0; index <= duration * 60; index++) {
    const seconds = index / 60;
    const flight = sample(seconds);
    const pose = { ...neutral, ...flight.pose };
    const map = (x, y) => {
      const [u, v] = runtimeSurface(x / width, y / height, pose, { phase: flight.phase, flight });
      return [u * width, v * height];
    };
    for (const [x, y] of points) {
      const [u, v] = map(x, y), [a, b] = map(x + 1, y), [c, d] = map(x, y + 1);
      const determinant = (a - u) * (d - v) - (b - v) * (c - u);
      assert.ok(determinant > .40, `${seconds}s at ${x},${y}: ${determinant}`);
    }
  }
});
