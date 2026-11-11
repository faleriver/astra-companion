import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const url = new URL('../src/renderer/src/utils/white-dragon-palm-performance.ts', import.meta.url);
const source = stripTypeScriptTypes(readFileSync(url, 'utf8')).replace('import.meta.url', JSON.stringify(url.href));
const { loadWhiteDragonPalmPerformance, sampleWhiteDragonPalmArm: sample, settleWhiteDragonPalmArm: settle,
  whiteDragonPalmDuration: duration, whiteDragonPalmArtworkUrl } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('palm opens while the wrist lifts and lowers on its own timed path', () => {
  const neutral = sample(0), rising = sample(.74), hold = sample(1.32), falling = sample(2.37);
  assert.ok(rising.wrist[1] < neutral.wrist[1] - 17 && rising.velocity[1] < 0);
  assert.ok(hold.wrist[1] < neutral.wrist[1] - 30 && hold.roll === 1);
  assert.ok(falling.velocity[1] > 0 && falling.roll < 1);
  assert.ok(Math.abs(falling.flex - rising.flex) > .02);
  for (const seconds of [NaN, Infinity, -1, duration, duration + 2]) assert.equal(sample(seconds), neutral);

  for (let index = 1; index < duration * 120; index++) {
    const current = sample(index / 120), prior = sample((index - 1) / 120);
    assert.ok(Math.hypot(...current.wrist.map((value, axis) => value - prior.wrist[axis])) < .8);
    assert.ok(Math.abs(current.roll - prior.roll) < .025);
  }
});

test('an interruption starts at the actual wrist, retains tangent and settles into exact Figure 2', () => {
  const epsilon = 1e-5;
  for (const cut of [.2, .45, .74, .98, 1.52, 2.2, 2.45, 2.8]) {
    const from = sample(cut), recovery = .49 + .38 * from.roll;
    assert.equal(settle(from, 0, recovery), from);
    const near = settle(from, epsilon, recovery);
    for (let axis = 0; axis < 2; axis++) {
      const speed = (near.wrist[axis] - from.wrist[axis]) / epsilon;
      assert.ok(Math.abs(speed - from.velocity[axis]) < .01);
    }
    assert.ok(Math.abs((near.flex - from.flex) / epsilon - from.flexVelocity) < .001);
    assert.equal(settle(from, recovery, recovery), sample(0));
  }
});

test('decoded atlas paints a single bounded arm patch and has no rest patch', async () => {
  const OriginalImage = globalThis.Image;
  globalThis.Image = class {
    naturalWidth = 1536;
    naturalHeight = 1276;
    async decode() { this.bytes = readFileSync(new URL(this.src)); }
  };
  try {
    const performance = await loadWhiteDragonPalmPerformance();
    assert.match(whiteDragonPalmArtworkUrl, /parts\.webp$/);
    assert.equal(performance.sample(0).art, undefined);
    assert.equal(performance.sample(duration).art, undefined);
    const hold = performance.sample(1.52);
    assert.deepEqual(hold.art.bounds, { left: 550, top: 470, width: 250, height: 212 });
    const drawn = [];
    const context = {
      clearRect: (...params) => drawn.push(['clear', ...params]),
      drawImage: (...params) => drawn.push(['tile', ...params]),
      save() {}, restore() {}, translate() {}, rotate() {}, globalAlpha: 1,
    };
    hold.art.paint(context);
    assert.deepEqual(drawn[0], ['clear', 550, 470, 250, 212]);
    assert.equal(drawn.filter(row => row[0] === 'tile' && row[4] === 128).length, 1);
    const release = performance.settle(1.52);
    assert.ok(release.sample(0).art);
    assert.equal(release.sample(release.duration).art, undefined);
  } finally {
    globalThis.Image = OriginalImage;
  }
});
