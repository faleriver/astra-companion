import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/renderer/src/utils/white-dragon-choreography.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports });
const { sampleDragonChoreography, hitDragonChoreography, createDragonChoreography } = exports;

const viewport = { viewWidth: 360, viewHeight: 520, layout: { left: 30, top: 18, width: 300, height: 450 } };
const sprite = (opaque = true) => ({ source: {}, width: 20, height: 40, alpha: new Uint8Array(800).fill(opaque ? 255 : 0), bounds: [0, 0, 20, 40], feet: [10, 40], bodyHeight: 40 });
const assets = () => ({ manifest: {
  atlases: {}, frames: {},
  turn: { frames: Array.from({ length: 8 }, (_, i) => `turn${i}`), seconds: 2.5 },
  walk: { frames: ['walk0', 'walk1', 'walk2', 'walk3'], seconds: 4, travelPx: 999 },
  armsfold: { frame: 'fold', seconds: 3 },
}, sprites: new Map([...Array.from({ length: 8 }, (_, i) => [`turn${i}`, sprite()]), ...Array.from({ length: 4 }, (_, i) => [`walk${i}`, sprite()]), ['fold', sprite()]]) });

test('turn uses ordered authored half-turn frames and returns to front instead of faking 360 degrees', () => {
  const art = assets();
  assert.equal(sampleDragonChoreography(art, 'turn', .1, viewport).placements[0].frame, 'turn0');
  assert.equal(sampleDragonChoreography(art, 'turn', 1.2, viewport).placements[0].frame, 'turn7');
  assert.equal(sampleDragonChoreography(art, 'turn', 2.4, viewport).placements[0].frame, 'turn0');
  assert.equal(sampleDragonChoreography(art, 'turn', 2.5, viewport).done, true);
  for (let age = 0; age < 2.5; age += .003) {
    const frame = sampleDragonChoreography(art, 'turn', age, viewport);
    assert.ok(frame.placements.length <= 2);
    if (frame.placements.length === 2) assert.equal(Number(frame.placements[1].frame.slice(4)) - Number(frame.placements[0].frame.slice(4)), 1);
  }
});

test('walking travel stays inside each viewport even when manifest requests excessive travel', () => {
  for (const left of [0, 4, 12, 30]) {
    const view = { ...viewport, layout: { ...viewport.layout, left, width: 360 - left * 2 } };
    const art = assets();
    for (let age = 0; age < 4; age += .025) {
      const state = sampleDragonChoreography(art, 'walk', age, view);
      for (const placed of state.placements) {
        const feetX = placed.x + placed.width * placed.pivot[0];
        assert.ok(Math.abs(feetX - 180) <= Math.max(0, left - 5) + 1e-8);
        assert.ok(Number.isFinite(placed.rotation) && placed.width > 0 && placed.height > 0);
      }
    }
  }
});

test('layered walk alternates real leg transforms and does not draw whole-body fallback frames', () => {
  const art = assets();
  art.manifest.walk = { frames: [], seconds: 4, stepsPerSecond: 1, layers: [
    { frame: 'walk0', at: [-.1, -.5], size: [.2, .5], pivot: [.5, 0], swing: .22, phase: 0 },
    { frame: 'walk1', at: [-.1, -.5], size: [.2, .5], pivot: [.5, 0], swing: .22, phase: Math.PI },
  ] };
  const step = sampleDragonChoreography(art, 'walk', .25, viewport);
  assert.equal(step.placements.length, 2);
  assert.ok(step.placements[0].rotation > .20 && step.placements[1].rotation < -.20);
  const other = sampleDragonChoreography(art, 'walk', .75, viewport);
  assert.ok(other.placements[0].rotation < -.20 && other.placements[1].rotation > .20);
});

test('global leaning and local scaling keep registered shoulder pivots attached to the same body point', () => {
  const art = assets();
  art.manifest.armsfold = { seconds: 3, layers: [
    { frame: 'walk0', at: [-.2, -1], size: [.4, 1], pivot: [.5, 1] },
    { frame: 'walk1', at: [.1, -.7], size: [.2, .5], pivot: [0, 0], keyframes: [{ time: 0, scale: 1 }, { time: 2, scale: 1.5, rotation: .5 }] },
  ] };
  for (let age = .1; age < 2.9; age += .1) {
    const [body, arm] = sampleDragonChoreography(art, 'armsfold', age, viewport).placements;
    const bodyFeetX = body.x + body.width * .5;
    const bodyFeetY = body.y + body.height;
    const expectedX = bodyFeetX + viewport.layout.height * (.1 * Math.cos(body.rotation) + .7 * Math.sin(body.rotation));
    const expectedY = bodyFeetY + viewport.layout.height * (.1 * Math.sin(body.rotation) - .7 * Math.cos(body.rotation));
    assert.ok(Math.abs(arm.x - expectedX) < 1e-9);
    assert.ok(Math.abs(arm.y - expectedY) < 1e-9);
  }
});

test('alpha hit-test rejects empty silhouette pixels and follows the actual rotated pivot', () => {
  const art = assets();
  const mask = sprite(false);
  mask.alpha[3 * 20 + 2] = 255;
  art.sprites.set('point', mask);
  const placed = { frame: 'point', x: 50, y: 80, width: 40, height: 80, pivot: [.5, .5], rotation: Math.PI / 2, alpha: 1 };
  // Original center of opaque texel (2.5,3.5) scaled 2×, rotated around center (70,120).
  assert.equal(hitDragonChoreography(art, [placed], 103, 105), true);
  assert.equal(hitDragonChoreography(art, [placed], 70, 120), false);
  assert.equal(hitDragonChoreography(art, [placed], 55, 87), false);
  assert.equal(hitDragonChoreography(art, [{ ...placed, alpha: .10 }], 103, 105), false);
  assert.equal(hitDragonChoreography(art, [placed], NaN, 105), false);
});

test('body-fixed gown slit occludes legs for both drawing geometry and hit testing', () => {
  const art = assets();
  art.manifest.walk = { frames: [], seconds: 4, layers: [{ frame: 'walk0', at: [-.3, -.6], size: [.6, .6], pivot: [.5, 0], swing: .25,
    clip: [[-.1, -.4], [.1, -.5], [.1, 0], [-.1, 0]],
  }] };
  const view = sampleDragonChoreography(art, 'walk', 1, viewport);
  const p = view.placements[0];
  assert.equal(p.clip.length, 4);
  assert.equal(hitDragonChoreography(art, [p], 70, 350), false);
  const cx = p.clip.reduce((sum, point) => sum + point[0], 0) / 4;
  const cy = p.clip.reduce((sum, point) => sum + point[1], 0) / 4;
  assert.equal(hitDragonChoreography(art, [p], cx, cy), true);
});

test('crossed-arm layer can enter after lifting hands and becomes unclickable when faded out', () => {
  const art = assets();
  art.manifest.armsfold = { seconds: 3, layers: [{ frame: 'fold', at: [-.2, -.75], size: [.4, .5], keyframes: [
    { time: 0, alpha: 0, rotation: -.2 }, { time: .5, alpha: 0, rotation: -.1 },
    { time: .54, alpha: 1, rotation: 0 }, { time: 2.5, alpha: 1 }, { time: 2.54, alpha: 0 },
  ] }] };
  const before = sampleDragonChoreography(art, 'armsfold', .25, viewport);
  const during = sampleDragonChoreography(art, 'armsfold', 1.5, viewport);
  const after = sampleDragonChoreography(art, 'armsfold', 2.7, viewport);
  assert.equal(before.placements[0].alpha, 0);
  assert.ok(during.placements[0].alpha > .99);
  assert.equal(after.placements[0].alpha, 0);
  const p = during.placements[0];
  const x = p.x + p.width / 2, y = p.y + p.height / 2;
  assert.equal(hitDragonChoreography(art, during.placements, x, y), true);
  assert.equal(hitDragonChoreography(art, before.placements, x, y), false);
});

function fakeCanvas() {
  const calls = [];
  const context = Object.fromEntries(['setTransform', 'clearRect', 'save', 'translate', 'rotate', 'drawImage', 'restore', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'clip'].map(name => [name, (...args) => calls.push([name, ...args])]));
  return { width: 720, height: 1040, getContext: () => context, calls };
}

test('preflight rejects missing future frames, cancellation clears hit targets, and disposal cannot replay', () => {
  const art = assets();
  const canvas = fakeCanvas();
  const player = createDragonChoreography(canvas, art);
  art.sprites.delete('turn7');
  assert.equal(player.play('turn', 0), false);
  assert.equal(player.active, false);
  assert.equal(player.play('armsfold', 10), true);
  assert.equal(player.draw({ ...viewport, now: 10.5 }), true);
  assert.equal(player.hitTest(180, 300), true);
  assert.ok(canvas.calls.some(([name]) => name === 'drawImage'));
  player.cancel();
  assert.equal(player.active, false);
  assert.equal(player.hitTest(180, 300), false);
  assert.equal(player.opacity, 0);
  player.dispose();
  assert.equal(player.play('armsfold', 12), false);
});

test('expired or invalid frames restore the primary character instead of freezing a last sprite', () => {
  const canvas = fakeCanvas();
  const player = createDragonChoreography(canvas, assets());
  assert.equal(player.play('walk', NaN), false);
  assert.equal(player.play('walk', 0), true);
  assert.equal(player.draw({ ...viewport, now: 5 }), false);
  assert.equal(player.active, false);
  assert.equal(player.hitTest(180, 300), false);
  assert.equal(player.play('turn', 10), true);
  assert.equal(player.draw({ ...viewport, viewWidth: 0, now: 10.5 }), false);
  assert.equal(player.active, false);
});
