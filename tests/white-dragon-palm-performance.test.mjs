import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const url = new URL('../src/renderer/src/utils/white-dragon-palm-performance.ts', import.meta.url);
const source = stripTypeScriptTypes(readFileSync(url, 'utf8')).replace('import.meta.url', JSON.stringify(url.href));
const { loadWhiteDragonPalmPerformance, sampleWhiteDragonPalmArm: sample, settleWhiteDragonPalmArm: settle,
  whiteDragonPalmDuration: duration, whiteDragonPalmArtworkUrl, whiteDragonPalmProjection: projection,
  whiteDragonPalmHandFrame: handFrame } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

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

test('the single original forearm binds the wrist to the same sleeve opening', () => {
  const opening = [571, 498];
  const rest = sample(0).wrist;
  const length = Math.hypot(rest[0] - opening[0], rest[1] - opening[1]);
  let previous = projection(rest);
  for (let index = 1; index < duration * 120; index++) {
    const { wrist } = sample(index / 120);
    const { axialScale, bearing, turn } = projection(wrist);
    assert.ok(Math.abs(wrist[0] - Math.cos(bearing) * axialScale * length - opening[0]) < 1e-10);
    assert.ok(Math.abs(wrist[1] - Math.sin(bearing) * axialScale * length - opening[1]) < 1e-10);
    assert.ok(axialScale > .88 && axialScale < 1.12);
    assert.ok(Math.abs(axialScale - previous.axialScale) < .01 && Math.abs(turn - previous.turn) < .01);
    previous = projection(wrist);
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

test('the hand approaches the original and peak drawings through registered local in-betweens', () => {
  const steps = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual(steps.map(step => handFrame(step / 96, false)), [0, 50, 51, 52, 1, 53, 54, 55, 2]);
  assert.deepEqual(steps.map(step => handFrame(step / 96, true)), [0, 56, 57, 58, 26, 59, 60, 61, 27]);
  assert.deepEqual([96, 95, 94, 93, 92].map(step => handFrame(step / 96, true)), [49, 64, 63, 62, 48]);
  assert.equal(handFrame(1, false), 24);
  assert.equal(handFrame(sample(2.07).roll, true), 49);
  assert.equal(handFrame(NaN, true), 0);
});

test('decoded atlas paints a single bounded arm patch and has no rest patch', async () => {
  const OriginalImage = globalThis.Image;
  globalThis.Image = class {
    async decode() {
      this.bytes = readFileSync(new URL(this.src));
      assert.equal(this.bytes.subarray(8, 16).toString(), 'WEBPVP8L');
      const dimensions = this.bytes.readUInt32LE(21);
      this.naturalWidth = (dimensions & 0x3fff) + 1;
      this.naturalHeight = ((dimensions >>> 14) & 0x3fff) + 1;
    }
  };
  try {
    const performance = await loadWhiteDragonPalmPerformance();
    assert.match(whiteDragonPalmArtworkUrl, /parts\.webp$/);
    assert.equal(performance.sample(0).art, undefined);
    assert.equal(performance.sample(duration).art, undefined);
    const hold = performance.sample(1.52);
    assert.deepEqual(hold.art.bounds, { left: 550, top: 470, width: 250, height: 212 });
    const drawn = [], opacityStack = [];
    const context = {
      clearRect: (...params) => drawn.push(['clear', ...params]),
      drawImage(...params) { drawn.push(['tile', ...params, this.globalAlpha]); },
      save() { opacityStack.push(this.globalAlpha); }, restore() { this.globalAlpha = opacityStack.pop(); },
      translate() {}, rotate() {}, scale() {}, globalAlpha: 1,
    };
    hold.art.paint(context);
    assert.deepEqual(drawn[0], ['clear', 550, 470, 250, 212]);
    assert.equal(drawn.filter(row => row[0] === 'tile' && row[4] === 128).length, 1);
    assert.equal(drawn.filter(row => row[0] === 'tile' && row[2] === 572 && row[3] === 0).length, 1);
    assert.equal(drawn.filter(row => row[0] === 'tile' && row[2] >= 858 && row[3] < 636).length, 0);
    const combined = drawn.map(row => [...row]);
    drawn.length = 0;
    hold.art.liveLayer.base(context);
    hold.art.liveLayer.paint(context);
    assert.deepEqual(drawn, combined, 'static plus dynamic layers preserve the complete CPU drawing recipe');
    assert.equal(hold.art.liveLayer.base, performance.sample(.35).art.liveLayer.base,
      'static underlay identity stays stable across frames');
    drawn.length = 0;
    hold.art.liveLayer.paint(context);
    assert.equal(drawn.some(row => row[0] === 'clear'), false);
    assert.equal(drawn.some(row => row[0] === 'tile' && row[2] === 286 && row[3] === 0), false,
      'the dynamic GPU recipe cannot clear and repaint fractional rectangular edges');
    drawn.length = 0;
    for (const time of [.049, .12, .35, 2.8, 2.96]) {
      drawn.length = 0;
      performance.sample(time).art.paint(context);
      assert.equal(drawn.filter(row => row[0] === 'tile' && row.at(-1) < 1).length, 0);
      assert.equal(drawn.filter(row => row[0] === 'tile' && row[2] === 858 && row[3] === 0).length, 0);
      assert.equal(context.globalAlpha, 1);
    }
    const release = performance.settle(1.52);
    assert.ok(release.sample(0).art);
    assert.equal(release.sample(release.duration).art, undefined);
  } finally {
    globalThis.Image = OriginalImage;
  }
});

test('normal return uses six independent drawings between existing cells 31, 30 and 29 without changing entry', () => {
  const returnSteps = [24, 23, 22, 21, 20, 19, 18, 17, 16];
  assert.deepEqual(returnSteps.map(step => handFrame(step / 96, true)), [31, 70, 69, 68, 30, 67, 66, 65, 29]);
  const entryDetails = [1, 2, 3, 5, 6, 7];
  for (let step = 0; step <= 96; step++) {
    const index = entryDetails.indexOf(step);
    const originalEntry = index >= 0 ? 50 + index : Math.round(step / 4);
    assert.equal(handFrame(step / 96, false), originalEntry, `entry step ${step} must not inherit return art`);
  }
  assert.equal(handFrame(0, true), 0);
  assert.equal(handFrame(1, true), 49);
});
