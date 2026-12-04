import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { ...globals, exports, require: name => {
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
  './white-dragon-original-face': { createOriginalDragonFace: () => { throw new Error('static test must not prepare face'); } },
  './white-dragon-render-quality': load('../src/renderer/src/utils/white-dragon-render-quality.ts'),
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

test('the original uses one CPU context, draws on viewport change and cannot hit after disposal', () => {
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
  fallback.resize(true);
  assert.equal(draws.length, 1);
  fallback.resize(true, 2);
  assert.equal(canvas.width, 800);
  assert.equal(canvas.height, 1200);
  assert.equal(draws.length, 2);
  assert.equal(fallback.hitTest(x, y), true);
  fallback.resize(false, 2);
  assert.equal(requests.length, 1);
  assert.equal(draws.length, 3);
  fallback.dispose();
  fallback.resize(true);
  assert.equal(draws.length, 3);
  assert.equal(fallback.hitTest(x, y), false);
});

function renderCharacter(model, mode, manifest = null, fallback = false) {
  const jsx = (type, props) => ({ type, props });
  const hooks = [];
  const noop = () => {};
  let appearance;
  let passedModelInfo = 'unset';
  const { Live2D } = load('../src/renderer/src/components/canvas/live2d.tsx', {
    react: { memo: fn => fn, useRef: initial => ({ current: initial }), useEffect: noop,
      useMemo: fn => fn(), useState: initial => [initial, noop],
      useSyncExternalStore: (_subscribe, snapshot) => snapshot() },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/context/live2d-config-context': { useLive2DConfig: () => ({ modelInfo: { name: 'astra_2d', url: '' } }) },
    '@/context/mode-context': { useMode: () => ({ mode }) },
    '@/context/ai-state-context': { useAiState: () => ({ aiState: 'idle' }), AiStateEnum: { IDLE: 'idle' } },
    '@/hooks/utils/use-ipc-handlers': { useIpcHandlers: () => hooks.push('ipc') },
    '@/hooks/utils/use-interrupt': { useInterrupt: () => hooks.push('stop') },
    '@/hooks/utils/use-audio-task': { useAudioTask: () => hooks.push('audio') },
    '@/hooks/utils/use-force-ignore-mouse': { useForceIgnoreMouse: () => ({ forceIgnoreMouse: false }) },
    '@/hooks/canvas/use-live2d-model': { useLive2DModel: props => {
      appearance = props.appearance; passedModelInfo = props.modelInfo; return { isDragging: false, handlers: {} };
    } },
    '@/hooks/canvas/use-live2d-resize': { useLive2DResize: () => ({ canvasRef: { current: null } }) },
    '@/hooks/canvas/use-live2d-expression': { useLive2DExpression: () => ({ resetExpression: noop }) },
    '@/hooks/canvas/use-character-behavior': { useCharacterBehavior: () => hooks.push('behavior') },
    '@/utils/character-model': { characterModelPreferences: { subscribe: noop, getSnapshot: () => ({ model }) } },
    '@/utils/companion-2d-profiles': { isCompanion2DModel: value => value === 'grok' || value === 'gemini' },
    '@/utils/white-dragon-variant': { whiteDragonVariant: 'original' },
    '@/utils/astra-cubism-release': { approvedAstraCubism: manifest,
      astraCubismPreference: { subscribe: noop, getSnapshot: () => fallback } },
    '@/utils/white-dragon-cubism-adapter': {},
    './white-dragon-original': { default: 'original-image' },
    './companion-character-2d': { default: 'companion-2d-image' },
  }, { URL, document: { baseURI: 'file:///app/out/renderer/index.html' } });
  return { tree: Live2D({}), getAppearance: () => appearance, getModelInfo: () => passedModelInfo, hooks };
}

test('the formal White Dragon route only mounts the original and keeps chat, stop and audio in both window modes', () => {
  for (const mode of ['pet', 'window']) {
    const fixture = renderCharacter('white-dragon', mode);
    assert.equal(fixture.tree.props['data-character-variant'], 'original');
    const [hiddenCubism, original] = fixture.tree.props.children;
    assert.equal(hiddenCubism.props.style.opacity, 0);
    assert.equal(original.type, 'original-image');
    original.props.hitTestRef.current = (x, y) => x === 20 && y === 30;
    assert.equal(fixture.getAppearance().hitTest(20, 30), true);
    assert.equal(fixture.getAppearance().hitTest(10, 30), false);
    assert.deepEqual(fixture.hooks, ['ipc', 'stop', 'audio', 'behavior']);
  }
});

test('a verified export retains the original until its first draw, and selecting fallback skips the candidate', () => {
  const manifest = { model: 'Astra.model3.json' };
  const children = renderCharacter('white-dragon', 'pet', manifest).tree.props.children;
  assert.equal(children[0].props['data-astra-cubism-candidate'], 'true');
  assert.equal(children[0].props.style.opacity, 0);
  assert.equal(children[1].props.still, true);
  const reverted = renderCharacter('white-dragon', 'pet', manifest, true).tree.props.children;
  assert.equal(reverted[0].props['data-astra-cubism-candidate'], undefined);
  assert.equal(reverted[1].props.still, false);
});

test('Grok and Gemini mount the universal 2D performance renderer with full hitTest and zero Live2D fetch', () => {
  for (const model of ['grok', 'gemini']) {
    const fixture = renderCharacter(model, 'pet');
    assert.equal(fixture.tree.props['data-character-model'], model);
    assert.equal(fixture.tree.props['data-character-renderer'], 'companion-2d');
    assert.equal(fixture.getModelInfo(), undefined);
    const [hiddenCubism, dragon, companion2D] = fixture.tree.props.children;
    assert.equal(hiddenCubism.props.style.opacity, 0);
    assert.equal(dragon, false);
    assert.equal(companion2D.type, 'companion-2d-image');
    assert.equal(companion2D.props.model, model);
    companion2D.props.hitTestRef.current = (x, y) => x === 42 && y === 84;
    assert.equal(fixture.getAppearance().hitTest(42, 84), true);
    assert.equal(fixture.getAppearance().hitTest(1, 2), false);
    assert.deepEqual(fixture.hooks, ['ipc', 'stop', 'audio', 'behavior']);
  }
});
