import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, require: name => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  } });
  return exports;
}

const rig = load('../src/renderer/src/utils/white-dragon-rig.ts');
const mask = { width: 2, height: 2, alpha: new Uint8Array([0, 255, 255, 0]) };
const { hitStaticDragon, createStaticDragon } = load('../src/renderer/src/utils/white-dragon-fallback.ts', {
  './white-dragon-rig': rig,
  './white-dragon-renderer': {
    prepareDragonArtwork: () => ({ width: 100, height: 200 }),
    createDragonAlphaMask: () => mask,
  },
});

test('static character hit testing matches alpha, bounds, offsets and neutral proportions', () => {
  const layout = { left: 30, top: 40, width: 100, height: 200 };
  assert.equal(hitStaticDragon(mask, layout, 105, 90), true);
  assert.equal(hitStaticDragon(mask, layout, 55, 190), true);
  assert.equal(hitStaticDragon(mask, layout, 55, 90), false);
  assert.equal(hitStaticDragon(mask, layout, 105, 190), false);
  for (const [x, y] of [[29, 90], [130, 90], [105, 39], [105, 240], [NaN, 90]]) {
    assert.equal(hitStaticDragon(mask, layout, x, y), false);
  }
  assert.equal(hitStaticDragon(mask, null, 105, 90), false);
});

test('fallback raster uses only one CPU context, draws on resize and cannot hit after disposal', () => {
  const requests = [], draws = [];
  const context = { clearRect() {}, drawImage: (...args) => draws.push(args) };
  const canvas = { clientWidth: 400, clientHeight: 600,
    getContext: (...args) => { requests.push(args); return context; },
    getBoundingClientRect: () => ({ left: 100, top: 50 }),
  };
  const fallback = createStaticDragon(canvas, {});
  fallback.resize(true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '2d');
  assert.equal(requests[0][1].willReadFrequently, true);
  assert.equal(draws.length, 1);
  const [, left, top, width, height] = draws[0];
  assert.ok(Math.abs(width / height - .5) < 1e-10);
  assert.ok(600 - top - height >= 52);
  const x = 100 + left + width * .75, y = 50 + top + height * .25;
  assert.equal(fallback.hitTest(x, y), true);
  fallback.resize(false);
  assert.equal(requests.length, 1);
  assert.equal(draws.length, 2);
  fallback.dispose();
  fallback.resize(true);
  assert.equal(draws.length, 2);
  assert.equal(fallback.hitTest(x, y), false);
});

function fixture(initialVariant = 'classic') {
  const cells = [];
  let cursor = 0;
  let preference = { model: 'white-dragon', revision: 0 };
  let variant = initialVariant;
  const selections = [], notices = [], roaming = [], behaviors = [], appearances = [];
  const hooks = { ipc: 0, interrupt: 0, audio: 0, character: 0 };
  const modelInfo = {};
  const react = {
    memo: fn => fn,
    useRef: initial => {
      const i = cursor++;
      if (!(i in cells)) cells[i] = { current: initial };
      return cells[i];
    },
    useState: initial => {
      const i = cursor++;
      if (!(i in cells)) cells[i] = initial;
      return [cells[i], value => { cells[i] = typeof value === 'function' ? value(cells[i]) : value; }];
    },
    useEffect() {}, useCallback: fn => fn,
    useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
  };
  const noop = () => {};
  const dependencies = {
    react,
    'react/jsx-runtime': { jsx: (type, props, key) => ({ type, props, key }), jsxs: (type, props, key) => ({ type, props, key }) },
    '@/context/live2d-config-context': { useLive2DConfig: () => ({ modelInfo }) },
    '@/context/mode-context': { useMode: () => ({ mode: 'pet' }) },
    '@/context/ai-state-context': { useAiState: () => ({ aiState: 'idle' }), AiStateEnum: { IDLE: 'idle' } },
    '@/hooks/utils/use-ipc-handlers': { useIpcHandlers: () => hooks.ipc++ },
    '@/hooks/utils/use-interrupt': { useInterrupt: () => hooks.interrupt++ },
    '@/hooks/utils/use-audio-task': { useAudioTask: () => hooks.audio++ },
    '@/hooks/utils/use-force-ignore-mouse': { useForceIgnoreMouse: () => ({ forceIgnoreMouse: false }) },
    '@/hooks/canvas/use-live2d-model': { useLive2DModel: props => { appearances.push(props.appearance); return { isDragging: false, handlers: {} }; } },
    '@/hooks/canvas/use-live2d-resize': { useLive2DResize: () => ({ canvasRef: { current: null } }) },
    '@/hooks/canvas/use-live2d-expression': { useLive2DExpression: () => ({ resetExpression: noop }) },
    '@/hooks/canvas/use-character-behavior': { useCharacterBehavior: () => hooks.character++ },
    '@/hooks/canvas/use-white-dragon-behavior': { useWhiteDragonBehavior: enabled => behaviors.push(enabled) },
    '@/hooks/canvas/use-desktop-roaming': { useDesktopRoaming: enabled => roaming.push(enabled) },
    '@/utils/character-model': { characterModelPreferences: {
      getSnapshot: () => preference, subscribe: noop, setModel: value => selections.push(value),
    } },
    '@/utils/white-dragon-variant': { whiteDragonVariant: { getSnapshot: () => variant, subscribe: noop } },
    '@/components/ui/toaster': { toaster: { create: notice => notices.push(notice) } },
    './white-dragon-canvas': { default: 'animated-dragon' },
    './white-dragon-puppet-canvas': { default: 'layered-dragon' },
    './white-dragon-retake-canvas': { default: 'retake-dragon' },
    './white-dragon-fallback': { default: 'static-dragon' },
  };
  const { Live2D } = load('../src/renderer/src/components/canvas/live2d.tsx', dependencies);
  return { render: () => { cursor = 0; return Live2D({}); }, selections, notices, roaming, behaviors, appearances, hooks,
    variant: value => { variant = value; },
    select: model => { preference = { model, revision: preference.revision + 1 }; } };
}
function find(node, type) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === type) return node;
  for (const child of [node.props?.children].flat(Infinity)) {
    const result = find(child, type);
    if (result) return result;
  }
  return null;
}

test('retake runs its own clickable renderer without moving the desktop window', () => {
  const h = fixture('retake');
  const initial = h.render();
  const retake = find(initial, 'retake-dragon');
  assert.ok(retake);
  assert.equal(find(initial, 'layered-dragon'), null);
  retake.props.hitTestRef.current = (x, y) => x === 10 && y === 12;
  retake.props.onReady(true);
  assert.equal(h.render().props['data-character-renderer'], 'animated');
  assert.equal(h.appearances.at(-1).hitTest(10, 12), true);
  assert.equal(h.roaming.at(-1), false);
  retake.props.onReady(false);
  assert.ok(find(h.render(), 'static-dragon'));
});

test('coordinated uses the shared reconstruction canvas and can switch to legacy retake', () => {
  const h = fixture('coordinated');
  const current = find(h.render(), 'retake-dragon');
  assert.equal(current.props.coordinated, true);
  current.props.onReady(true);
  assert.equal(h.render().props['data-character-renderer'], 'animated');
  assert.equal(h.roaming.at(-1), false);
  h.variant('retake');
  const old = find(h.render(), 'retake-dragon');
  assert.equal(old.props.coordinated, false);
  assert.notEqual(old.key, current.key);
  current.props.onReady(false);
  old.props.onReady(true);
  assert.equal(h.render().props['data-character-renderer'], 'animated');
});

test('graphics failure keeps selected dragon, exposes clickable static fallback and suspends roaming', () => {
  const h = fixture();
  let tree = h.render();
  const onReady = find(tree, 'animated-dragon').props.onReady;
  onReady(true);
  tree = h.render();
  assert.equal(tree.props['data-character-renderer'], 'animated');
  assert.equal(h.roaming.at(-1), true);
  onReady(false);
  tree = h.render();
  assert.deepEqual(h.selections, []);
  assert.equal(tree.props['data-character-model'], 'white-dragon');
  assert.equal(tree.props['data-character-renderer'], 'static');
  assert.equal(find(tree, 'animated-dragon'), null);
  const fallback = find(tree, 'static-dragon');
  assert.ok(fallback);
  fallback.props.hitTestRef.current = (x, y) => x === 20 && y === 30;
  assert.equal(h.appearances.at(-1).hitTest(20, 30), true);
  assert.equal(h.appearances.at(-1).hitTest(0, 0), false);
  assert.equal(find(tree, 'canvas').props.style.opacity, 0);
  assert.equal(h.roaming.at(-1), false);
  assert.equal(h.behaviors.at(-1), false);
  assert.equal(h.notices.length, 1);
  assert.equal(find(h.render(), 'animated-dragon'), null, 'Re-renders must not automatically retry GL');
});

test('only manual retry remounts dragon and stale attempt callbacks cannot cancel recovery', () => {
  const h = fixture();
  let tree = h.render();
  const original = find(tree, 'animated-dragon');
  original.props.onReady(false);
  tree = h.render();
  find(tree, 'static-dragon').props.onRetry();
  tree = h.render();
  const retry = find(tree, 'animated-dragon');
  assert.notEqual(retry.key, original.key);
  assert.equal(find(tree, 'static-dragon'), null);
  assert.equal(tree.props['data-character-renderer'], 'loading');
  original.props.onReady(false);
  assert.equal(find(h.render(), 'static-dragon'), null);
  retry.props.onReady(true);
  assert.equal(h.render().props['data-character-renderer'], 'animated');
  assert.deepEqual(h.selections, []);
});

test('late failure from an old selected character cannot override explicit user selection', () => {
  const h = fixture();
  const old = find(h.render(), 'animated-dragon');
  h.select('mao');
  h.render();
  old.props.onReady(false);
  const tree = h.render();
  assert.equal(tree.props['data-character-model'], 'mao');
  assert.equal(find(tree, 'static-dragon'), null);
  assert.deepEqual(h.selections, []);
  assert.equal(h.notices.length, 0);
});

test('each variant starts loading and cannot borrow the previous renderer readiness before effects run', () => {
  const h = fixture();
  const classic = find(h.render(), 'animated-dragon'); classic.props.onReady(true);
  assert.equal(h.render().props['data-character-renderer'], 'animated');
  h.variant('detailed');
  const switched = h.render();
  assert.equal(switched.props['data-character-variant'], 'detailed');
  assert.equal(switched.props['data-character-renderer'], 'loading');
  assert.equal(find(switched, 'animated-dragon'), null);
  assert.equal(h.roaming.at(-1), false); assert.equal(h.behaviors.at(-1), false);
  const detailed = find(switched, 'layered-dragon'); assert.ok(detailed);
  assert.notEqual(detailed.key, classic.key);
  assert.equal(detailed.props.motionRef, classic.props.motionRef);
  assert.equal(detailed.props.hitTestRef, classic.props.hitTestRef);
  detailed.props.onReady(true);
  assert.equal(h.render().props['data-character-renderer'], 'animated');
  assert.equal(h.roaming.at(-1), true);
  assert.deepEqual(h.selections, []);
});

test('returning to classic creates a fresh attempt and rejects callbacks from both discarded variants', () => {
  const h = fixture();
  const firstClassic = find(h.render(), 'animated-dragon'); firstClassic.props.onReady(true); h.render();
  h.variant('detailed'); const detailed = find(h.render(), 'layered-dragon'); detailed.props.onReady(true); h.render();
  h.variant('classic'); const next = h.render(), secondClassic = find(next, 'animated-dragon');
  assert.notEqual(secondClassic.key, firstClassic.key);
  assert.equal(next.props['data-character-renderer'], 'loading');
  firstClassic.props.onReady(true); detailed.props.onReady(true);
  assert.equal(h.render().props['data-character-renderer'], 'loading');
  firstClassic.props.onReady(false); detailed.props.onReady(false);
  assert.equal(h.render().props['data-character-renderer'], 'loading'); assert.equal(h.notices.length, 0);
  secondClassic.props.onReady(true); assert.equal(h.render().props['data-character-renderer'], 'animated');
  secondClassic.props.onReady(false); assert.equal(h.render().props['data-character-renderer'], 'static');
  assert.equal(h.notices.length, 1);
});

test('variant changes reject an old callback even before the subscribed component renders', () => {
  const h = fixture(); const classic = find(h.render(), 'animated-dragon');
  h.variant('detailed'); classic.props.onReady(false);
  assert.equal(h.notices.length, 0);
  const detailed = find(h.render(), 'layered-dragon'); assert.ok(detailed);
  detailed.props.onReady(false); const fallback = find(h.render(), 'static-dragon');
  h.variant('classic'); fallback.props.onRetry();
  const changed = h.render();
  assert.equal(changed.props['data-character-variant'], 'classic');
  assert.equal(changed.props['data-character-renderer'], 'loading');
  assert.equal(h.notices.length, 1); assert.deepEqual(h.selections, []);
});

test('detailed failure retains the dragon, click/chat/audio hooks and explicit variant through manual retry', () => {
  const h = fixture('detailed');
  let tree = h.render(); const detailed = find(tree, 'layered-dragon'); assert.ok(detailed);
  const appearance = h.appearances.at(-1); const motion = detailed.props.motionRef;
  motion.current = { tap() {} };
  detailed.props.onReady(true); h.render(); detailed.props.onReady(false); tree = h.render();
  assert.equal(tree.props['data-character-model'], 'white-dragon');
  assert.equal(tree.props['data-character-variant'], 'detailed');
  assert.equal(tree.props['data-character-renderer'], 'static');
  assert.equal(find(tree, 'animated-dragon'), null); assert.equal(find(tree, 'layered-dragon'), null);
  assert.equal(h.appearances.at(-1), appearance);
  const fallback = find(tree, 'static-dragon');
  fallback.props.hitTestRef.current = (x, y) => x === 5 && y === 6;
  assert.equal(appearance.hitTest(5, 6), true);
  for (const count of Object.values(h.hooks)) assert.equal(count, 3, 'hooks stay in the same mounted Live2D owner');
  assert.equal(h.roaming.at(-1), false); assert.equal(h.behaviors.at(-1), false);
  fallback.props.onRetry(); tree = h.render();
  const retry = find(tree, 'layered-dragon'); assert.ok(retry); assert.notEqual(retry.key, detailed.key);
  assert.equal(retry.props.motionRef, motion); assert.equal(retry.props.hitTestRef, detailed.props.hitTestRef);
  detailed.props.onReady(false); assert.equal(h.render().props['data-character-renderer'], 'loading');
  retry.props.onReady(true); assert.equal(h.render().props['data-character-renderer'], 'animated');
  assert.deepEqual(h.selections, []); assert.equal(h.notices.length, 1);
});

test('failure is terminal within one attempt, and switching variants is an explicit new attempt', () => {
  const h = fixture('detailed'); const detailed = find(h.render(), 'layered-dragon');
  detailed.props.onReady(false); detailed.props.onReady(false); detailed.props.onReady(true);
  assert.equal(h.render().props['data-character-renderer'], 'static'); assert.equal(h.notices.length, 1);
  h.variant('classic'); let tree = h.render();
  assert.equal(tree.props['data-character-renderer'], 'loading');
  assert.equal(find(tree, 'static-dragon'), null);
  const classic = find(tree, 'animated-dragon'); classic.props.onReady(true);
  tree = h.render(); assert.equal(tree.props['data-character-renderer'], 'animated');
  detailed.props.onReady(false); assert.equal(h.render().props['data-character-renderer'], 'animated');
  assert.equal(h.notices.length, 1); assert.deepEqual(h.selections, []);
});
