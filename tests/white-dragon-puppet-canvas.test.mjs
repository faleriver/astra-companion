import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compiled = new Map();
function code(file) {
  if (!compiled.has(file)) compiled.set(file, ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText);
  return compiled.get(file);
}
const near = (a, b, epsilon = 1e-7) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`);
const settle = async () => { for (let n = 0; n < 5; n++) await Promise.resolve(); };
const route = (runId = 1) => ({ runId, moving: true, direction: 'left', durationMs: 10000,
  elapsedMs: 0, distancePx: 700, progress: 0 });

/** Exercises the actual component hooks, motion controller and puppet sampler.
 * Only image loading, the renderer and DOM scheduling are CPU fakes. */
function fixture(options = {}) {
  const events = [], samples = [], poses = [], draws = [], cells = [], raf = new Map(), listeners = new Map();
  const hitTestRef = options.hitTestRef ?? { current: null }, motionRef = options.motionRef ?? { current: null };
  const canvas = { clientWidth: options.width ?? 450, clientHeight: options.height ?? 700,
    dataset: {}, style: {}, getBoundingClientRect: () => ({ left: 100, top: 50,
      right: 100 + canvas.clientWidth, bottom: 50 + canvas.clientHeight }) };
  let resolveAssets, rejectAssets, callback = value => events.push(['ready', value]);
  const assetPromise = new Promise((resolve, reject) => { resolveAssets = resolve; rejectAssets = reject; });
  let cursor = 0, cleanup, effect, mounted = true, now = 0, nextRaf = 0, currentMode = 'pet', rms = 0;
  let rendererOptions, rendererCount = 0, disposeCount = 0, stopCount = 0, resetCount = 0;
  let observeCount = 0, disconnectCount = 0, resizeCallback, drawFailure = false;
  const document = { visibilityState: 'visible', baseURI: 'http://isolated.invalid/',
    addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); } };
  const window = { devicePixelRatio: 1, getLive2DManager: () => ({ getModel: () => ({ _wavFileHandler: { getRms: () => rms } }) }) };
  const runtimeModules = new Map();
  function loadUtility(name) {
    if (runtimeModules.has(name)) return runtimeModules.get(name);
    const exports = {}; runtimeModules.set(name, exports);
    vm.runInNewContext(code(`../src/renderer/src/utils/${name}.ts`), { exports,
      require: dependency => loadUtility(dependency.replace(/^\.\//, '')) });
    return exports;
  }
  const controller = {};
  vm.runInNewContext(code('../src/renderer/WebSDK/src/companionmotion.ts'), { exports: controller });
  const realMotion = loadUtility('white-dragon-puppet-motion');
  const dependencies = {
    react: {
      useRef(initial) { const at = cursor++; if (!cells[at]) cells[at] = { current: initial }; return cells[at]; },
      useEffect(fn) { if (!effect) effect = fn; },
    },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    '@cubismsdksamples/companionmotion': controller,
    '@/context/mode-context': { useMode: () => ({ mode: currentMode }) },
    '@/utils/white-dragon-rig': loadUtility('white-dragon-rig'),
    '@/utils/white-dragon-puppet-motion': { ...realMotion, createDragonPuppetMotion: () => {
      const instance = realMotion.createDragonPuppetMotion();
      return { sample(frame) { samples.push(frame); const pose = instance.sample(frame); poses.push(pose); return pose; },
        reset() { resetCount++; instance.reset(); } };
    } },
    '@/utils/white-dragon-puppet': {
      preloadWhiteDragonPuppetAssets: () => assetPromise,
      sampleWhiteDragonPuppetPlacements: (_assets, pose) => [{ part: 'original-head', positions: pose.bones.head.matrix }],
    },
    '@/utils/white-dragon-puppet-renderer': { createWhiteDragonPuppetRenderer(_canvas, parts, factoryOptions) {
      rendererCount++; rendererOptions = factoryOptions; events.push(['renderer', parts.length]);
      const renderer = { lost: false, draw(placements, viewport) {
        if (drawFailure) throw new Error('test draw failure');
        draws.push({ placements, viewport }); events.push(['draw']);
      }, hitTest(x, y) { return x === 25 && y === 45; }, dispose() { disposeCount++; } };
      if (options.lossDuringCreate) factoryOptions.onContextLost();
      return renderer;
    } },
    '@/utils/desktop-roaming': { desktopRoaming: { stop() { stopCount++; } } },
  };
  const exports = {};
  vm.runInNewContext(code('../src/renderer/src/components/canvas/white-dragon-puppet-canvas.tsx'), {
    exports, require(name) { assert.ok(name in dependencies, `Unexpected runtime dependency: ${name}`); return dependencies[name]; },
    document, window, console: { warn: (...args) => events.push(['warning', args[0]]) },
    requestAnimationFrame(fn) { const id = ++nextRaf; raf.set(id, fn); return id; },
    cancelAnimationFrame(id) { raf.delete(id); },
    ResizeObserver: class { constructor(fn) { resizeCallback = fn; } observe() { observeCount++; } disconnect() { disconnectCount++; } },
  });
  const render = () => { cursor = 0; const tree = exports.default({ onReady: callback, hitTestRef, motionRef }); tree.props.ref.current = canvas; return tree; };
  const tree = render(); cleanup = effect();
  const tick = (milliseconds = 1000 / 60) => {
    now += milliseconds;
    const batch = [...raf]; raf.clear();
    for (const [, fn] of batch) fn(now);
  };
  return { tree, events, samples, poses, draws, raf, hitTestRef, motionRef, canvas, window, document,
    runtime: controller.companionMotionRuntime,
    get now() { return now; }, get rendererCount() { return rendererCount; }, get disposeCount() { return disposeCount; },
    get stopCount() { return stopCount; }, get resetCount() { return resetCount; }, get observeCount() { return observeCount; },
    get disconnectCount() { return disconnectCount; }, get listenerCount() { return [...listeners.values()].reduce((n, list) => n + list.size, 0); },
    tick, step(count = 1) { for (let n = 0; n < count; n++) tick(); },
    async loaded() { resolveAssets({ parts: [{ id: 'original-head' }] }); await settle(); },
    async rejected() { rejectAssets(new Error('test missing atlas')); await settle(); },
    mode(value) { currentMode = value; render(); },
    readyCallback(fn) { callback = fn; render(); },
    resize(width, height) { canvas.clientWidth = width; canvas.clientHeight = height; resizeCallback(); },
    visible(value) { document.visibilityState = value ? 'visible' : 'hidden'; for (const fn of [...(listeners.get('visibilitychange') ?? [])]) fn(); },
    rms(value) { rms = value; }, failDraw() { drawFailure = true; }, loseContext() { rendererOptions.onContextLost(); },
    unmount() { if (mounted) { mounted = false; cleanup(); } },
  };
}

test('one canvas becomes ready only after its first complete draw and owns exact hit-test/ref cleanup', async () => {
  const h = fixture();
  assert.equal(h.tree.type, 'canvas'); assert.equal(h.raf.size, 0); assert.equal(h.motionRef.current, null);
  await h.loaded();
  assert.equal(h.rendererCount, 1); assert.equal(h.raf.size, 1); assert.ok(h.motionRef.current);
  assert.equal(h.events.some(event => event[0] === 'ready'), false);
  assert.equal(h.hitTestRef.current(125, 95), false);
  const updated = []; h.readyCallback(value => updated.push(value)); h.step();
  assert.deepEqual(updated, [true]); assert.equal(h.draws.length, 1); assert.equal(h.rendererCount, 1);
  assert.equal(h.hitTestRef.current(125, 95), true);
  for (const [x, y] of [[99, 95], [125, 49], [550, 95], [125, 750], [NaN, 95]]) assert.equal(h.hitTestRef.current(x, y), false);
  h.step(20); assert.equal(h.raf.size, 1); assert.deepEqual(updated, [true]);
  const savedPort = h.motionRef.current; h.unmount();
  assert.equal(h.raf.size, 0); assert.equal(h.listenerCount, 0); assert.equal(h.disposeCount, 1);
  assert.equal(h.disconnectCount, 1); assert.equal(h.hitTestRef.current, null); assert.equal(h.motionRef.current, null);
  assert.equal(savedPort.playEffect({ gesture: 'wave' }), false);
});

test('late asset completion or rejection after unmount cannot allocate a renderer or call ready', async () => {
  for (const rejected of [false, true]) {
    const h = fixture(); h.unmount();
    if (rejected) await h.rejected(); else await h.loaded();
    assert.equal(h.rendererCount, 0); assert.equal(h.raf.size, 0); assert.equal(h.listenerCount, 0);
    assert.equal(h.events.some(event => event[0] === 'ready'), false);
  }
});

test('load, first-draw and context-loss failures each signal static fallback once without GL retry', async () => {
  for (const failure of ['load', 'first-draw', 'context', 'during-create']) {
    const h = fixture({ lossDuringCreate: failure === 'during-create' });
    if (failure === 'load') await h.rejected();
    else {
      await h.loaded();
      if (failure === 'first-draw') h.failDraw();
      h.step();
      if (failure === 'context') { h.loseContext(); h.loseContext(); }
    }
    assert.deepEqual(h.events.filter(event => event[0] === 'ready').map(event => event[1]), failure === 'context' ? [true, false] : [false]);
    assert.equal(h.raf.size, 0); assert.equal(h.listenerCount, 0); assert.equal(h.motionRef.current, null); assert.equal(h.hitTestRef.current, null);
    assert.equal(h.disposeCount, failure === 'load' ? 0 : 1);
    h.visible(false); h.visible(true); h.resize(500, 800); h.step(5);
    assert.equal(h.raf.size, 0); assert.equal(h.rendererCount, failure === 'load' ? 0 : 1);
    h.unmount(); assert.equal(h.disposeCount, failure === 'load' ? 0 : 1);
  }
});

test('emotion, blinking and real audio mouth remain live during fold and native walking', async () => {
  const h = fixture(); await h.loaded(); h.step();
  const port = h.motionRef.current;
  assert.equal(port.playEffect({ choreography: 'armsfold', emotion: 'shy' }), true);
  h.runtime.update({ activity: 'speaking' }); h.rms(.12); h.step(120);
  assert.equal(h.canvas.dataset.action, 'armsfold'); assert.ok(h.draws.at(-1).viewport.face.mouth > .5);
  assert.ok(h.draws.at(-1).viewport.face.blush > 0);
  h.runtime.update({ activity: 'idle' });
  assert.equal(port.startTravel(route(), h.now), true);
  h.runtime.update({ activity: 'speaking' });
  assert.equal(port.playEffect({ emotion: 'happy' }), true); h.step(165);
  assert.equal(h.canvas.dataset.action, 'walk'); assert.ok(h.samples.at(-1).walk);
  assert.ok(h.draws.some(draw => draw.viewport.face.leftBlink > .9));
  assert.ok(h.draws.at(-1).viewport.face.mouth > .5); assert.equal(h.stopCount, 0);
  h.rms(0); h.step(30); assert.ok(h.draws.at(-1).viewport.face.mouth < .001);
  h.unmount();
});

test('native travel uses canonical conversion once, rejects stale routes and never adds a second window translation', async () => {
  const h = fixture(); await h.loaded(); h.step(); const port = h.motionRef.current;
  const state = { ...route(4), elapsedMs: 150 };
  const receivedAt = h.now;
  assert.equal(port.startTravel(state, receivedAt), true); h.step();
  near(h.samples.at(-1).walk.distance, 700 * 1379 / h.draws.at(-1).viewport.layout.height);
  near(h.samples.at(-1).walk.elapsed, (150 + h.now - receivedAt) / 1000);
  assert.equal(h.samples.at(-1).walk.direction, -1);
  assert.equal(port.startTravel({ ...state, elapsedMs: 9000 }, h.now), true); h.step();
  near(h.samples.at(-1).walk.elapsed, (150 + h.now - receivedAt) / 1000);
  for (const bad of [{ ...state, runId: 3 }, { ...route(5), distancePx: NaN }, { ...route(5), moving: false },
    { ...route(5), direction: 'diagonal' }, { ...route(5), durationMs: 0 }]) assert.equal(port.startTravel(bad, h.now), false);
  port.stopTravel(); port.stopTravel(); assert.equal(h.stopCount, 1); h.step(); assert.equal(h.samples.at(-1).walk, undefined);
  assert.equal(port.startTravel(state, h.now), false);
  assert.equal(h.tree.props.style.transform, undefined); assert.equal(h.canvas.style.transform, undefined);
  h.unmount();
});

test('cue clearing and runtime cancellation retain spring state while stopping native travel', async () => {
  const h = fixture(); await h.loaded(); h.step(); const port = h.motionRef.current;
  port.playEffect({ choreography: 'armsfold' }); h.step(120);
  const before = h.poses.at(-1).bones.rightHand.start;
  port.clearEffect(); h.step();
  const after = h.poses.at(-1).bones.rightHand.start;
  assert.ok(Math.hypot(after[0] - before[0], after[1] - before[1]) < 8);
  assert.ok(Math.hypot(after[0] - 611, after[1] - 625) > 80);
  assert.equal(h.resetCount, 0);
  assert.equal(port.startTravel(route(), h.now), true);
  h.runtime.preview('greet'); h.runtime.cancel(); h.step();
  assert.equal(h.samples.at(-1).cue, undefined); assert.equal(h.samples.at(-1).walk, undefined);
  assert.equal(h.stopCount, 1); assert.equal(h.resetCount, 0); h.unmount();
});

test('a completed native route settles without an extra stop call, while a user tap interrupts immediately', async () => {
  const h = fixture(); await h.loaded(); h.step(); const port = h.motionRef.current;
  const state = { ...route(), durationMs: 500, distancePx: 20 };
  assert.equal(port.startTravel(state, h.now), true); h.step(40);
  assert.equal(h.stopCount, 0); assert.equal(h.samples.at(-1).walk, undefined);
  assert.equal(port.startTravel(state, h.now), false, 'completion must reject a late duplicate start');
  assert.equal(port.startTravel(route(2), h.now), true); h.step();
  port.tap(); h.step(); assert.equal(h.stopCount, 1);
  assert.equal(h.samples.at(-1).walk, undefined); assert.equal(h.samples.at(-1).cue.gesture, 'bow');
  h.unmount();
});

test('hide, drag, restrictive profiles, resize and leaving pet mode stop movement with no RAF leak', async () => {
  for (const interrupt of ['hide', 'drag', 'quiet', 'work', 'off', 'reduced', 'resize', 'mode']) {
    const h = fixture(); await h.loaded(); h.step(); const port = h.motionRef.current;
    assert.equal(port.startTravel(route(), h.now), true); h.step();
    if (interrupt === 'hide') h.visible(false);
    else if (interrupt === 'drag') port.interact(true);
    else if (interrupt === 'resize') h.resize(460, 750);
    else if (interrupt === 'mode') h.mode('chat');
    else h.runtime.update(interrupt === 'work' ? { focus: 'work' } : interrupt === 'reduced'
      ? { reducedMotion: true } : { mode: interrupt });
    h.tick(80);
    assert.equal(h.stopCount, 1, interrupt);
    assert.ok(h.raf.size <= 1);
    if (interrupt === 'hide') {
      assert.equal(h.raf.size, 0); const draws = h.draws.length; h.step(60); assert.equal(h.draws.length, draws);
      assert.equal(port.playEffect({ gesture: 'wave' }), false);
      h.visible(true); assert.equal(h.raf.size, 1); h.step(); assert.ok(h.samples.at(-1).dt <= 1 / 30);
    }
    h.unmount(); assert.equal(h.raf.size, 0); assert.equal(h.listenerCount, 0);
  }
});

test('profile gesture previews, pointer and tap keep the old port contract', async () => {
  const h = fixture(); await h.loaded(); h.step();
  const expected = { greet: 'wave', nod: 'bow', curious: 'listen', 'look-around': 'lookaround' };
  for (const [preview, gesture] of Object.entries(expected)) {
    h.step(90); h.runtime.preview(preview); h.step(); assert.equal(h.samples.at(-1).cue.gesture, gesture);
  }
  h.step(90); h.motionRef.current.tap(); h.step(); assert.equal(h.samples.at(-1).cue.gesture, 'bow');
  h.motionRef.current.point(1, -.5); h.step(50);
  assert.ok(h.poses.at(-1).face.gazeX > .1);
  h.motionRef.current.leave(); h.step(90); assert.ok(Math.abs(h.poses.at(-1).face.gazeX) < .05);
  h.runtime.update({ mode: 'quiet' }); h.tick(50);
  assert.equal(h.motionRef.current.playEffect({ choreography: 'armsfold' }), true); h.tick(50);
  assert.equal(h.samples.at(-1).cue.choreography, undefined); assert.equal(h.samples.at(-1).cue.emotion, 'proud');
  h.runtime.update({ reducedMotion: true }); h.tick(50);
  assert.equal(h.motionRef.current.playEffect({ gesture: 'wave' }), false); h.unmount();
});

test('zero-size mount waits for layout and old cleanup cannot erase replacement refs', async () => {
  const h = fixture({ width: 0, height: 0 }); await h.loaded();
  assert.equal(h.raf.size, 0); assert.equal(h.events.some(event => event[0] === 'ready'), false);
  h.resize(450, 700); h.resize(450, 700); assert.equal(h.raf.size, 1); h.step();
  const replacementHit = () => true, replacementPort = {};
  h.hitTestRef.current = replacementHit; h.motionRef.current = replacementPort;
  h.unmount(); assert.equal(h.hitTestRef.current, replacementHit); assert.equal(h.motionRef.current, replacementPort);
});
