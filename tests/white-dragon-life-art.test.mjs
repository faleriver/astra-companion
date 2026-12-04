import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/renderer/src/utils/white-dragon-life-art.ts', import.meta.url), 'utf8');

function fixture() {
  const images = [];
  class Canvas {
    width = 720; height = 1040; clientWidth = 360; clientHeight = 520;
    dataset = {}; calls = []; globalAlpha = 1;
    getContext() { return this; }
    save() {} restore() {}
    setTransform(...args) { this.calls.push(['transform', ...args]); }
    clearRect(...args) { this.calls.push(['clear', ...args]); }
    drawImage(...args) { this.calls.push(['draw', ...args]); }
    getImageData() {
      const data = new Uint8ClampedArray(this.width * this.height * 4);
      for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
        const alpha = x > this.width * .2 && x < this.width * .8 && y > this.height * .2 && y < this.height * .8 ? 253 : 0;
        data[(y * this.width + x) * 4 + 3] = alpha;
      }
      return { data };
    }
  }
  class Image {
    naturalWidth = 1015; naturalHeight = 1550;
    onload = null; onerror = null; src = '';
    constructor() { images.push(this); }
    removeAttribute(name) { if (name === 'src') this.src = ''; }
    loaded() { this.onload?.(); }
  }
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Image, Uint8Array, URL, Number, setTimeout, clearTimeout,
    document: { baseURI: 'http://local.test/', createElement: () => new Canvas() } });
  const presentation = new Canvas(), live = new Canvas();
  return { ...exports, images, presentation, live,
    player: exports.createWhiteDragonLifeArt(presentation, live, true) };
}

test('candidate assets retain their exact raw bytes and PNG dimensions', () => {
  const { whiteDragonLifeArt: art } = fixture();
  for (const entry of Object.values(art)) {
    const file = readFileSync(new URL(`../src/renderer/public/astra-desktop-life/${entry.file}`, import.meta.url));
    assert.equal(file.subarray(1, 4).toString('ascii'), 'PNG');
    assert.equal(file.readUInt32BE(16), entry.width);
    assert.equal(file.readUInt32BE(20), entry.height);
    assert.equal(file[25], 6, 'real RGBA PNG');
    assert.equal(createHash('sha256').update(file).digest('hex'), entry.sha256);
    assert.notEqual(entry.review, 'PASS');
  }
});

test('one pending decode is idempotent, cancellable and isolated from a newer pose', async () => {
  const { player, images } = fixture();
  const first = player.show('window-seat');
  assert.equal(player.show('window-seat'), first);
  const staleLoad = images[0].onload;
  const next = player.show('lean');
  assert.equal(await first, false);
  assert.equal(images[0].src, '');
  staleLoad();
  assert.equal(player.active, null);
  images[1].loaded();
  assert.equal(await next, true);
  assert.equal(player.active, 'lean');
  assert.ok(player.status().retainedImages <= 2);
  player.dispose();
});

test('at most two decoded images are retained and cache hits avoid another decode', async () => {
  const { player, images } = fixture();
  for (const id of ['window-seat', 'lean', 'side-turn']) {
    const pending = player.show(id);
    images.at(-1).loaded();
    assert.equal(await pending, true);
    assert.ok(player.status().retainedImages <= 2);
  }
  assert.equal(await player.show('lean'), true);
  assert.equal(images.length, 3);
  assert.equal(images[0].src, '', 'least recently used image was released before the third decode');
  assert.ok(player.status().alphaBytes < 250000);
  player.dispose();
  assert.equal(player.status().retainedImages, 0);
  assert.ok(images.every(image => image.src === ''));
  assert.equal(await player.show('lean'), false);
});

test('manually registered head and contact anchors project to the exact CSS draw box', () => {
  const { projectWhiteDragonLifeArt: project, whiteDragonLifeArt: art } = fixture();
  const box = { left: 10, top: 20, width: 203, height: 310 };
  const result = project('lean', box);
  assert.equal(result.supportKind, 'elbow');
  assert.ok(Math.abs(result.support.x - (10 + art.lean.anchors.support[0] / 5)) < 1e-10);
  assert.ok(Math.abs(result.support.y - (20 + art.lean.anchors.support[1] / 5)) < 1e-10);
  assert.equal(result.head.x, 121);
  assert.equal(project('lean', { ...box, width: 0 }), null);
});

test('CSS hit coverage follows the drawn box and DPR, without touching the original drawing', async () => {
  const { player, images, presentation, live } = fixture();
  const pending = player.show('lean'); images[0].loaded(); await pending;
  assert.equal(player.draw(1, { box: { left: 80, top: 20, width: 200, height: 400 }, opacity: .5 }), true);
  assert.equal(player.hitAlpha(180, 220), 127);
  assert.equal(player.hitAlpha(81, 21), 0);
  assert.equal(player.hitAlpha(280, 220), 0);
  assert.equal(player.hitAlpha(NaN, 220), 0);
  assert.deepEqual(presentation.calls.filter(call => call[0] === 'draw').map(call => call[1]), [images[0]]);
  assert.equal(live.calls.length, 0);
  assert.equal(presentation.calls.some(call => call[0] === 'transform' && call[1] === 2 && call[4] === 2), true);
  assert.equal(player.status().independentFrames, 1);
  player.dispose();
});

test('speech and cancellation immediately release the unsupported head without a frontal face overlay', async () => {
  for (const options of [{ speaking: true }, { mouth: .001 }]) {
    const { player, images, live } = fixture();
    const pending = player.show('window-seat'); images[0].loaded(); await pending;
    player.draw(1);
    assert.equal(player.draw(1.01, options), false);
    assert.equal(player.active, null);
    assert.equal(player.hitAlpha(180, 260), 0);
    assert.equal(live.calls.length, 0);
    player.dispose();
  }
  const { player, images } = fixture();
  const pending = player.show('lean');
  player.clear();
  assert.equal(await pending, false);
  assert.equal(images[0].onload, null);
  player.dispose();
});

test('decode errors and unexpected dimensions cannot become a ready pose', async () => {
  for (const kind of ['error', 'dimensions']) {
    const { player, images } = fixture();
    const pending = player.show('lean');
    if (kind === 'error') images[0].onerror();
    else { images[0].naturalWidth = 100; images[0].loaded(); }
    assert.equal(await pending, false);
    assert.equal(player.ready, false);
    assert.equal(player.draw(0), false);
    assert.equal(player.status().retainedImages, 0);
    player.dispose();
  }
});

test('landscape sitting and back-view art load in their real dimensions without stretching the default fit', async () => {
  for (const id of ['sit', 'look-back']) {
    const { player, images, whiteDragonLifeArt: art } = fixture();
    const pending = player.show(id);
    images[0].naturalWidth = art[id].width;
    images[0].naturalHeight = art[id].height;
    images[0].loaded();
    assert.equal(await pending, true);
    assert.equal(player.draw(0, { reducedMotion: true }), true);
    const { box } = player.status();
    assert.ok(Math.abs(box.width / box.height - art[id].width / art[id].height) < 1e-10);
    assert.ok(box.left >= 7 && box.top >= 7);
    assert.ok(box.left + box.width <= 353 && box.top + box.height <= 513);
    player.dispose();
  }
});

test('curated 2K poses fit cleanly, breathe around their support anchor, and crossfade smoothly', async () => {
  const { player, images, presentation, whiteDragonLifeArt: art } = fixture();
  const pendingHeart = player.show('heart-pose');
  images[0].naturalWidth = art['heart-pose'].width;
  images[0].naturalHeight = art['heart-pose'].height;
  images[0].loaded();
  assert.equal(await pendingHeart, true);

  // Breathing transform must keep the support anchor fixed in backing pixels while scaling gently
  presentation.calls.length = 0;
  assert.equal(player.draw(1.05), true);
  const { box } = player.status();
  const [a, b, c, d, e, f] = presentation.calls.filter(call => call[0] === 'transform').at(-1).slice(1);
  const px = box.left + (art['heart-pose'].support[0] / art['heart-pose'].width) * box.width;
  const py = box.top + (art['heart-pose'].support[1] / art['heart-pose'].height) * box.height;
  assert.ok(Math.abs(a * px + c * py + e - px * 2) < 1e-9, 'support anchor x stays pinned');
  assert.ok(Math.abs(b * px + d * py + f - py * 2) < 1e-9, 'support anchor y stays pinned');
  assert.ok(Math.abs(d - 2) > .002 && Math.abs(d - 2) < .03, 'gentle breathing scale is active');

  // Switch directly to elegant-bow with crossfade: both cached images render during dissolve
  const pendingBow = player.show('elegant-bow');
  images[1].naturalWidth = art['elegant-bow'].width;
  images[1].naturalHeight = art['elegant-bow'].height;
  images[1].loaded();
  assert.equal(await pendingBow, true);
  assert.ok(player.status().retainedImages <= 2);

  presentation.calls.length = 0;
  assert.equal(player.draw(2.0, { crossfadeSeconds: .36 }), true);
  assert.equal(player.draw(2.18, { crossfadeSeconds: .36 }), true);
  const midDraws = presentation.calls.filter(call => call[0] === 'draw');
  assert.ok(midDraws.some(call => call[1] === images[0]) && midDraws.some(call => call[1] === images[1]),
    'pose-to-pose dissolve blends both cached poses simultaneously');

  presentation.calls.length = 0;
  assert.equal(player.draw(2.5, { crossfadeSeconds: .36 }), true);
  assert.deepEqual(presentation.calls.filter(call => call[0] === 'draw').map(call => call[1]), [images[1]]);
  player.dispose();
});
