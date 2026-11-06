import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const exported = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/renderer/src/utils/white-dragon-gait.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: exported });
const { sampleDragonWalkTravel: travel, sampleDragonGroundedGait: gait } = exported;

test('travel covers the actual native route with zero-speed gentle endpoints and steady 75 px/s', () => {
  const distance = 1528;
  const duration = Math.round(distance / 75 * 1000 + 700) / 1000;
  const start = travel(0, duration, distance), end = travel(duration, duration, distance);
  assert.equal(start.distance, 0); assert.equal(start.speed, 0); assert.equal(start.acceleration, 0);
  assert.equal(end.distance, distance); assert.equal(end.speed, 0); assert.equal(end.acceleration, 0);
  assert.equal(end.done, true); assert.equal(end.progress, 1);
  assert.ok(Math.abs(travel(5, duration, distance).speed - 75) < .002);
  let lastDistance = -1;
  for (let time = 0; time <= duration; time += .01) {
    const current = travel(time, duration, distance);
    assert.ok(current.distance >= lastDistance && current.distance <= distance);
    assert.ok(current.activity >= 0 && current.activity <= 1);
    lastDistance = current.distance;
  }
});

test('reported speed matches measured trajectory velocity through acceleration, cruise and braking', () => {
  const duration = 12.7, distance = 900, epsilon = .00001;
  for (const time of [.01, .2, .5, .7, 1, 6, 12, 12.1, 12.4, 12.69]) {
    const measured = (travel(time + epsilon, duration, distance).distance - travel(time - epsilon, duration, distance).distance) / (2 * epsilon);
    assert.ok(Math.abs(measured - travel(time, duration, distance).speed) < .00001, `${time}: ${measured}`);
  }
});

test('each support foot remains at one world position across its complete stance', () => {
  for (const strideLength of [65.2173913043, 90, 110]) {
    for (const phaseOffset of [.31, .81]) {
      for (let cycle = 1; cycle <= 20; cycle++) {
        const worldPositions = [];
        for (let phase = .005; phase < .62; phase += .005) {
          const distance = (cycle + phase - phaseOffset) * strideLength;
          const foot = gait({ distance, strideLength, phaseOffset });
          assert.equal(foot.supporting, true); assert.equal(foot.y, 0);
          worldPositions.push(distance + foot.x);
          // Mirroring to a left-facing character negates both travel and local x.
          assert.equal(-distance - foot.x, -(distance + foot.x));
        }
        assert.ok(Math.max(...worldPositions) - Math.min(...worldPositions) < 1e-8);
      }
    }
  }
});

test('distance-driven grounding survives the complete eased native journey and 1px window rounding', () => {
  const distance = 1528, duration = 21.073, previous = new Map();
  for (let time = 0; time <= duration; time += 1 / 120) {
    const body = travel(time, duration, distance);
    for (const phaseOffset of [.31, .81]) {
      const foot = gait({ distance: body.distance, strideLength: 90, phaseOffset, liftScale: body.activity });
      const cycle = Math.floor(body.distance / 90 + phaseOffset);
      if (!foot.supporting) continue;
      const world = Math.round(body.distance) + foot.x;
      const key = `${phaseOffset}:${cycle}`;
      if (!previous.has(key)) previous.set(key, world);
      assert.ok(Math.abs(world - previous.get(key)) <= 1.0000001, `${time}: planted foot slid`);
    }
  }
});

test('alternating support, centered starting feet and lifted recovery form a real gait', () => {
  for (let distance = 0; distance < 900; distance += .5) {
    const near = gait({ distance, strideLength: 90, phaseOffset: .31 });
    const far = gait({ distance, strideLength: 90, phaseOffset: .81 });
    assert.ok(near.supporting || far.supporting, 'both feet cannot be airborne');
    assert.ok(near.y <= 0 && far.y <= 0);
  }
  for (const phaseOffset of [.31, .81]) assert.ok(Math.abs(gait({ distance: 0, strideLength: 90, phaseOffset, liftScale: 0 }).x) < 1e-10);
  const raised = gait({ distance: 0, strideLength: 90, phaseOffset: .81 });
  assert.ok(Math.abs(raised.y + 12) < 1e-10);
});

test('toe-off and touchdown preserve position and velocity without a sudden horizontal jerk', () => {
  const strideLength = 90, epsilon = 1e-4;
  for (const boundary of [.62, 1, 1.62, 2]) {
    const distance = boundary * strideLength;
    const sample = d => gait({ distance: d, strideLength, phaseOffset: 0 });
    const before = sample(distance - epsilon), at = sample(distance), after = sample(distance + epsilon);
    assert.ok(Math.abs(after.x - before.x) < .001);
    assert.ok(Math.abs((at.x - before.x) / epsilon + 1) < .00001);
    assert.ok(Math.abs((after.x - at.x) / epsilon + 1) < .00001);
    assert.ok(Math.abs(after.y - before.y) < .000001);
  }
});

test('braking lowers any raised toe continuously and finishes with both feet on the floor', () => {
  for (const distance of [31, 50, 90, 126, 1528, 1555]) {
    const duration = distance / 75 + .7;
    const sample = time => {
      const body = travel(time, duration, distance);
      return [.31, .81].map(phaseOffset => gait({ distance: body.distance, strideLength: 90, phaseOffset, liftScale: body.activity }));
    };
    for (const foot of sample(duration)) assert.equal(Math.abs(foot.y), 0);
    const before = sample(duration - .0001), at = sample(duration);
    before.forEach((foot, index) => {
      assert.ok(Math.abs(foot.y - at[index].y) < .00001);
      assert.ok(Math.abs(foot.x - at[index].x) < .00001);
    });
  }
});

test('invalid geometry has a finite neutral fallback and overshot clocks cannot overshoot a route', () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.equal(travel(value, 10, 100).done, true);
    for (const result of [gait({ distance: value, strideLength: 90 }), gait({ distance: 10, strideLength: value })]) {
      assert.equal(result.x, 0); assert.equal(result.y, 0); assert.equal(result.supporting, true);
    }
  }
  assert.equal(travel(-10, 10, 100).distance, 0);
  assert.equal(travel(100, 10, 100).distance, 100);
  assert.equal(travel(100, 10, 100).speed, 0);
});
