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
  whiteDragonFlightDuration: duration, whiteDragonFlightPeakLift: maxLift, settleWhiteDragonFlight: settle } = load(utility('white-dragon-flight'));
const { neutralWhiteDragonPerformancePose: neutral } = load(utility('white-dragon-performance-motion'));
const { sampleWhiteDragonPerformanceSurface: runtimeSurface } = load(utility('white-dragon-performance-renderer'));
const { dragonArtworkCrop: { width, height } } = load(utility('white-dragon-rig'));

const frames = Array.from({ length: Math.ceil(duration * 240) }, (_, index) => ({ t: index / 240, ...sample(index / 240) }));
const contact = [[.455, .971], [.524, .922], [.576, .911]];
const flightPhases = new Set(['takeoff', 'airborne', 'descent']);

function peak(framesToSearch, value) {
  return framesToSearch.reduce((best, frame) => value(frame) > value(best) ? frame : best);
}

test('flight loads and extends while planted, follows one airborne arc and cushions after touchdown', () => {
  const loaded = peak(frames.filter(frame => frame.phase === 'loading'), frame => frame.pose.nearKnee);
  const launch = frames.find(frame => frame.lift > 0);
  const air = frames.filter(frame => frame.lift > 0);
  const apex = peak(air, frame => frame.lift);
  const cushioned = peak(frames.filter(frame => frame.phase === 'cushion'), frame => frame.pose.nearKnee);
  assert.ok(loaded.pose.nearKnee > .30 && loaded.pose.farKnee > .22 && loaded.pose.spineFlex > .35);
  assert.ok(launch.pose.nearKnee < .10 && launch.pose.farKnee < .09);
  assert.ok(launch.pose.nearAnkle < 0 && launch.lift < .002);
  assert.ok(apex.lift >= maxLift - .00002 && apex.airTuck > .85);
  assert.ok(cushioned.pose.nearKnee > .35 && cushioned.pose.farKnee > .25 && cushioned.pose.spineFlex > .35);
  for (let i = 1; i < air.length; i++) {
    assert.ok(air[i].t <= apex.t ? air[i].lift >= air[i - 1].lift : air[i].lift <= air[i - 1].lift,
      `lift reversed a second time at ${air[i].t}`);
  }
  for (const frame of frames) {
    assert.ok(frame.lift >= 0 && frame.lift <= maxLift + 1e-12);
    assert.ok(Object.values(frame.pose).every(value => Number.isFinite(value) && Math.abs(value) <= 1));
    if (!flightPhases.has(frame.phase)) {
      assert.equal(frame.lift, 0);
      assert.equal(frame.x, 0);
      assert.equal(frame.airTuck, 0);
      for (const [x, y] of contact) {
        const displacement = surface(x, y, 0, 0, frame);
        assert.ok(displacement.x === 0 && displacement.y === 0, `contact moved at ${frame.t}`);
      }
    }
  }
  assert.equal(air.at(-1).airTuck, 0);
  for (const t of [-1, 0, duration, duration + 1, NaN, Infinity]) assert.equal(sample(t), sample(0));
});

test('the far shin, ankle, cuff and shoe recover the original footprint together before landing', () => {
  const apex = peak(frames, frame => frame.airTuck);
  const farKnee = surface(.517, .643, 0, 0, apex);
  const shin = surface(.525, .805, 0, 0, apex);
  const ankle = surface(.527, .883, 0, 0, apex);
  const sole = surface(.524, .922, 0, 0, apex);
  const nearSole = surface(.455, .971, 0, 0, apex);
  assert.ok(farKnee.y < 0 && shin.y < farKnee.y);
  assert.ok(ankle.y < -9 && Math.abs(ankle.y - sole.y) < .1, 'shoe and ankle must share their motion');
  assert.ok(nearSole.x === 0 && nearSole.y === 0);
});

test('asymmetric wings power a takeoff then brake with no effect on the sleeve or tail roots', () => {
  const prepared = frames.filter(frame => frame.phase === 'loading' || frame.phase === 'push');
  const up = peak(prepared, frame => -frame.wingStroke);
  const down = peak(frames, frame => frame.wingStroke);
  const brake = peak(frames.filter(frame => frame.phase === 'descent'), frame => -frame.wingStroke);
  assert.ok(up.wingStroke < -.7 && down.wingStroke > .8 && brake.wingStroke < -.45);
  assert.ok(down.wingStroke - down.farWingStroke > .19);
  const left = frame => surface(.075, .456, 1, 0, frame);
  const right = frame => surface(.92, .49, 0, 1, frame);
  assert.ok(left(up).y < -19 && right(up).y < -29);
  assert.ok(left(down).y > 14 && right(down).y > 36);
  const protectedRegions = [[.285, .37, 1, 0], [.676, .403, 0, 1], [.66, .47, 0, 0],
    [.875, .67, 0, 0], [.102, .856, 0, 0], [.455, .971, 0, 0]];
  for (const frame of frames) for (const region of protectedRegions) {
    const displacement = surface(...region, frame);
    assert.ok(displacement.x === 0 && displacement.y === 0, `${frame.t},${region}`);
  }
});

test('outer skirt panels trail the downstroke and recoil after touchdown', () => {
  const stroke = peak(frames, frame => frame.wingStroke);
  const billow = peak(frames, frame => frame.skirtDrift);
  const recoil = peak(frames, frame => -frame.skirtDrift);
  assert.ok(billow.t > stroke.t && recoil.phase === 'cushion');
  for (const [x, y] of [[.23, .82], [.68, .886]]) {
    assert.ok(surface(x, y, 0, 0, billow).x > 10);
    assert.ok(surface(x, y, 0, 0, recoil).x < -7);
  }
});

test('interruption starts at the current pose and uses a physical landing only while airborne', () => {
  for (const phase of ['loading', 'push', 'takeoff', 'airborne', 'descent', 'cushion']) {
    const active = frames.filter(frame => frame.phase === phase);
    const frame = active[Math.floor(active.length / 2)];
    const release = settle(frame.t);
    const start = release.sample(0);
    assert.equal(start.lift, frame.lift);
    assert.equal(start.x, frame.x);
    assert.deepEqual(start.pose, frame.pose);
    assert.equal(start.flight.airTuck, frame.airTuck);
    assert.equal(start.flight.wingStroke, frame.wingStroke);
    assert.ok(release.duration > .35 && release.duration < 1.25);
    let landed = false;
    let previous = start;
    for (let elapsed = .002; elapsed < release.duration; elapsed += .002) {
      const current = release.sample(elapsed);
      assert.ok(Math.abs(current.lift - previous.lift) < .001);
      if (!frame.lift || landed || current.lift <= 0) {
        assert.ok(current.lift === 0 && current.x === 0 && current.flight.airTuck === 0);
        landed = true;
      }
      previous = current;
    }
    assert.equal(release.sample(release.duration).lift, 0);
    assert.equal(release.sample(release.duration).phase, 'rest');
  }
});

test('the runtime mapping keeps the visible wrist and wing transitions from inverting', () => {
  const points = [[720, 659], [725, 662], [730, 665], [695, 676], [740, 665], [835, 746], [840, 466], [471, 1168], [474, 1240], [495, 1300], [451, 1253]];
  for (let index = 0; index <= duration * 60; index++) {
    const seconds = index / 60;
    const flight = sample(seconds);
    const pose = { ...neutral, ...flight.pose };
    const map = (x, y) => {
      const [u, v] = runtimeSurface(x / width, y / height, pose, { phase: flight.phase, flight, bodySupport: 1 });
      return [u * width, v * height];
    };
    for (const [x, y] of points) {
      const [u, v] = map(x, y), [a, b] = map(x + 1, y), [c, d] = map(x, y + 1);
      const determinant = (a - u) * (d - v) - (b - v) * (c - u);
      assert.ok(determinant > .40, `${seconds}s at ${x},${y}: ${determinant}`);
    }
  }
});
