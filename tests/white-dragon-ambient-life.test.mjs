import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/renderer/src/utils/white-dragon-ambient-life.ts', import.meta.url), 'utf8');
const exports = {};
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports });

const { createWhiteDragonAmbientLife } = exports;
const base = (at, extra = {}) => ({
  at,
  intensity: 1,
  idle: true,
  acting: false,
  owned: false,
  dragging: false,
  work: false,
  reducedMotion: false,
  ...extra,
});

test('continuous idle life breathes, spreads wings and sways tail smoothly within safe bounds', () => {
  const life = createWhiteDragonAmbientLife();
  let minBreath = 0, maxBreath = 0, minWing = 0, maxWing = 0, minTail = 0, maxTail = 0;
  let prevBreath = null, maxBreathStep = 0;
  for (let frame = 0; frame <= 60 * 12; frame++) {
    const at = frame / 60;
    const sample = life.sample(base(at));
    for (const value of Object.values(sample.pose)) {
      assert.ok(Number.isFinite(value) && Math.abs(value) <= .5);
    }
    minBreath = Math.min(minBreath, sample.pose.breath);
    maxBreath = Math.max(maxBreath, sample.pose.breath);
    minWing = Math.min(minWing, sample.pose.wing);
    maxWing = Math.max(maxWing, sample.pose.wing);
    minTail = Math.min(minTail, sample.pose.tail);
    maxTail = Math.max(maxTail, sample.pose.tail);
    if (prevBreath !== null) maxBreathStep = Math.max(maxBreathStep, Math.abs(sample.pose.breath - prevBreath));
    prevBreath = sample.pose.breath;
  }
  assert.ok(maxBreath > .10 && minBreath < -.10, 'idle breathing reaches visible organic depth');
  assert.ok(maxWing > .07 && minWing < -.07, 'idle wings expand gently with breathing');
  assert.ok(maxTail > .14 && minTail < -.14, 'idle tail sways continuously');
  assert.equal(life.sample(base(5)).pose.headYaw, 0, 'calm idle keeps headYaw zero for pure GPU 60 FPS warp');
  assert.ok(maxBreathStep < .008, `60 FPS breath step must stay silky smooth: ${maxBreathStep}`);
  assert.equal(Object.keys(life.sample(base(13, { reducedMotion: true })).pose).length, 0);
  assert.equal(Object.keys(life.sample(base(13.1, { intensity: 0 })).pose).length, 0);
});

test('3-layer pointer tracking leads with eyes, then head, then torso with correct up/down pitch sign', () => {
  const life = createWhiteDragonAmbientLife();
  life.sample(base(0));
  life.setPointer(1, 1); // right & up
  let early = null, settled = null;
  for (let frame = 1; frame <= 90; frame++) {
    const at = frame / 60;
    const sample = life.sample(base(at));
    if (frame === 6) early = sample.pose; // 100ms
    if (frame === 90) settled = sample.pose; // 1.5s
  }
  // Eyes settle much faster than head; head settles faster than torso
  assert.ok(early.gazeX / settled.gazeX > early.headYaw / settled.headYaw, 'eyes lead head');
  assert.ok(early.headYaw / settled.headYaw > early.lean / settled.lean, 'head leads torso');
  assert.ok(settled.gazeX > .55 && settled.gazeY > .35);
  assert.ok(settled.headYaw > .28, 'pointer right turns head screen-right');
  assert.ok(settled.headPitch < -.20, 'pointer up raises chin (negative headPitch)');
  assert.ok(settled.lean > .05 && settled.turn > .05);

  // Releasing pointer smoothly springs back toward neutral
  life.clearPointer();
  const rightAfter = life.sample(base(1.5 + 1 / 60)).pose;
  assert.ok(rightAfter.headYaw > settled.headYaw * .85, 'leave must not snap instantaneously');
  for (let frame = 2; frame <= 120; frame++) life.sample(base(1.5 + frame / 60));
  const returned = life.sample(base(3.6));
  assert.equal(returned.pointerActive, false);
});

test('tap reaction produces a charming bounded blush, wing flutter, tail wag and alternates tilt side', () => {
  const life = createWhiteDragonAmbientLife();
  life.sample(base(0));
  life.tap(1);
  let peakBlush = 0, peakWing = 0, peakTail = 0, firstRoll = 0;
  for (let frame = 0; frame <= 90; frame++) {
    const at = 1 + frame / 60;
    const s = life.sample(base(at));
    peakBlush = Math.max(peakBlush, s.pose.blush ?? 0);
    peakWing = Math.max(peakWing, Math.abs(s.pose.wing ?? 0));
    peakTail = Math.max(peakTail, Math.abs(s.pose.tail ?? 0));
    if (frame === 20) firstRoll = s.pose.headRoll ?? 0;
  }
  assert.ok(peakBlush > .35);
  assert.ok(peakWing > .20);
  assert.ok(peakTail > .25);
  assert.equal(life.sample(base(2.5)).tapActive, false);

  life.tap(3);
  let secondRoll = 0;
  for (let frame = 0; frame <= 20; frame++) {
    secondRoll = life.sample(base(3 + frame / 60)).pose.headRoll ?? 0;
  }
  assert.ok(Math.sign(firstRoll) !== Math.sign(secondRoll), 'repeated taps alternate head tilt side');
});
