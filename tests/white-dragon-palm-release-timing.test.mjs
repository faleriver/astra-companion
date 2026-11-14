import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import test from 'node:test';

const url = new URL('../src/renderer/src/utils/white-dragon-palm-performance.ts', import.meta.url);
const source = stripTypeScriptTypes(readFileSync(url, 'utf8')).replace('import.meta.url', JSON.stringify(url.href));
const {whiteDragonPalmClock: clock, sampleWhiteDragonPalmArm: sample,
  settleWhiteDragonPalmArm: settle, whiteDragonPalmDuration: duration} =
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('the release clock never reverses and joins the untouched gesture without a speed jump', () => {
  let previous = clock(0).time;
  for (let i = 1; i <= 4200; i++) {
    const t = i / 1000, next = clock(t);
    assert.ok(next.time > previous);
    assert.ok(next.rate >= 1 / 3 - 1e-9 && next.rate <= 1 + 1e-9);
    if (t <= 2.52) assert.equal(next.time, t, 'opening, peak and early release retain their timing');
    const measured = (clock(t + 1e-5).time - clock(t - 1e-5).time) / 2e-5;
    assert.ok(Math.abs(measured - next.rate) < 1e-5, 'reported rate must be the actual time derivative');
    previous = next.time;
  }
  for (const seam of [2.52, 3.20]) {
    assert.ok(Math.abs(clock(seam - 1e-5).rate - clock(seam + 1e-5).rate) < 1e-7);
    assert.ok(Math.abs(clock(seam).rate - 1) < 1e-9);
  }
});

test('all six authored return inbetweens receive an update at 60Hz across frame-clock offsets', () => {
  const required = [23, 22, 21, 19, 18, 17];
  for (let offsetIndex = 0; offsetIndex < 60; offsetIndex++) {
    const offset = offsetIndex / 3600;
    const seen = new Set();
    for (let i = 0; i < Math.ceil(duration * 60); i++) {
      const t = i / 60 + offset;
      if (t >= 2.07) seen.add(Math.round(sample(t).roll * 96));
    }
    for (const step of required) assert.ok(seen.has(step), `fine ${step} skipped at offset ${offset}`);
  }
});

test('the release still visits the registered wrist and hand pose, then reaches exact rest', () => {
  // Locate the saved 2.66s authored pose through the monotonic clock. Its
  // measured wrist/hand values are independent of the new time mapping.
  let low = 2.52, high = 3.2;
  for (let i = 0; i < 50; i++) {
    const mid = (low + high) / 2;
    if (clock(mid).time < 2.66) low = mid; else high = mid;
  }
  const pose = sample((low + high) / 2);
  assert.ok(Math.abs(pose.wrist[0] - 658) < 1e-7);
  assert.ok(Math.abs(pose.wrist[1] - 560) < 1e-7);
  assert.ok(Math.abs(pose.flex + .03) < 1e-7);
  assert.ok(Math.abs(pose.roll - .22) < 1e-7);
  assert.ok(sample(3.04).roll > .01, 'old rest cutoff must not discard the delayed return');
  assert.equal(sample(duration), sample(0));
});

test('interrupting a slowed release inherits displayed wrist, flex and roll velocities', () => {
  const epsilon = 1e-6;
  for (const cut of [2.52, 2.67, 2.80, 2.94, 3.12, 3.24]) {
    const from = sample(cut), recovery = .49 + .38 * from.roll;
    assert.equal(settle(from, 0, recovery), from);
    const liveAfter = sample(cut + epsilon), stoppedAfter = settle(from, epsilon, recovery);
    for (const [a, b] of [[liveAfter.wrist[0], stoppedAfter.wrist[0]],
      [liveAfter.wrist[1], stoppedAfter.wrist[1]], [liveAfter.flex, stoppedAfter.flex],
      [liveAfter.roll, stoppedAfter.roll]]) {
      assert.ok(Math.abs(a - b) / epsilon < .002, 'Stop must not restore the faster authored tangent');
    }
    assert.equal(settle(from, recovery, recovery), sample(0));
  }
});
