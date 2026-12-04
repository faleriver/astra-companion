import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function load(path, dependencies = {}, globals = {}) {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: name => dependencies[name], ...globals });
  return exports;
}

const rig = load('../src/renderer/src/utils/white-dragon-rig.ts');

function harness(width = 360, height = 520, grounded = false, decodedFrames = false) {
  const draws = [];
  const context = {
    globalCompositeOperation: 'source-over', globalAlpha: 1, clearRect() {},
    drawImage(...args) {
      draws.push({ image: args[0], box: args.slice(1), alpha: this.globalAlpha,
        composite: this.globalCompositeOperation });
    },
  };
  const canvas = { clientWidth: width, clientHeight: height, width: width * 2, height: height * 2,
    style: {} };
  const overlay = { width: 0, height: 0, style: {}, getContext: () => context };
  const entry = { width: 0, height: 0, getContext: () => ({ drawImage() {} }) };
  const pixels = new Uint8ClampedArray([255, 0, 255, 1, 200, 180, 255, 3, 120, 70, 130, 255]);
  let normalized;
  const frame = { width: 0, height: 0, getContext: () => ({ clearRect() {}, drawImage() {},
    getImageData: () => ({ data: pixels.slice() }), putImageData: rgba => { normalized = rgba.data; } }) };
  let created = 0;
  const listeners = new Map();
  const callbacks = new Map();
  const cancelled = [];
  let serial = 0;
  const video = { style: {}, dataset: {}, readyState: 2, HAVE_CURRENT_DATA: 2, currentTime: 0,
    videoWidth: 720, videoHeight: 1080, ended: false, error: null,
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: name => listeners.delete(name),
    pause() {}, play: () => Promise.resolve(), load() {},
    hasAttribute: name => name === 'src' && Boolean(video.src),
    removeAttribute: name => { delete video[name]; } };
  if (decodedFrames) {
    video.requestVideoFrameCallback = fn => { callbacks.set(++serial, fn); return serial; };
    video.cancelVideoFrameCallback = id => {
      cancelled.push(callbacks.get(id)); callbacks.delete(id);
    };
  }
  let now = 0;
  const actions = load('../src/renderer/src/utils/white-dragon-delivery-actions.ts', {
    './white-dragon-rig': rig,
  }, { document: { baseURI: 'file:///preview/index.html', createElement: () => ++created === 1 ? entry : frame },
    window: { setTimeout: () => 1 }, clearTimeout() {}, URL, performance: { now: () => now } });
  const player = actions.createWhiteDragonDeliveryPlayer(video, canvas, overlay, () => true, () => grounded);
  const emit = (event, at) => { now = at; listeners.get(event)(); };
  const decode = (at, mediaTime) => {
    const [id, fn] = callbacks.entries().next().value;
    callbacks.delete(id);
    now = at;
    fn(at, { mediaTime });
  };
  return { actions, player, video, canvas, overlay, frame, draws, emit, decode, callbacks, cancelled,
    normalized: () => normalized };
}

test('desktop pet keeps its original extra-large size while clips fit around the planted sole', () => {
  const width = 659, height = 1018;
  const h = harness(width, height, true);
  const rest = h.actions.fitWhiteDragonDesktopRest(width, height, 903, 1379, true);
  assert.equal(rest.height, rig.fitDragon(width, height, 903, 1379, true).height);
  const soleY = rest.top + h.actions.whiteDragonSole.y * rest.height / 1379;
  assert.ok(rest.top + rest.height <= height - 2);
  for (const [id, action] of Object.entries(h.actions.whiteDragonDeliveryActions)) {
    h.player.play(id);
    h.emit('playing', 100);
    h.video.currentTime = .2;
    h.player.render(250);
    const [left, top, w] = h.draws.at(-1).box.map(value => value / 2);
    const scale = w / 2048;
    const [x0, y0, x1, y1] = action.bounds;
    assert.ok(Math.abs(top + 2690 * scale - soleY) < 1e-9);
    assert.ok(left + x0 * scale >= 1.999 && left + x1 * scale <= width - 1.999);
    assert.ok(top + y0 * scale >= 1.999 && top + y1 * scale <= height - 1.999);
  }
  h.player.dispose();
});

test('every action shares the live drawing scale and fixed sole at desktop and open-chat sizes', () => {
  for (const [width, height] of [[360, 520], [480, 620], [700, 720]]) {
    const h = harness(width, height);
    const rest = h.actions.fitWhiteDragonDeliveryRest(width, height, 903, 1379, true);
    let common;
    for (const [id, action] of Object.entries(h.actions.whiteDragonDeliveryActions)) {
      assert.ok(h.player.play(id));
      h.emit('playing', 100);
      h.video.currentTime = .2;
      h.player.render(250);
      const drawing = h.draws.at(-1);
      assert.equal(drawing.image, h.frame);
      const [left, top, w, tall] = drawing.box.map(value => value / 2);
      const scale = w / 2048;
      assert.ok(Math.abs(tall / 3072 - scale) < 1e-12);
      assert.ok(Math.abs(rest.width / (903 * 1.75) - scale) < 1e-12);
      const toe = [left + 949 * scale, top + 2690 * scale];
      const restToe = [rest.left + (949 - 231) / 1.75 * (rest.width / 903),
        rest.top + ((2690 - 293) / 1.75 - 21) * (rest.height / 1379)];
      for (let i = 0; i < 2; i++) assert.ok(Math.abs(toe[i] - restToe[i]) < 1e-9);
      const [x0, y0, x1, y1] = action.bounds;
      assert.ok(left + x0 * scale >= 1.999 && left + x1 * scale <= width - 1.999);
      assert.ok(top + y0 * scale >= 1.999 && top + y1 * scale <= height - 1.999);
      if (common) assert.deepEqual(drawing.box, common);
      common = drawing.box;
    }
    h.player.dispose();
  }
});

test('transparent video noise is removed before blending while meaningful edge color survives', () => {
  const h = harness();
  h.player.play('heart');
  h.emit('playing', 100);
  assert.deepEqual(Array.from(h.normalized()), [0, 0, 0, 0, 200, 180, 255, 3, 120, 70, 130, 255]);
  h.player.stop();
  assert.equal(h.frame.width, 1);
  assert.equal(h.frame.height, 1);
});

test('the crossfade keeps unit alpha coverage and releases the single decoder after recovery', () => {
  const h = harness();
  h.player.play('heart');
  h.emit('playing', 100);
  h.video.currentTime = .1;
  h.player.render(155);
  const [rest, video] = h.draws.slice(-2);
  assert.equal(rest.composite, 'source-over');
  assert.equal(video.composite, 'lighter');
  assert.ok(Math.abs(rest.alpha + video.alpha - 1) < 1e-12);
  assert.equal(h.canvas.style.opacity, '0');
  h.video.ended = true;
  h.emit('ended', 800);
  assert.equal(h.player.visible, false);
  h.player.render(880);
  assert.ok(Math.abs(h.draws.at(-2).alpha + h.draws.at(-1).alpha - 1) < 1e-12);
  h.player.render(961);
  assert.equal(h.player.action, null);
  assert.equal(h.video.src, undefined);
  assert.equal(h.canvas.style.opacity, '1');
  assert.equal(h.overlay.style.opacity, '0');
});

test('a 30 Hz desktop presents all 24 media exposures without a second clock halving cadence', () => {
  const h = harness();
  h.player.play('heart');
  h.emit('playing', 0);
  h.draws.length = 0;
  for (let tick = 0; tick < 30; tick++) {
    h.video.currentTime = 1 + tick / 30;
    h.player.render(1000 + tick * 1000 / 30);
  }
  assert.equal(h.draws.filter(draw => draw.image === h.frame).length, 24);
});

test('decoded 60 fps images present independently of idle ticks and their playback timestamps', () => {
  const h = harness(360, 520, false, true);
  h.player.play('heart');
  h.emit('playing', 100);
  h.decode(220, .120);
  h.draws.length = 0;
  for (let index = 0; index < 24; index++) {
    h.decode(240 + index * 1000 / 60, .140 + index / 60);
    if (index % 2 === 0) h.player.render(241 + index * 1000 / 60);
  }
  assert.equal(h.video.currentTime, 0, 'unused playback clock intentionally stays unchanged');
  assert.equal(h.draws.filter(draw => draw.image === h.frame).length, 24);
  assert.equal(h.callbacks.size, 1);
  h.player.stop();
  assert.equal(h.callbacks.size, 0);
  assert.equal(h.video.src, undefined);
});

test('a stale decoded-frame callback cannot draw into a replacement action', () => {
  const h = harness(360, 520, false, true);
  h.player.play('heart');
  h.emit('playing', 100);
  h.player.play('wings');
  h.emit('playing', 200);
  const before = h.draws.length;
  h.cancelled[0](210, { mediaTime: .11 });
  assert.equal(h.draws.length, before);
  assert.equal(h.callbacks.size, 1);
  h.decode(220, .02);
  assert.equal(h.draws.length, before + 2);
  assert.equal(h.player.action, 'wings');
});

test('queued old media events do not cancel a new loading action', () => {
  const h = harness();
  h.player.play('heart');
  h.player.play('wings');
  h.emit('ended', 10);
  h.emit('error', 10);
  assert.equal(h.video.dataset.state, 'loading');
  assert.equal(h.player.action, 'wings');
  h.emit('playing', 100);
  h.emit('ended', 120);
  assert.equal(h.video.dataset.state, 'playing');
  h.video.error = { code: 3 };
  h.emit('error', 130);
  assert.equal(h.player.action, null);
});
