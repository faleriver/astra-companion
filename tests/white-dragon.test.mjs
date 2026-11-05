import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const exports = {};
const file = new URL('../src/renderer/src/utils/white-dragon-rig.ts', import.meta.url);
const source = ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
vm.runInNewContext(source, { exports });
const { createDragonMesh, dragonBlink, dragonMouth, fitDragon, hitDragon, poseDragon, sampleDragonEffect } = exports;

const idle = { angleX: 0, angleY: 0, angleZ: 0, bodyX: 0, eyeX: 0, eyeY: 0, breath: 0 };
const fullBodyGestures = { wave: 3.22, bow: 3.3, stretch: 3.54, sway: 3.38 };

function nearestVertex(mesh, x, y) {
  let nearest = 0;
  let distance = Infinity;
  for (let index = 0; index < mesh.uv.length; index += 2) {
    const next = Math.hypot(mesh.uv[index] - x, mesh.uv[index + 1] - y);
    if (next < distance) { nearest = index; distance = next; }
  }
  return nearest;
}

test('the cropped screenshot keeps its aspect ratio and leaves room for the pet controls', () => {
  const fit = fitDragon(370, 460, 903, 1379, true);
  assert.ok(fit);
  assert.ok(Math.abs(fit.width / fit.height - 903 / 1379) < 1e-10);
  assert.ok(fit.left > 0 && fit.top >= 8);
  assert.ok(460 - fit.top - fit.height >= 52);
  assert.equal(fitDragon(0, 460, 903, 1379, true), null);
  assert.equal(fitDragon(370, 460, Infinity, 1379, true), null);
});

test('both wings and both exposed tail segments move while the torso and sleeve stay planted', () => {
  const mesh = createDragonMesh();
  const left = nearestVertex(mesh, .08, .45);
  const right = nearestVertex(mesh, .93, .45);
  const tail = nearestVertex(mesh, .91, .72);
  const tailCurl = nearestVertex(mesh, .042, .84);
  const torso = nearestVertex(mesh, .50, .39);
  const hand = nearestVertex(mesh, .77, .457);
  poseDragon(mesh, idle, .72, 1);
  const offsets = [left, right, tail, tailCurl, torso, hand].map(index => [
    mesh.positions[index] - mesh.uv[index], mesh.positions[index + 1] - mesh.uv[index + 1],
  ]);
  assert.ok(Math.abs(offsets[0][1]) > .004);
  assert.ok(Math.abs(offsets[1][1]) > .004);
  assert.ok(Math.abs(offsets[0][1] - offsets[1][1]) > .0004);
  assert.ok(Math.abs(offsets[2][0]) > .004);
  assert.ok(Math.abs(offsets[3][0]) > .004);
  assert.deepEqual(offsets[4], [0, 0]);
  assert.deepEqual(offsets[5], [0, 0]);
  poseDragon(mesh, idle, .72, 0);
  assert.deepEqual([...mesh.positions], [...mesh.uv]);
});

test('gesture and appendage limits keep all texture triangles oriented over varied phases', () => {
  const mesh = createDragonMesh();
  const pose = { ...idle, bodyX: 1.5, breath: .4 };
  for (let frame = 0; frame < 64; frame++) {
    pose.angleX = frame % 2 ? -8.2 : 8.2;
    pose.angleY = frame % 3 ? -6.4 : 6.4;
    pose.angleZ = frame % 4 ? -5 : 5;
    const gesture = ['peek', 'flutter', 'nestle'][frame % 3];
    const effect = sampleDragonEffect({ gesture, emotion: 'shy' }, (frame * .27) % 2.95, 1);
    poseDragon(mesh, pose, frame * .27, 1, effect);
    for (let start = 0; start < mesh.indices.length; start += 3) {
      const a = mesh.indices[start] * 2;
      const b = mesh.indices[start + 1] * 2;
      const c = mesh.indices[start + 2] * 2;
      const { positions: p } = mesh;
      const area = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a]);
      assert.ok(area > .0002);
    }
  }
});

test('full-body gestures leave drawing room for the horns and keep the mesh from folding', () => {
  const mesh = createDragonMesh();
  const edges = [[.536, .003], [.359, .021], [.046, .514], [.932, .520], [.994, .92], [.740, .987]]
    .map(([x, y]) => nearestVertex(mesh, x, y));
  const width = 390;
  const height = 610;
  const layout = fitDragon(width, height, 903, 1379, true);
  for (const [gesture, duration] of Object.entries(fullBodyGestures)) {
    for (let frame = 0; frame <= 90; frame++) {
      const age = frame * duration / 90;
      const pose = {
        ...idle, angleX: frame % 2 ? -8.2 : 8.2, angleY: frame % 3 ? -6.4 : 6.4,
        angleZ: frame % 4 ? -5 : 5, bodyX: frame % 2 ? -1.5 : 1.5, breath: .45,
      };
      const effect = sampleDragonEffect({ gesture, emotion: 'shy' }, age, 1);
      poseDragon(mesh, pose, age * 2.31, 1, effect);
      const { positions, indices } = mesh;
      for (let index = 0; index < indices.length; index += 3) {
        const a = indices[index] * 2;
        const b = indices[index + 1] * 2;
        const c = indices[index + 2] * 2;
        const area = (positions[b] - positions[a]) * (positions[c + 1] - positions[a + 1])
          - (positions[b + 1] - positions[a + 1]) * (positions[c] - positions[a]);
        assert.ok(area > .00016, `${gesture} at ${age} compressed triangle ${index / 3} to ${area}`);
      }
      for (const index of edges) {
        const x = layout.left + positions[index] * layout.width;
        const y = layout.top + positions[index + 1] * layout.height;
        assert.ok(x > 0 && x < width && y > 0 && y < height, `${gesture} at ${age} clipped artwork`);
      }
    }
    const start = sampleDragonEffect({ gesture }, 0, 1);
    const end = sampleDragonEffect({ gesture }, duration - .001, 1);
    assert.ok(Object.values(start).every(value => value === 0));
    assert.ok(Object.values(end).every(value => Math.abs(value) < .0001));
    assert.equal(sampleDragonEffect({ gesture }, duration, 1), null);
  }
});

test('the full-body gestures articulate limbs and cloth while the feet stay grounded', () => {
  const mesh = createDragonMesh();
  const hand = nearestVertex(mesh, .79, .45);
  const elbow = nearestVertex(mesh, .33, .328);
  const face = nearestVertex(mesh, .46, .142);
  const hip = nearestVertex(mesh, .46, .377);
  const skirt = nearestVertex(mesh, .145, .672);
  const foot = nearestVertex(mesh, .443, .969);
  const offsets = (gesture, age) => {
    poseDragon(mesh, idle, age, 0, sampleDragonEffect({ gesture }, age, 1));
    return [hand, elbow, face, hip, skirt, foot].map(index => [
      mesh.positions[index] - mesh.uv[index], mesh.positions[index + 1] - mesh.uv[index + 1],
    ]);
  };
  const waveRaised = offsets('wave', 1.19);
  const waveLowered = offsets('wave', 1.49);
  assert.ok(waveRaised[0][1] < -.025 && waveRaised[0][1] < waveLowered[0][1] - .012);
  const bow = offsets('bow', 1.19);
  const stretch = offsets('stretch', 1.49);
  assert.ok(bow[2][1] > .035 && bow[3][1] > .025);
  assert.ok(stretch[0][1] < -.035 && stretch[1][1] < -.015 && stretch[2][1] < -.02);
  const swayLeft = offsets('sway', .64);
  const swayRight = offsets('sway', 1.93);
  const swayTrailing = offsets('sway', 2.47);
  assert.ok(swayLeft[3][0] < -.025 && swayRight[3][0] > .025);
  assert.ok(swayTrailing[4][0] > swayRight[4][0] && swayTrailing[3][0] < swayRight[3][0]);
  for (const pose of [waveRaised, bow, stretch, swayLeft, swayRight]) {
    assert.deepEqual(pose[5], [0, 0]);
  }
  assert.equal(sampleDragonEffect({ gesture: 'wave' }, 1.2, 0), null);
  const reduced = sampleDragonEffect({ gesture: 'wave' }, 1.2, .24);
  const full = sampleDragonEffect({ gesture: 'wave' }, 1.2, 1);
  assert.ok(Math.abs(reduced.rightArm - full.rightArm * .24) < 1e-10);
});

test('peek eases into a lean and one-eye wink before returning to the original pose', () => {
  const cue = { gesture: 'peek' };
  const entry = sampleDragonEffect(cue, 0, 1);
  const wink = sampleDragonEffect(cue, .69, 1);
  const settle = sampleDragonEffect(cue, 2.44, 1);
  assert.ok(Object.values(entry).every(value => value === 0));
  assert.ok(wink.angleX > 1.7 && wink.angleY > 2);
  assert.ok(wink.leftLid > .65 && wink.rightLid === 0);
  assert.ok(Object.values(settle).every(value => Math.abs(value) < .01));
  assert.equal(sampleDragonEffect(cue, 2.45, 1), null);
});

test('shy coloring and nestling can blend together, with bounded duration and motion reduction', () => {
  const cue = { gesture: 'nestle', emotion: 'shy' };
  const natural = sampleDragonEffect(cue, .75, 1);
  const quiet = sampleDragonEffect(cue, .75, .24);
  assert.ok(natural.blush > .5);
  assert.ok(natural.wingLift < -.3 && natural.angleZ > 3);
  assert.ok(natural.leftLid > .2 && natural.leftLid === natural.rightLid);
  assert.ok(Math.abs(quiet.wingLift - .24 * natural.wingLift) < 1e-10);
  assert.ok(Math.abs(quiet.blush - .24 * natural.blush) < 1e-10);
  assert.equal(sampleDragonEffect(cue, .75, 0), null);
  assert.equal(sampleDragonEffect(cue, 3, 1), null);
});

test('contextual reactions differ and unknown cues cannot produce a pose', () => {
  const concerned = sampleDragonEffect({ emotion: 'concerned' }, .7, 1);
  const happy = sampleDragonEffect({ emotion: 'happy' }, .7, 1);
  const curious = sampleDragonEffect({ emotion: 'curious' }, .7, 1);
  assert.ok(concerned.angleZ < 0 && curious.angleZ > 0);
  assert.ok(happy.wingLift > 0 && happy.blush > concerned.blush);
  assert.equal(sampleDragonEffect({ emotion: 'unknown' }, .7, 1), null);
  assert.equal(sampleDragonEffect({ gesture: 'toString' }, .7, 1), null);
  assert.equal(sampleDragonEffect({ emotion: 'warm' }, NaN, 1), null);
});

test('hit testing uses visible texture coverage and ignores transparent gaps within the mesh', () => {
  const mesh = createDragonMesh(2, 2);
  const mask = { width: 2, height: 2, alpha: Uint8Array.of(255, 0, 17, 255) };
  assert.equal(hitDragon(mesh, mask, .22, .31), true);
  assert.equal(hitDragon(mesh, mask, .72, .31), false);
  assert.equal(hitDragon(mesh, mask, .22, .74), false);
  assert.equal(hitDragon(mesh, mask, .72, .74), true);
  assert.equal(hitDragon(mesh, mask, -.01, .31), false);
});

test('hit testing follows the displayed pose and rejects retired silhouette positions', () => {
  const mesh = createDragonMesh(2, 2);
  const mask = { width: 2, height: 2, alpha: Uint8Array.of(255, 0, 0, 0) };
  for (let index = 0; index < mesh.positions.length; index += 2) mesh.positions[index] += .30;
  assert.equal(hitDragon(mesh, mask, .1, .25), false);
  assert.equal(hitDragon(mesh, mask, .66, .25), true);
  assert.equal(hitDragon(mesh, mask, .88, .25), false);
});

test('the blink closes, holds, and opens while staying dormant between blinks', () => {
  assert.equal(dragonBlink(3.9), 0);
  assert.ok(dragonBlink(4.14) > 0 && dragonBlink(4.14) < 1);
  assert.equal(dragonBlink(4.21), 1);
  assert.ok(dragonBlink(4.30) > 0 && dragonBlink(4.30) < 1);
  assert.equal(dragonBlink(4.40), 0);
  assert.equal(dragonBlink(13.7 + 4.21), 1);
});

test('mouth aperture comes from bounded audible RMS, with a silent and invalid input dead zone', () => {
  for (const rms of [0, .004, -.03, Infinity, NaN]) assert.equal(dragonMouth(rms), 0);
  assert.ok(dragonMouth(.08) > dragonMouth(.02));
  assert.equal(dragonMouth(.8), 1);
});
