import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import test from 'node:test';

const url = new URL('../src/renderer/src/utils/white-dragon-palm-performance.ts', import.meta.url);
const source = stripTypeScriptTypes(readFileSync(url, 'utf8')).replace('import.meta.url', JSON.stringify(url.href));
const {sampleWhiteDragonPalmArm: sample, settleWhiteDragonPalmArm: settle} =
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

// Include the observed 2.86s release defect, entry, held explanation, and
// both ends of the new clock. The source's key knots have one-sided speeds.
const stops = [.12, .2, .45, .51, .74, .83, .96, 1.18, 1.32, 1.52, 1.85,
  2.07, 2.36, 2.52, 2.67, 2.8, 2.86, 2.94, 3.12, 3.2, 3.24, 3.3];

test('the pendant inherits live angular speed when Stop interrupts a gesture', () => {
  const epsilon = 1e-7;
  for (const cut of stops) {
    const from = sample(cut), duration = .49 + .38 * from.roll;
    const liveSpeed = (sample(cut + epsilon).ornament - from.ornament) / epsilon;
    const stoppedSpeed = (settle(from, epsilon, duration).ornament - from.ornament) / epsilon;
    assert.ok(Math.abs(from.ornamentVelocity - liveSpeed) < 1e-5, `live speed ${cut}`);
    assert.ok(Math.abs(stoppedSpeed - liveSpeed) < 1e-5, `Stop must not inject a new swing at ${cut}`);
  }
});

test('the pendant settles with zero final speed and no extra full-roll swing', () => {
  const epsilon = 1e-6;
  for (const cut of stops) {
    const from = sample(cut), duration = .49 + .38 * from.roll;
    assert.equal(settle(from, 0, duration), from);
    for (let i = 0; i <= 100; i++) {
      const pose = settle(from, duration * i / 100, duration);
      assert.ok(Number.isFinite(pose.ornament) && Number.isFinite(pose.ornamentVelocity));
      assert.ok(Math.abs(pose.ornament) < .09, 'recovery should remain a small accessory movement');
    }
    const last = settle(from, duration - epsilon, duration);
    assert.ok(Math.abs(last.ornament) / epsilon < 1e-5);
    assert.ok(Math.abs(last.ornamentVelocity) < 1e-5);
    assert.equal(settle(from, duration, duration), sample(0));
  }
});
