import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const utility = name => new URL(`../src/renderer/src/utils/${name}.ts`, import.meta.url);
const modules = new Map();
const manifestPath = new URL('../src/renderer/src/assets/white-dragon-heart-intermediates.json', import.meta.url);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const crops = new Map(manifest.pairs.flatMap(({ after, subframes }) =>
  subframes.map(({ fraction, atlasRect }) => [atlasRect.join(','), after + fraction])));
const croppedTiles = [];
let failedTile = -1, failedPosition = -1;
function newHeartTile() {
  const tile = {
    getContext(kind, options) {
      assert.equal(kind, '2d');
      assert.equal(options.willReadFrequently, true);
      return { drawImage(image, x, y, width, height, left, top, targetWidth, targetHeight) {
        assert.deepEqual([left, top, targetWidth, targetHeight], [0, 0, width, height]);
        if (image.naturalWidth === 3780) {
          assert.deepEqual([width, height], [630, 630]);
          tile.index = y / height * 6 + x / width;
          tile.position = undefined;
        } else {
          assert.deepEqual([image.naturalWidth, image.naturalHeight], manifest.atlasSize);
            tile.index = undefined;
          tile.position = crops.get([x, y, width, height].join(','));
          assert.ok(Number.isFinite(tile.position));
        }
      }, getImageData(left, top, width, height) {
        assert.deepEqual([left, top, width, height], [0, 0, tile.width, tile.height]);
        const data = new Uint8ClampedArray(width * height * 4);
        data[7] = 191;
        return { data };
      } };
    },
  };
  return tile;
}
function load(source) {
  if (modules.has(source.href)) return modules.get(source.href);
  const exports = {};
  modules.set(source.href, exports);
  const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText.replaceAll('import.meta.url', JSON.stringify(source.href)), {
    exports,
    require: path => path.endsWith('.json')
      ? { default: JSON.parse(readFileSync(new URL(path, source), 'utf8')) }
      : load(new URL(`${path}.ts`, source)),
    URL,
    Image: class {
      set src(value) {
        const [width, height] = value.includes('-intermediates.') ? manifest.atlasSize : [3780, 4410];
        this.naturalWidth = width;
        this.naturalHeight = height;
      }
      async decode() {}
    },
    document: { createElement(tag) {
      assert.equal(tag, 'canvas');
      return newHeartTile();
    } },
    async createImageBitmap(tile) {
      if (tile.index === failedTile || tile.position === failedPosition) throw new Error('mock crop failure');
      const bitmap = { index: tile.index, position: tile.position, width: tile.width, height: tile.height, closed: false,
        close() { this.closed = true; } };
      croppedTiles.push(bitmap);
      return bitmap;
    },
  }, { filename: source.pathname });
  return exports;
}

const { sampleWhiteDragonCelebration: sample, settleWhiteDragonDance: settleDance,
  whiteDragonCelebrationActions: actions } = load(utility('white-dragon-celebration-motion'));
const { sampleWhiteDragonWarpAlpha: warpAlpha } = load(utility('white-dragon-gpu-warp'));
const { sampleWhiteDragonStance: stance } = load(utility('white-dragon-stance'));
const { sampleWhiteDragonPerformanceSurface: surface } = load(utility('white-dragon-performance-renderer'));
const { neutralWhiteDragonPerformancePose: neutral } = load(utility('white-dragon-performance-motion'));
const { whiteDragonHeartCell: heartCell, whiteDragonHeartAtlasIndex: heartAtlasIndex, whiteDragonHeartRecovery: recoverHeart,
  loadWhiteDragonHeartPerformance: loadHeart } = load(utility('white-dragon-heart-art'));
const { whiteDragonStageTurnAction, sampleWhiteDragonStageTurn: turn, settleWhiteDragonStageTurn: settleTurn } =
  load(utility('white-dragon-stage-turn'));

function framesOf(duration, sampleFrame) {
  return Array.from({ length: Math.ceil(duration * 120) - 1 }, (_, index) => ({
    seconds: (index + 1) / 120, ...sampleFrame((index + 1) / 120),
  }));
}

function maxOf(frames, channel) {
  return frames.reduce((best, frame) => channel(frame) > channel(best) ? frame : best);
}

test('dance leads with weight, crosses smoothly and ends with a distinct bow', () => {
  const initial = stance({});
  const frames = framesOf(actions[1].duration, time => sample('dance', time));
  const anticipate = maxOf(frames.filter(frame => frame.phase === 'anticipation'), frame => -frame.pose.hipShift);
  const left = maxOf(frames.filter(frame => frame.phase === 'left-support'), frame => -frame.pose.hipShift);
  const right = maxOf(frames.filter(frame => frame.phase === 'right-support'), frame => frame.pose.hipShift);
  const final = maxOf(frames.filter(frame => frame.phase === 'return-accent'), frame => frame.pose.spineFlex);
  assert.ok(left.pose.hipShift < -.45 && left.pose.farKnee > left.pose.nearKnee);
  assert.ok(right.pose.hipShift > .43 && right.pose.nearKnee > right.pose.farKnee);
  assert.ok(final.pose.spineFlex > .40 && final.pose.headPitch > 0 && final.pose.farKnee > final.pose.nearKnee);
  assert.ok(left.pose.spineFlex < 0 && right.pose.spineFlex < 0);
  assert.ok(Math.abs(anticipate.pose.hipShift) > Math.abs(anticipate.pose.lean));
  const cross = frames.find(frame => frame.phase === 'transfer' && frame.pose.hipShift >= 0);
  const velocity = time => (sample('dance', time + .0005).pose.hipShift - sample('dance', time - .0005).pose.hipShift) / .001;
  assert.ok(velocity(cross.seconds) > .7, 'the hips keep moving across the center');
  assert.ok(left.pose.farAnkle > .09 && left.pose.forearm < 0, 'omitting unrelated keys does not drop ankle or wrist motion');
  assert.ok(right.pose.forearm > 0 && right.pose.headRoll < 0 && left.pose.headRoll > 0);
  for (const { pose, phase } of frames) {
    const planted = stance(pose);
    for (const side of ['near', 'far']) {
      assert.deepEqual(planted[side].sole, initial[side].sole);
      assert.deepEqual(planted[side].ankle, initial[side].ankle);
      for (const [x, y] of planted[side].sole) {
        const input = [x / 903, y / 1379];
        const [mappedX, mappedY] = surface(...input, { ...neutral, ...pose }, { phase, bodySupport: 1 });
        assert.deepEqual([mappedX, mappedY], input);
      }
    }
  }
});

test('turn keeps one direction, glances back before releasing the torso and holds its footing', () => {
  const frames = framesOf(whiteDragonStageTurnAction.duration, turn);
  const gazeLeads = frames.find(frame => frame.pose.gazeX > .35);
  const torsoFollows = frames.find(frame => frame.pose.turn > .3);
  const glanceBack = frames.find(frame => frame.phase === 'return' && frame.pose.gazeX <= 0);
  assert.ok(gazeLeads.seconds < torsoFollows.seconds && glanceBack.pose.turn > .25);
  assert.ok(frames.every(frame => frame.pose.headYaw >= 0));
  assert.ok(maxOf(frames, frame => frame.pose.turn).pose.turn > .55);
  const feet = stance({});
  for (const { pose, phase, turnDepth } of frames) for (const side of ['near', 'far']) {
    for (const [x, y] of feet[side].sole) {
      const input = [x / 903, y / 1379];
      assert.deepEqual(Array.from(surface(...input, { ...neutral, ...pose }, { phase, turnDepth, bodySupport: 1 })), input);
    }
  }
  for (const phase of ['load', 'look-back', 'release']) {
    const frame = frames.find(item => item.phase === phase);
    const returnMotion = settleTurn(frame.seconds);
    assert.ok(returnMotion.duration > .55 && returnMotion.duration < .9);
    assert.deepEqual(returnMotion.sample(0), turn(frame.seconds));
    assert.ok(returnMotion.sample(returnMotion.duration * .5).pose.turn <= frame.pose.turn + .025);
    assert.equal(returnMotion.sample(returnMotion.duration).phase, 'settled');
  }
});

test('dance retains local surface orientation through all weight shifts', () => {
  let minDeterminant = Infinity;
  const step = .001;
  for (let frame = 2; frame < actions[1].duration * 18; frame++) {
    const gesture = sample('dance', frame / 18);
    const pose = { ...neutral, ...gesture.pose };
    const show = { phase: gesture.phase, bodySupport: 1 };
    for (let y = .22; y < .62; y += .033) for (let x = .18; x < .84; x += .032) {
      const [cx, cy] = surface(x, y, pose, show);
      const [rx, ry] = surface(x + step, y, pose, show);
      const [bx, by] = surface(x, y + step, pose, show);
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
  const frames = framesOf(actions[1].duration, time => sample('dance', time));
  for (const phase of new Set(frames.map(frame => frame.phase))) {
    const matching = frames.filter(frame => frame.phase === phase);
    const seconds = matching[Math.floor(matching.length / 2)].seconds;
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

test('heart atlas presents all 36 registered cells, four local bridges and a stable contact hold', async () => {
  const data = readFileSync(new URL('../src/renderer/src/assets/white-dragon-heart-retake.webp', import.meta.url));
  assert.equal(data.subarray(0, 4).toString(), 'RIFF');
  assert.equal(data.subarray(8, 16).toString(), 'WEBPVP8L');
  const dimensions = data.readUInt32LE(21);
  assert.equal((dimensions & 0x3fff) + 1, 3780);
  assert.equal(((dimensions >>> 14) & 0x3fff) + 1, 4410);
  const seen = new Set();
  const seenBridges = new Set();
  for (let i = 0; i <= 3650; i++) {
    const cell = heartCell(i / 1000);
    if (cell !== undefined) seen.add(cell);
    const atlas = heartAtlasIndex(i / 1000);
    if (atlas >= 36) seenBridges.add(atlas);
  }
  assert.deepEqual([...seen], Array.from({ length: 36 }, (_, i) => i));
  assert.deepEqual([...seenBridges], [36, 37, 38, 39]);
  const heart = await loadHeart();
  const held = heart.sample(1.64);
  assert.equal(held.phase, 'contact');
  assert.equal(held.art, heart.sample(2.08).art);
  assert.equal(heart.sample(.10).art, undefined);
  assert.equal(heart.sample(3.55).art, undefined);
  const calls = [];
  held.art.paint({ clearRect: (...args) => calls.push(args), drawImage: (bitmap, ...args) => {
    assert.equal(bitmap.index, 19);
    assert.deepEqual([bitmap.width, bitmap.height], [630, 630]);
    calls.push(args);
  } });
  assert.deepEqual(calls, [[145, 230, 630, 630], [145, 230, 630, 630]]);
  for (const time of [.91, 1.73, 2.43]) {
    const release = heart.settle(time);
    assert.ok(release.duration < 1.2);
    assert.equal(release.sample(0).art, heart.sample(time).art);
    assert.equal(release.sample(release.duration).art, undefined);
  }
});

test('heart crops each visible frame before playback and closes partial crops on failure', async () => {
  let start = croppedTiles.length;
  failedTile = 5;
  try {
    await assert.rejects(loadHeart(), /mock crop failure/);
    assert.deepEqual(croppedTiles.slice(start).map(bitmap => [bitmap.index, bitmap.closed]),
      [[1, true], [2, true], [3, true], [4, true]]);
  } finally {
    failedTile = -1;
  }
  start = croppedTiles.length;
  const heart = await loadHeart();
  const ready = croppedTiles.slice(start);
  const full = ready.filter(bitmap => bitmap.index !== undefined);
  const local = ready.filter(bitmap => bitmap.position !== undefined);
  assert.deepEqual(full.map(bitmap => bitmap.index),
    Array.from({ length: 39 }, (_, index) => index + 1).filter(index => index !== 35));
  assert.deepEqual(local.map(bitmap => bitmap.position), [...crops.values()]);
  assert.equal(local.length, 75);
  assert.ok(full.every(bitmap => !bitmap.closed && bitmap.width === 630 && bitmap.height === 630));
  assert.ok(local.every(bitmap => !bitmap.closed && bitmap.width < 630 && bitmap.height < 630));
  for (let frame = 1; frame < 365; frame++) heart.sample(frame / 100);
  assert.equal(croppedTiles.length, start + ready.length, 'playback must not decode more atlas cells');
  heart.dispose();
  heart.dispose();
  assert.ok(ready.every(bitmap => bitmap.closed));
  assert.equal(heart.sample(1.64).art, undefined);
});

const heartTime = position => position <= 19 ? .18 + position * 1.40 / 19 : 2.10 + (position - 19) * 1.38 / 16;
function paintHeart(heart, seconds) {
  const calls = [];
  const { art } = heart.sample(seconds);
  art?.paint({
    clearRect(...rect) { calls.push(['clear', ...rect]); },
    drawImage(bitmap, ...rect) { calls.push(['draw', bitmap.position ?? bitmap.index, ...rect]); },
  });
  return { art, calls };
}

test('supplemental heart frames follow absolute time and replace only their registered crop', async () => {
  const digest = file => createHash('sha256').update(readFileSync(new URL(file, manifestPath))).digest('hex');
  assert.equal(digest('white-dragon-heart-retake.webp'), manifest.sourceSha256);
  assert.equal(digest('white-dragon-heart-intermediates.webp'), manifest.atlasSha256);
  const heart = await loadHeart();
  try {
    const whole = [145, 230, 630, 630];
    for (const { after, subframes } of manifest.pairs) {
      for (const { fraction, baseCell, rect } of subframes) {
        const expected = [];
        if (baseCell !== 0 && baseCell !== 35) {
          expected.push(['clear', ...whole], ['draw', baseCell, ...whole]);
        }
        expected.push(['clear', ...rect], ['draw', after + fraction, ...rect]);
        const seconds = position => after === 19 ? 2.10 + position * 1.38 / 16 : heartTime(after + position);
        for (const offset of [-.12, 0, .12]) {
          const { art, calls } = paintHeart(heart, seconds(fraction + offset));
          assert.deepEqual(calls, expected);
          const scoped = baseCell === 0 || baseCell === 35 ? rect : whole;
          assert.deepEqual(Object.values(art.bounds), scoped);
          const tile = art.tiles.at(-1);
          assert.deepEqual(Object.values(tile.bounds), rect);
          assert.equal(tile.bitmap.position, after + fraction);
          assert.equal(tile.alpha.length, rect[2] * rect[3]);
          assert.equal(tile.alpha[1], 191);
          assert.equal(art.tiles.length, expected.length / 2);
        }
      }
    }
    for (const [index, after] of [11, 16, 20, 24].entries()) {
      assert.deepEqual(paintHeart(heart, heartTime(after + .5)).calls,
        [['clear', ...whole], ['draw', 36 + index, ...whole]]);
    }
    for (const after of [1, 4, 7, 27, 30, 33]) {
      assert.deepEqual(paintHeart(heart, heartTime(after + .25)).calls,
        [['clear', ...whole], ['draw', after, ...whole]]);
    }
    assert.equal(heart.sample(.18).art, undefined);
    assert.equal(heart.sample(3.48).art, undefined);
  } finally { heart.dispose(); }
});

test('prepared heart transparency replaces underlying alpha at identity, within warp, and below it', () => {
  const base = { width: 4, height: 4, data: new Uint8ClampedArray(4 * 4 * 4).fill(255) };
  const grid = { left: 0, top: 0, width: 4, height: 4 };
  const tileBounds = { left: 0, top: 0, width: 2, height: 2 };
  const layer = (placement, alpha) => ({ placement, bounds: tileBounds, alpha: Uint8Array.from(alpha) });
  const baseTile = layer({ left: .5, top: 0, width: 3, height: 4 }, [128, 128, 128, 128]);
  const localTile = layer({ left: 1.25, top: .5, width: 2, height: 2 }, [0, 128, 64, 255]);
  const frame = { grid, bottom: 4, original: base, body: base,
    bodyMap: Float32Array.from([0, 0, 4, 0, 0, 4, 4, 4]), showTiles: [baseTile, localTile] };
  assert.equal(warpAlpha(frame, 1, 0, 1, 1), 0, 'transparent local pixels erase the base');
  assert.equal(warpAlpha(frame, 2, 1, 1, 1), 151.625, 'local mask matches linear texture sampling');
  assert.equal(warpAlpha(frame, 1, 3, 1, 1), 128);
  assert.equal(warpAlpha({ ...frame, bottom: 1 }, 2, 1, 1, 1), 151.625);
  const shifted = { ...frame, bodyMap: Float32Array.from([.5, 0, 4.5, 0, .5, 4, 4.5, 4]) };
  assert.equal(warpAlpha(shifted, 1, 0, 1, 1), 48);
  assert.equal(warpAlpha({ ...frame, showTiles: undefined }, 1, 0, 1, 1), 255);
});

test('a supplemental crop failure closes partial additions and retains the existing heart clip', async () => {
  const start = croppedTiles.length;
  failedPosition = 2.5;
  try {
    const heart = await loadHeart();
    const prepared = croppedTiles.slice(start);
    const local = prepared.filter(bitmap => bitmap.position !== undefined);
    assert.deepEqual(local.map(bitmap => bitmap.position), [.25, .5, .75, 2.25]);
    assert.ok(local.every(bitmap => bitmap.closed));
    assert.ok(prepared.filter(bitmap => bitmap.index !== undefined).every(bitmap => !bitmap.closed));
    assert.deepEqual(paintHeart(heart, heartTime(.75)).calls,
      [['clear', 145, 230, 630, 630], ['draw', 1, 145, 230, 630, 630]]);
    heart.dispose();
    assert.ok(prepared.every(bitmap => bitmap.closed));
  } finally { failedPosition = -1; }
});

test('heart interruption advances from the current drawing to the authored release', async () => {
  const heart = await loadHeart();
  const entryToRelease = new Map([[3, 32], [6, 29], [10, 26], [14, 23], [19, 19]]);
  const cellOf = frame => {
    let index = 35;
    frame.art?.paint({ clearRect() {}, drawImage(bitmap) { index = bitmap.position ?? bitmap.index; } });
    return index >= 36 ? [11.5, 16.5, 20.5, 24.5][index - 36] : index;
  };
  for (const seconds of [.30, .49, .83, 1.08, 1.51]) {
    const { approach, releaseAt } = recoverHeart(seconds);
    assert.ok(approach >= 0 && approach <= .38);
    assert.equal(heartCell(releaseAt), entryToRelease.get(heartCell(seconds + approach)));
    const release = heart.settle(seconds);
    assert.equal(release.sample(0).art, heart.sample(seconds).art);
    let previous = 0;
    for (let frame = 0; frame < release.duration * 120; frame++) {
      const current = cellOf(release.sample(frame / 120));
      assert.ok(current >= previous, `unexpected reverse drawing ${previous} → ${current}`);
      previous = current;
    }
    assert.equal(release.sample(release.duration).phase, 'rest');
  }
});
