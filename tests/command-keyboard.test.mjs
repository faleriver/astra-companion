import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies = {}) {
  const exports = {};
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name];
  } });
  return exports;
}
const keyboard = load('../src/renderer/src/utils/command-keyboard.ts');

test('IME composition and both 229 compatibility paths leave Enter and arrows entirely to the input method', () => {
  for (const key of ['Enter', 'ArrowDown', 'ArrowUp']) {
    for (const [patch, composing] of [[{}, true], [{ nativeEvent: { isComposing: true } }, false], [{ keyCode: 229 }, false], [{ nativeEvent: { keyCode: 229 } }, false]]) {
      assert.equal(keyboard.commandKeyAction({ key, ...patch }, composing, 1, 4).kind, 'none');
    }
  }
});
test('selection clamps after result changes, wraps arrows and never chooses from an empty list', () => {
  assert.equal(keyboard.clampCommandIndex(8, 2), 1);
  assert.equal(keyboard.clampCommandIndex(-1, 3), 0);
  assert.equal(keyboard.clampCommandIndex(0, 0), -1);
  assert.equal(keyboard.commandKeyAction({ key: 'ArrowUp' }, false, 0, 3).index, 2);
  assert.equal(keyboard.commandKeyAction({ key: 'ArrowDown' }, false, 2, 3).index, 0);
  const choose = keyboard.commandKeyAction({ key: 'Enter' }, false, 8, 2);
  assert.equal(choose.kind, 'choose'); assert.equal(choose.index, 1);
  for (const key of ['Enter', 'ArrowDown', 'ArrowUp']) assert.equal(keyboard.commandKeyAction({ key }, false, 4, 0).kind, 'none');
});
test('selected options scroll only the result viewport by the nearest necessary distance', () => {
  const list = { scrollTop: 100, clientHeight: 180, clientTop: 1, getBoundingClientRect: () => ({ top: 50 }) };
  keyboard.keepCommandVisible(list, { getBoundingClientRect: () => ({ top: 220, bottom: 260 }) });
  assert.equal(list.scrollTop, 129);
  keyboard.keepCommandVisible(list, { getBoundingClientRect: () => ({ top: 31, bottom: 70 }) });
  assert.equal(list.scrollTop, 109);
  keyboard.keepCommandVisible(list, { getBoundingClientRect: () => ({ top: 80, bottom: 120 }) });
  assert.equal(list.scrollTop, 109);
  list.clientHeight = 0;
  keyboard.keepCommandVisible(list, { getBoundingClientRect: () => ({ top: -100, bottom: 700 }) });
  assert.equal(list.scrollTop, 109);
});
test('actual command input gates composing events while retaining normal choice and native dialog cancellation', () => {
  let closeCount = 0, runCount = 0, prevented = 0;
  const jsx = (type, props) => ({ type, props });
  const react = { useRef: value => ({ current: value }), useEffect() {}, useLayoutEffect() {}, useState: value => [value, () => {}] };
  const { default: CommandCenter } = load('../src/renderer/src/components/product/command-center.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-icons/fi': {}, './command-center.css': {}, '@/utils/command-keyboard': keyboard,
  });
  const tree = CommandCenter({ open: true, onClose: () => closeCount++, commands: [{ id: 'safe', label: '设置', detail: '打开设置', run: () => runCount++ }] });
  function find(node, type) {
    if (!node || typeof node !== 'object') return null;
    if (node.type === type) return node;
    for (const child of [node.props?.children].flat(Infinity)) { const result = find(child, type); if (result) return result; }
    return null;
  }
  const input = find(tree, 'input'); assert.ok(input);
  const event = key => ({ key, preventDefault: () => prevented++, nativeEvent: { isComposing: false } });
  input.props.onCompositionStart();
  input.props.onKeyDown(event('Enter')); input.props.onKeyDown(event('ArrowDown'));
  input.props.onCompositionEnd();
  input.props.onKeyDown({ ...event('Enter'), keyCode: 229 });
  assert.equal(runCount, 0); assert.equal(closeCount, 0); assert.equal(prevented, 0);
  input.props.onKeyDown(event('Enter')); assert.equal(runCount, 1); assert.equal(closeCount, 1); assert.equal(prevented, 1);
  tree.props.onCancel({ preventDefault: () => prevented++ });
  assert.equal(closeCount, 2); assert.equal(prevented, 2);
});
