import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const utility = name => new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url);
const modules = new Map();
function load(source) {
  if (modules.has(source.href)) return modules.get(source.href);
  const exports = {};
  modules.set(source.href, exports);
  const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText.replaceAll('import.meta.url', JSON.stringify(source.href)), {
    exports, require: path => load(new URL(`${path}.ts`, source)), URL,
    Image: class {
      naturalWidth = 3780;
      naturalHeight = 3780;
      async decode() {}
    },
  }, { filename: source.pathname });
  return exports;
}

const { sampleWhiteDragonCelebration: sample, settleWhiteDragonDance: settleDance,
  whiteDragonCelebrationActions: actions } = load(utility('white-dragon-celebration-motion'));
const { sampleWhiteDragonStance: stance } = load(utility('white-dragon-stance'));
const { sampleWhiteDragonPerformanceSurface: surface } = load(utility('white-dragon-performance-renderer'));
const { neutralWhiteDragonPerformancePose: neutral } = load(utility('white-dragon-performance-motion'));
const { whiteDragonHeartCell: heartCell, loadWhiteDragonHeartPerformance: loadHeart } = load(utility('white-dragon-heart-art'));

test('dance transfers support in order and stays planted through every beat', () => {
  const initial = stance({});
  const left = sample('dance', 1.05), right = sample('dance', 2.10), final = sample('dance', 3.48);
  assert.equal(left.phase, 'left-support');
  assert.ok(left.pose.hipShift < -.5 && left.pose.farKnee > left.pose.nearKnee);
  assert.equal(right.phase, 'right-support');
  assert.ok(right.pose.hipShift > .5 && right.pose.nearKnee > right.pose.farKnee);
  assert.equal(final.phase, 'return-accent');
  assert.ok(final.pose.hipShift < -.4 && final.pose.farKnee > final.pose.nearKnee);
  assert.ok(Math.abs(sample('dance', .63).pose.hipShift) > Math.abs(sample('dance', .63).pose.lean));
  const velocity = time => (sample('dance', time + .0005).pose.hipShift - sample('dance', time - .0005).pose.hipShift) / .001;
  assert.ok(velocity(1.69) > 1, 'crossing center must not stop the hips');
  for (let frame = 1; frame < actions[1].duration * 60; frame++) {
    const pose = sample('dance', frame / 60).pose;
    const planted = stance(pose);
    for (const side of ['near', 'far']) {
      assert.deepEqual(planted[side].sole, initial[side].sole);
      assert.deepEqual(planted[side].ankle, initial[side].ankle);
      for (const [x, y] of planted[side].sole) {
        const input = [x / 903, y / 1379];
        const [mappedX, mappedY] = surface(...input, { ...neutral, ...pose });
        assert.deepEqual([mappedX, mappedY], input);
      }
    }
  }
});

test('dance retains local surface orientation through all weight shifts', () => {
  let minDeterminant = Infinity;
  const step = .001;
  for (let frame = 2; frame < actions[1].duration * 18; frame++) {
    const pose = { ...neutral, ...sample('dance', frame / 18).pose };
    for (let y = .22; y < .62; y += .033) for (let x = .18; x < .84; x += .032) {
      const [cx, cy] = surface(x, y, pose);
      const [rx, ry] = surface(x + step, y, pose);
      const [bx, by] = surface(x, y + step, pose);
      const determinant = ((rx - cx) * (by - cy) - (ry - cy) * (bx - cx)) / (step ** 2);
      minDeterminant = Math.min(minDeterminant, determinant);
    }
  }
  assert.ok(minDeterminant > .5, `surface minimum local area scale ${minDeterminant}`);
});

test('celebrations return to exact rest and release optional heart art at the end', () => {
  const art = { bounds: { left: 0, top: 0, width: 1, height: 1 }, paint() {} };
  for (const { id, duration } of actions) {
    for (const seconds of [-1, 0, duration, duration + .5, NaN, Infinity]) {
      const rest = sample(id, seconds, () => art);
      assert.equal(rest.phase, 'rest');
      assert.equal(rest.art, undefined);
      assert.equal(Object.keys(rest.pose).length, 0);
    }
    for (let frame = 1; frame < duration * 60; frame++) {
      assert.ok(Object.values(sample(id, frame / 60).pose).every(value => Number.isFinite(value) && Math.abs(value) <= 1));
    }
  }
  assert.equal(sample('heart', 1.03, () => art).phase, 'approach');
  assert.equal(sample('heart', 1.80, () => art).art, art);
  assert.equal(sample('heart', 1.80).phase, 'contact');
  assert.equal(sample('heart', 2.6).phase, 'release');
  assert.equal(sample('dance', 1.8, () => art).art, undefined);
});

test('dance interruption retains the current pose and returns in under one second', () => {
  for (const seconds of [.17, .7, 1.49, 1.69, 2.44, 3.48, 4.58, 5.3]) {
    const release = settleDance(seconds);
    assert.ok(release.duration > .6 && release.duration < .8);
    assert.deepEqual(release.sample(0).pose, sample('dance', seconds).pose);
    const initialSoles = stance({});
    for (let frame = 1; frame < release.duration * 60; frame++) {
      const { pose } = release.sample(frame / 60);
      assert.deepEqual(stance(pose).near.sole, initialSoles.near.sole);
      assert.deepEqual(stance(pose).far.sole, initialSoles.far.sole);
      assert.ok(Object.values(pose).every(value => Number.isFinite(value) && Math.abs(value) <= 1));
    }
    assert.equal(release.sample(release.duration).phase, 'rest');
    assert.equal(Object.keys(release.sample(release.duration).pose).length, 0);
  }
});

test('heart atlas presents all 36 registered cells and a stable contact hold', async () => {
  const data = readFileSync(new URL('../src/renderer/src/assets/white-dragon-heart-atlas.webp', import.meta.url));
  assert.equal(data.subarray(0, 4).toString(), 'RIFF');
  assert.equal(data.subarray(8, 16).toString(), 'WEBPVP8L');
  const dimensions = data.readUInt32LE(21);
  assert.equal((dimensions & 0x3fff) + 1, 3780);
  assert.equal(((dimensions >>> 14) & 0x3fff) + 1, 3780);
  const seen = new Set();
  for (let i = 0; i <= 3650; i++) {
    const cell = heartCell(i / 1000);
    if (cell !== undefined) seen.add(cell);
  }
  assert.deepEqual([...seen], Array.from({ length: 36 }, (_, i) => i));
  const heart = await loadHeart();
  const held = heart.sample(1.64);
  assert.equal(held.phase, 'contact');
  assert.equal(held.art, heart.sample(2.08).art);
  assert.equal(heart.sample(.10).art, undefined);
  assert.equal(heart.sample(3.55).art, undefined);
  const calls = [];
  held.art.paint({ clearRect: (...args) => calls.push(args), drawImage: (_, ...args) => calls.push(args) });
  assert.deepEqual(calls, [[145, 230, 630, 630], [630, 1890, 630, 630, 145, 230, 630, 630]]);
  for (const time of [.91, 1.73, 2.43]) {
    const release = heart.settle(time);
    assert.ok(release.duration < 1.2);
    assert.equal(release.sample(0).art, heart.sample(time).art);
    assert.equal(release.sample(release.duration).art, undefined);
  }
});
