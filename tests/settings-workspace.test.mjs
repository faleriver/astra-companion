import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    if (name in dependencies) return dependencies[name];
    throw new Error('Unexpected dependency: ' + name);
  }, ...globals });
  return exports;
}
const navigation = load('../src/renderer/src/components/astra/settings-navigation.ts');
const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: 'fragment' };
function collect(tree, predicate, values = []) {
  if (Array.isArray(tree)) { for (const node of tree) collect(node, predicate, values); return values; }
  if (!tree || typeof tree !== 'object') return values;
  if (predicate(tree)) values.push(tree);
  collect(tree.props?.children, predicate, values); return values;
}

function harness(open = false) {
  const effects = [], refs = [], writes = [], listeners = {}, chat = [], coreReads = [];
  let stateIndex = 0;
  class Element {
    isConnected = true;
    focus() { document.activeElement = this; }
    getClientRects() { return [{}]; }
    closest() { return null; }
  }
  const previous = new Element(), first = new Element(), last = new Element();
  const document = { activeElement: previous, querySelector: () => first };
  const dependencies = {
    react: {
      lazy() { return () => null; }, Suspense: 'suspense',
      useState(value) { const index = stateIndex++; return [index === 0 ? open : value, next => writes.push([index, next])]; },
      useRef(value) { const ref = { current: value }; refs.push(ref); return ref; },
      useEffect(callback) { effects.push(callback); }, useCallback(callback) { return callback; },
    },
    'react/jsx-runtime': jsx,
    'react-icons/fi': Object.fromEntries(['FiArrowLeft','FiX','FiSliders','FiUser','FiShield','FiCheckSquare','FiBook','FiClock','FiRefreshCw','FiCheckCircle','FiGlobe','FiImage'].map(name => [name, 'svg'])),
    '@/context/vad-context': { useVAD: () => ({ micOn: false }) },
    '@/context/mode-context': { useMode: () => ({ mode: 'pet', setMode() {}, setChatOpen: value => chat.push(value) }) },
    '@/services/websocket-service': { wsService: { getCurrentState: () => 'OPEN' } },
    './model-status': { default: () => null }, '@/utils/voice-output': {},
    '@/utils/generation-session': { generationSession: {} },
    './host-access-panel': { default: () => null }, './approval-panel': { default: () => null },
    '@/utils/companion-status': { companionStatus: { update() {} } }, './character-motion-settings': { default: () => null },
    './character-appearance-settings': { default: () => null }, './settings-navigation': navigation,
    '../search/web-search-panel': { default: () => null },
    './astra-panel.css': {}, '@/product.css': {}, './settings-workspace.css': {},
  };
  const component = load('../src/renderer/src/components/astra/astra-panel.tsx', dependencies, {
    window: { astra: { state: async () => {coreReads.push(true);return {ok:false};} }, addEventListener(name, callback) { listeners[name] = callback; }, removeEventListener(name) { delete listeners[name]; } },
    document, HTMLElement: Element, requestAnimationFrame(callback) { callback();return 1; }, cancelAnimationFrame() {},
  }).default;
  const tree = component();
  refs[0].current = { contains: value => value === first || value === last, querySelectorAll: () => [first, last] };
  refs[2].current = first;
  return { effects, refs, writes, listeners, chat, tree, document, previous, first, last, coreReads };
}

test('assistant destinations open the controlled settings view and removed memory tab is rejected', () => {
  const h = harness(); h.effects.find(effect => effect.toString().includes('const openAssistant'))();
  for (const [input, expected] of [['总览','总览'],['权限','权限'],['审批','审批'],['角色','角色'],['搜索','搜索'],['素材','素材'],['materials','素材']]) {
    h.writes.length = 0; h.listeners['astra-open-assistant']({ detail: { tab: input } });
    assert.deepEqual(h.writes, [[1, expected], [0, true]]); assert.equal(h.chat.at(-1), true);
  }
  assert.equal(navigation.resolveSettingsSection('记忆'), undefined);
  assert.equal(navigation.resolveSettingsSection('memory'), undefined);
  assert.equal(h.listeners['astra-open-memory'], undefined);
});

test('untrusted unknown destinations cannot select a fabricated page or prototype property', () => {
  for (const value of [undefined,null,{},'__proto__','constructor','root-shell','','记忆','memory']) assert.equal(navigation.resolveSettingsSection(value), undefined);
  const h = harness(); h.effects.find(effect => effect.toString().includes('const openAssistant'))();
  h.listeners['astra-open-assistant']({ detail: { tab: 'root-shell' } });
  assert.deepEqual(h.writes, [[0, true]]);
});

test('settings surface stays hidden when closed and never mounts the removed memory panel', () => {
  const h = harness();
  assert.equal(collect(h.tree, element => element.type === 'aside')[0].props.hidden, true);
  assert.equal(navigation.settingsSections.some(section => section.id === '记忆'), false);
});

test('settings Tab boundary cycles focus and Escape closes, then restores the original trigger', () => {
  const h = harness(true);
  const cleanup = h.effects.find(effect => effect.toString().includes('focusableSelector'))();
  assert.equal(h.document.activeElement, h.first);
  const event = values => ({ defaultPrevented: false, preventDefault() {this.defaultPrevented = true;}, stopPropagation() {}, ...values });
  h.document.activeElement = h.last; h.listeners.keydown(event({ key:'Tab', shiftKey:false }));
  assert.equal(h.document.activeElement, h.first);
  h.listeners.keydown(event({ key:'Tab', shiftKey:true })); assert.equal(h.document.activeElement, h.last);
  h.listeners.keydown(event({ key:'Escape' })); assert.deepEqual(h.writes.at(-1), [0, false]);
  cleanup(); assert.equal(h.document.activeElement, h.previous);
});

test('IME Escape remains with the composition session, and ordinary Escape still closes settings', () => {
  const h = harness(true);
  const cleanup = h.effects.find(effect => effect.toString().includes('focusableSelector'))();
  const event = values => ({ defaultPrevented: false, preventDefault() {this.defaultPrevented = true;}, stopPropagation() {}, key:'Escape', isComposing:false, keyCode:27, ...values });
  for (const values of [{isComposing:true}, {keyCode:229}]) {
    const composing = event(values); h.listeners.keydown(composing);
    assert.equal(composing.defaultPrevented, false);
    assert.equal(h.writes.length, 0);
  }
  const ordinary = event({}); h.listeners.keydown(ordinary);
  assert.equal(ordinary.defaultPrevented, true);
  assert.deepEqual(h.writes, [[0, false]]);
  cleanup();
});

test('refreshing settings while the conversation is online never disconnects the live conversation', async () => {
  const h = harness();
  const refresh = collect(h.tree, element => element.type === 'button' && element.props.title === '刷新本地服务状态')[0];
  assert.ok(refresh); refresh.props.onClick();
  assert.equal(h.coreReads.length, 1);
  await new Promise(resolve => setImmediate(resolve));
});
