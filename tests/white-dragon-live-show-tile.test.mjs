import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const directory = new URL('../src/renderer/src/utils/', import.meta.url);
function load(name, globals = {}, dependencies = {}) {
  const file = new URL(`${name}.ts`, directory);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports, require: path => dependencies[path] ?? {}, ...globals,
  }, { filename: file.pathname });
  return exports;
}

function canvasHarness() {
  const canvases = [];
  let failRead = false;
  const document = { createElement(tag) {
    assert.equal(tag, 'canvas');
    const canvas = { width: 0, height: 0, alpha: [], calls: [], reads: 0 };
    const context = {
      canvas,
      save() { canvas.calls.push(['save']); },
      restore() { canvas.calls.push(['restore']); },
      setTransform(...args) { canvas.calls.push(['setTransform', ...args]); },
      clearRect(...args) { canvas.calls.push(['clearRect', ...args]); },
      putImageData(image, x, y) {
        canvas.calls.push(['putImageData', x, y]);
        canvas.alpha = Array.from({ length: image.width * image.height }, (_, i) => image.data[i * 4 + 3]);
      },
      drawImage(image, ...args) {
        canvas.calls.push(['drawImage', image, ...args]);
        canvas.alpha = Array.from(image.alpha ?? []);
      },
      getImageData(x, y, width, height) {
        canvas.reads++;
        canvas.calls.push(['getImageData', x, y, width, height]);
        if (failRead) throw new Error('synthetic readback context failure');
        assert.deepEqual([x, y, width, height], [0, 0, canvas.width, canvas.height]);
        const data = new Uint8ClampedArray(width * height * 4);
        for (let i = 0; i < width * height; i++) data[i * 4 + 3] = canvas.alpha[i] ?? 0;
        return { width, height, data };
      },
    };
    canvas.context = context;
    canvas.getContext = (kind, options) => {
      assert.equal(kind, '2d');
      canvas.options = options;
      return context;
    };
    canvases.push(canvas);
    return canvas;
  } };
  const { createWhiteDragonLiveShowTile: create } = load('white-dragon-live-show-tile', { document });
  return { create, canvases, reads: () => canvases.reduce((sum, canvas) => sum + canvas.reads, 0),
    failRead(value) { failRead = value; } };
}

function rgba(width, height, alpha = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = alpha;
  return { width, height, data };
}

const rect = { left: 41, top: 67, width: 3, height: 2 };
const placement = { scaleX: 1.7, scaleY: 1.6, left: 12.25, top: 15.75 };
const bounds = { left: 550, top: 470, width: 250, height: 212 };
const art = alpha => ({ bounds, paint(context) { context.canvas.alpha = [...alpha]; } });

test('live art retains fitted pixel size and fractional source translation without draw-loop readback', () => {
  const h = canvasHarness();
  const live = h.create(rgba(rect.width, rect.height), rect);
  const first = live.paint(art([0, 10, 20, 30, 40, 255]), placement);
  const second = live.paint(art([255, 40, 30, 20, 10, 0]), placement);
  assert.equal(h.canvases.length, 2, 'an alpha readback surface must not be eagerly allocated');
  assert.equal(first.bitmap, second.bitmap, 'reuse the fitted surface rather than allocating one per frame');
  assert.equal(second.revision, first.revision + 1);
  assert.deepEqual([first.bitmap.width, first.bitmap.height], [3, 2]);
  assert.deepEqual({ ...first.textureSize }, { width: 3, height: 2 });
  assert.equal(first.bounds, bounds);
  assert.deepEqual({ ...first.placement }, rect);
  const transforms = first.bitmap.calls.filter(call => call[0] === 'setTransform');
  assert.deepEqual(transforms.at(-2), ['setTransform', 1, 0, 0, 1, 0, 0]);
  assert.deepEqual(transforms.at(-1), ['setTransform', 1.7, 0, 0, 1.6, 12.25 - 41, 15.75 - 67]);
  assert.equal(first.bitmap.context.imageSmoothingQuality, 'high');
  assert.equal(h.reads(), 0);
});

test('current alpha is exact, lazily read only once, and does not read the live drawing surface', () => {
  const h = canvasHarness();
  const live = h.create(rgba(3, 2), rect);
  const frame = live.paint(art([0, 1, 31, 32, 128, 255]), placement);
  assert.equal(h.reads(), 0);
  const first = frame.alpha();
  assert.deepEqual(Array.from(first), [0, 1, 31, 32, 128, 255]);
  assert.equal(frame.alpha(), first, 'repeat clicks in one displayed frame reuse its coverage');
  assert.equal(h.reads(), 1);
  assert.equal(frame.bitmap.reads, 0, 'avoid moving the live GPU canvas to CPU after repeated reads');
  assert.equal(h.canvases.length, 3);
  assert.equal(h.canvases[2].options?.willReadFrequently, true);
});

test('a fixed underlay is fitted once before GPU-only overlays, including fractional placement', () => {
  const h = canvasHarness();
  const live = h.create(rgba(3, 2), rect);
  let baseCalls = 0, movingCalls = 0;
  const base = context => { baseCalls++; context.canvas.alpha = [255, 255, 0, 0, 255, 255]; };
  const drawing = alpha => ({ bounds, liveLayer: { base, paint(context) {
    movingCalls++;
    assert.deepEqual(context.canvas.alpha, [255, 255, 0, 0, 255, 255], 'every frame starts from the clean underlay');
    context.canvas.alpha[2] = alpha;
  } }, paint() { assert.fail('the combined clear-and-paint path must not run on the live GPU canvas'); } });
  live.paint(drawing(64), placement);
  const frame = live.paint(drawing(128), { ...placement });
  assert.equal(baseCalls, 1);
  assert.equal(movingCalls, 2);
  assert.equal(h.canvases[0].options.willReadFrequently, true);
  assert.equal(h.canvases[1].options, undefined, 'animated surface remains GPU-capable');
  assert.equal(h.reads(), 0, 'preparing a fixed underlay needs no draw-loop readback');
  assert.deepEqual(Array.from(frame.alpha()), [255, 255, 128, 0, 255, 255]);
  live.paint(drawing(192), { ...placement, left: placement.left + .125 });
  assert.equal(baseCalls, 2, 'fractional fit changes invalidate the preparation');
  assert.deepEqual(h.canvases[0].calls.filter(c => c[0] === 'setTransform').at(-1),
    ['setTransform', 1.7, 0, 0, 1.6, 12.375 - 41, 15.75 - 67]);
});

test('changing or removing the prepared underlay restores the immutable source before repaint', () => {
  const h = canvasHarness();
  const live = h.create(rgba(3, 2, 200), rect);
  const first = context => { context.canvas.alpha[0] = 0; };
  const second = context => {
    assert.deepEqual(context.canvas.alpha, [200, 200, 200, 200, 200, 200]);
    context.canvas.alpha[1] = 0;
  };
  const drawing = base => ({ bounds, liveLayer: { base, paint() {} }, paint() { assert.fail(); } });
  live.paint(drawing(first), placement);
  const next = live.paint(drawing(second), placement);
  assert.deepEqual(Array.from(next.alpha()), [200, 0, 200, 200, 200, 200]);
  const ordinary = live.paint({ bounds, paint(context) {
    assert.deepEqual(context.canvas.alpha, [200, 200, 200, 200, 200, 200]);
  } }, placement);
  assert.deepEqual(Array.from(ordinary.alpha()), [200, 200, 200, 200, 200, 200]);
});

test('failed underlay preparation is not cached and can be retried without a partial base', () => {
  const h = canvasHarness();
  const live = h.create(rgba(3, 2), rect);
  let calls = 0;
  const base = context => {
    assert.deepEqual(context.canvas.alpha, [255, 255, 255, 255, 255, 255]);
    context.canvas.alpha[0] = 0;
    if (++calls === 1) throw Error('underlay preparation failed');
  };
  const drawing = { bounds, liveLayer: { base, paint() {} }, paint() { assert.fail(); } };
  assert.throws(() => live.paint(drawing, placement), /underlay preparation failed/);
  assert.deepEqual(Array.from(live.paint(drawing, placement).alpha()), [0, 255, 255, 255, 255, 255]);
  assert.equal(calls, 2);
});

test('a failed replacement cannot leave partial pixels cached under the previously successful base', () => {
  const h = canvasHarness();
  const live = h.create(rgba(3, 2), rect);
  const good = context => { context.canvas.alpha[0] = 64; };
  const bad = context => { context.canvas.alpha[2] = 0; throw Error('partial replacement'); };
  const drawing = base => ({ bounds, liveLayer: { base, paint() {} }, paint() { assert.fail(); } });
  live.paint(drawing(good), placement);
  assert.throws(() => live.paint(drawing(bad), placement), /partial replacement/);
  assert.deepEqual(Array.from(live.paint(drawing(good), placement).alpha()), [64, 255, 255, 255, 255, 255]);
  assert.throws(() => live.paint(drawing(bad), placement), /partial replacement/);
  const original = live.paint({ bounds, paint() {} }, placement);
  assert.deepEqual(Array.from(original.alpha()), [255, 255, 255, 255, 255, 255]);
});

test('a stale unresolved revision never reads the newer canvas and resolved masks remain snapshots', () => {
  const h = canvasHarness();
  const live = h.create(rgba(3, 2), rect);
  const oldUnresolved = live.paint(art([1, 2, 3, 4, 5, 6]), placement);
  const second = live.paint(art([10, 20, 30, 40, 50, 60]), placement);
  assert.deepEqual(Array.from(oldUnresolved.alpha()), [0, 0, 0, 0, 0, 0]);
  assert.equal(h.reads(), 0, 'reject stale unresolved data before touching the current canvas');
  const oldResolved = second.alpha();
  const third = live.paint(art([255, 128, 64, 32, 16, 0]), placement);
  assert.equal(second.alpha(), oldResolved);
  assert.deepEqual(Array.from(second.alpha()), [10, 20, 30, 40, 50, 60]);
  assert.deepEqual(Array.from(third.alpha()), [255, 128, 64, 32, 16, 0]);
  assert.equal(h.reads(), 2);
  assert.equal(third.bitmap.reads, 0);
});

test('disposal invalidates uncached alpha, releases canvases and rejects further painting', () => {
  const h = canvasHarness();
  const live = h.create(rgba(3, 2), rect);
  live.paint(art([1, 2, 3, 4, 5, 6]), placement).alpha();
  const last = live.paint(art([10, 20, 30, 40, 50, 60]), placement);
  const reads = h.reads();
  live.dispose();
  live.dispose();
  assert.deepEqual(Array.from(last.alpha()), [0, 0, 0, 0, 0, 0]);
  assert.equal(h.reads(), reads);
  assert.ok(h.canvases.every(canvas => canvas.width === 0 && canvas.height === 0));
  assert.throws(() => live.paint(art([]), placement), /DRAGON_LIVE_SHOW_DISPOSED/);
});

test('a failed hit readback returns cached transparent coverage without throwing or reading the live surface', () => {
  const h = canvasHarness();
  const live = h.create(rgba(3, 2), rect);
  const frame = live.paint(art([1, 2, 3, 4, 5, 6]), placement);
  h.failRead(true);
  const coverage = frame.alpha();
  assert.deepEqual(Array.from(coverage), [0, 0, 0, 0, 0, 0]);
  assert.equal(frame.alpha(), coverage);
  assert.equal(h.reads(), 1, 'do not repeatedly retry a failed mask in the same frame');
  assert.equal(frame.bitmap.reads, 0);
  h.failRead(false);
  const recovered = live.paint(art([0, 31, 32, 64, 128, 255]), placement);
  assert.deepEqual(Array.from(recovered.alpha()), [0, 31, 32, 64, 128, 255]);
  assert.equal(h.reads(), 2);
});

function gpuHarness() {
  const uploads = [], pixelStores = [], sizes = [], finishes = [], draws = [], canvases = [];
  const fences = [], deletedFences = [], waits = [], timers = [];
  const constants = new Map([['NO_ERROR', 0], ['TEXTURE0', 0], ['TEXTURE3', 3], ['TEXTURE4', 4],
    ['TEXTURE5', 5], ['TEXTURE6', 6]]);
  let id = 0, premultiply = 0, failSource, phase = 'construct', lost = false, clock = 0, flushes = 0;
  let statuses = [], defaultStatus = 'CONDITION_SATISFIED', noFence = false;
  const methods = {
    createTexture: () => ({ texture: ++id }), createShader: () => ({ shader: ++id }),
    createProgram: () => ({ program: ++id }), getShaderParameter: () => true,
    getProgramParameter: () => true, getUniformLocation: (_program, name) => name,
    getParameter: () => 8192, getError: () => 0, isContextLost: () => lost,
    getExtension: () => ({ loseContext() { lost = true; } }),
    pixelStorei(key, value) {
      pixelStores.push([key, value]);
      if (key === gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) premultiply = value;
    },
    texSubImage2D(...args) {
      const source = args.at(-1);
      if (source === failSource) throw new Error('synthetic upload failure');
      uploads.push({ source, premultiply, phase, size: [source?.width, source?.height] });
    },
    uniform2f(name, width, height) { sizes.push([name, width, height]); },
    finish() { finishes.push({ phase, drawCount: draws.length }); },
    drawArrays(...args) { draws.push({ phase, args }); },
    fenceSync(...args) {
      if (noFence) return null;
      const fence = { id: ++id };
      fences.push({ fence, args });
      return fence;
    },
    flush() { flushes++; },
    clientWaitSync(...args) {
      waits.push(args);
      return gl[statuses.shift() ?? defaultStatus];
    },
    deleteSync(fence) { deletedFences.push(fence); },
  };
  const gl = new Proxy(methods, { get(target, key) {
    if (key in target) return target[key];
    if (/^[A-Z0-9_]+$/.test(String(key))) {
      if (!constants.has(key)) constants.set(key, 100 + constants.size);
      return constants.get(key);
    }
    return () => {};
  } });
  const document = { createElement(tag) {
    assert.equal(tag, 'canvas');
    const canvas = { width: 0, height: 0, fills: [], addEventListener() {}, removeEventListener() {} };
    canvas.getContext = kind => {
      if (canvases[0] === canvas) {
        assert.equal(kind, 'webgl2', 'the render canvas must not be reused as a 2d warm-up surface');
        return gl;
      }
      assert.equal(kind, '2d');
      canvas.context = { fillRect(...args) { canvas.fills.push({ style: this.fillStyle, args }); } };
      return canvas.context;
    };
    canvases.push(canvas);
    return canvas;
  } };
  const api = load('white-dragon-gpu-warp', {
    document,
    performance: { now: () => clock },
    setTimeout(callback, delay) { timers.push({ callback, delay }); return timers.length; },
  });
  const nativeWarp = api.createWhiteDragonGpuWarp(1, 1, true, () => {}, false);
  const warp = { ...nativeWarp,
    resize(...args) {
      phase = 'resize';
      try { return nativeWarp.resize(...args); } finally { phase = 'idle'; }
    },
    draw(...args) {
      phase = 'draw';
      try { return nativeWarp.draw(...args); } finally { phase = 'idle'; }
    },
  };
  const original = rgba(4, 4);
  assert.equal(warp.resize(original, original, original), true);
  const frame = { grid: { left: 0, top: 0, width: 4, height: 4 }, bottom: 4,
    original, body: original, bodyMap: Float32Array.from([0, 0, 4, 0, 0, 4, 4, 4]) };
  return { api, warp, frame, uploads, pixelStores, sizes, gl, finishes, draws, canvases,
    fences, deletedFences, waits, timers,
    setWaits(sequence, fallback = 'CONDITION_SATISFIED') { statuses = [...sequence]; defaultStatus = fallback; },
    noFence(value) { noFence = value; },
    loseContext() { lost = true; },
    async tick(elapsed) {
      assert.ok(timers.length, 'a GPU wait must yield to the event loop');
      const timer = timers.shift();
      clock += elapsed ?? timer.delay;
      timer.callback();
      await Promise.resolve();
    },
    fail(source) { failSource = source; }, get premultiply() { return premultiply; },
    get flushes() { return flushes; } };
}

function gpuLiveTile() {
  return { bounds, placement: { left: 0, top: 0, width: 4, height: 4 },
    bitmap: { width: 3, height: 2 }, textureSize: { width: 3, height: 2 },
    alpha: () => new Uint8Array(6), revision: 1 };
}

test('explicit show preparation uploads the real tile and yields for its fence without blocking finish or startup warm-up', async () => {
  const h = gpuHarness();
  assert.equal(h.canvases.length, 1, 'resize must not create a generic conversion canvas');
  assert.equal(h.draws.length, 0);
  assert.equal(h.fences.length, 0);
  assert.equal(h.finishes.length, 0);
  const tile = gpuLiveTile();
  h.setWaits(['TIMEOUT_EXPIRED', 'CONDITION_SATISFIED']);
  let complete = false;
  const pending = h.warp.prepareShowTiles([tile], h.frame).then(value => { complete = true; return value; });
  assert.equal(h.uploads.filter(upload => upload.source === tile.bitmap).length, 1);
  assert.equal(h.draws.length, 1, 'prepare the shader on the existing offscreen GPU surface');
  assert.equal(complete, false);
  assert.equal(h.fences.length, 1);
  assert.equal(h.flushes, 1);
  assert.deepEqual(h.waits[0].slice(1), [0, 0], 'polling itself must not block the event loop');
  assert.equal(h.timers[0].delay, 8);
  await h.tick();
  assert.equal(await pending, true);
  assert.deepEqual(h.deletedFences, [h.fences[0].fence]);
  assert.equal(h.premultiply, 0);
  assert.equal(h.finishes.length, 0);
  assert.equal(h.warp.resize(h.frame.original, h.frame.original, h.frame.original), true);
  assert.equal(h.warp.draw('original', { ...h.frame, showTiles: [tile] }), true);
  assert.equal(h.uploads.filter(upload => upload.source === tile.bitmap).length, 1, 'same prepared revision is reusable');
  assert.equal(h.canvases.length, 1);
  assert.equal(h.finishes.length, 0);
  assert.equal(h.fences.length, 1, 'normal draws must not acquire or poll a preparation fence');
  assert.equal(h.draws.length, 2);
});

test('a failed or timed-out preparation fence is deleted and reports unavailable without finish', async () => {
  const failed = gpuHarness();
  failed.setWaits(['WAIT_FAILED']);
  assert.equal(await failed.warp.prepareShowTiles([gpuLiveTile()], failed.frame), false);
  assert.deepEqual(failed.deletedFences, [failed.fences[0].fence]);
  assert.equal(failed.timers.length, 0);
  assert.equal(failed.premultiply, 0);
  assert.equal(failed.finishes.length, 0);

  const timeout = gpuHarness();
  timeout.setWaits([], 'TIMEOUT_EXPIRED');
  const pending = timeout.warp.prepareShowTiles([gpuLiveTile()], timeout.frame);
  await timeout.tick(2501);
  assert.equal(await pending, false);
  assert.deepEqual(timeout.deletedFences, [timeout.fences[0].fence]);
  assert.equal(timeout.timers.length, 0);
  assert.equal(timeout.finishes.length, 0);
});

test('disposal or context loss during fence wait ends preparation and releases its sync object', async () => {
  for (const exit of ['dispose', 'context-loss']) {
    const h = gpuHarness();
    h.setWaits([], 'TIMEOUT_EXPIRED');
    const pending = h.warp.prepareShowTiles([gpuLiveTile()], h.frame);
    if (exit === 'dispose') h.warp.dispose();
    else h.loseContext();
    await h.tick();
    assert.equal(await pending, false);
    assert.deepEqual(h.deletedFences, [h.fences[0].fence]);
    assert.equal(h.draws.length, 1);
    assert.equal(await h.warp.prepareShowTiles([gpuLiveTile()], h.frame), false);
    assert.equal(h.fences.length, 1, 'no new GPU work after disposal or loss');
    assert.equal(h.timers.length, 0);
    assert.equal(h.finishes.length, 0);
  }
});

test('missing fence support fails preparation without entering a polling loop', async () => {
  const h = gpuHarness();
  h.noFence(true);
  assert.equal(await h.warp.prepareShowTiles([gpuLiveTile()], h.frame), false);
  assert.equal(h.fences.length, 0);
  assert.equal(h.flushes, 0);
  assert.equal(h.timers.length, 0);
  assert.equal(h.finishes.length, 0);
});

test('a reused canvas uploads each new revision while immutable heart bitmaps stay cached and unmodified', () => {
  const h = gpuHarness();
  const canvas = { width: 640, height: 320 };
  const live = { bounds, placement: { left: 0, top: 0, width: 4, height: 4 }, bitmap: canvas,
    textureSize: { width: 640, height: 320 }, alpha: () => new Uint8Array(640 * 320), revision: 1 };
  const draw = tile => h.warp.draw('original', { ...h.frame, showTiles: tile ? [tile] : undefined });
  assert.equal(draw(live), true);
  assert.equal(draw(live), true);
  assert.equal(h.uploads.filter(upload => upload.source === canvas).length, 1);
  assert.equal(draw({ ...live, revision: 2 }), true);
  assert.equal(h.uploads.filter(upload => upload.source === canvas).length, 2);
  assert.ok(h.uploads.filter(upload => upload.source === canvas).every(upload => upload.premultiply === 1));
  assert.equal(h.premultiply, 0);
  assert.deepEqual(h.sizes.filter(size => size[0] === 'showBaseSize').at(-1), ['showBaseSize', 640, 320]);

  const bitmap = { width: 630, height: 630, close() { throw new Error('draw must not close caller-owned assets'); } };
  const heart = { bounds: { left: 0, top: 0, width: 630, height: 630 }, placement: live.placement,
    bitmap, alpha: new Uint8Array(630 * 630) };
  assert.equal(draw(heart), true);
  assert.equal(draw(heart), true);
  assert.equal(h.uploads.filter(upload => upload.source === bitmap).length, 1);
  assert.equal(h.uploads.find(upload => upload.source === bitmap).premultiply, 0);
  assert.equal(draw(undefined), true);
  assert.equal(draw(heart), true);
  assert.equal(h.uploads.filter(upload => upload.source === bitmap).length, 2, 'leaving a show resets the bound tile cache');
});

test('a failing live upload restores unpack state and remains retryable for CPU fallback handling', () => {
  const h = gpuHarness();
  const bitmap = { width: 3, height: 2 };
  const live = { bounds, placement: rect, textureSize: { width: 3, height: 2 }, bitmap,
    alpha: () => new Uint8Array(6), revision: 1 };
  h.fail(bitmap);
  assert.equal(h.warp.draw('original', { ...h.frame, showTiles: [live] }), false);
  assert.equal(h.premultiply, 0);
  h.fail(undefined);
  assert.equal(h.warp.draw('original', { ...h.frame, showTiles: [live] }), true);
  assert.equal(h.uploads.filter(upload => upload.source === bitmap).length, 1);
});

test('lazy hit coverage uses fitted texture size, replacing transparent holes only inside the tile', () => {
  const h = gpuHarness();
  let reads = 0;
  const tile = { bounds, placement: { left: 1.25, top: .5, width: 2, height: 2 },
    textureSize: { width: 2, height: 2 }, alpha: () => { reads++; return Uint8Array.from([0, 128, 64, 255]); } };
  const frame = { ...h.frame, showTiles: [tile] };
  const sample = (x, y) => h.api.sampleWhiteDragonWarpAlpha(frame, x, y, 1, 1);
  assert.equal(sample(0, 3), 255);
  assert.equal(reads, 0, 'do not read the mutable source for clicks outside the replacement');
  assert.equal(sample(1, 0), 0, 'a transparent replacement clears original opaque coverage');
  assert.equal(sample(2, 1), 151.625, 'same bilinear coverage as the current fitted texture');
});
