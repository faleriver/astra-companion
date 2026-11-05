import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/renderer/src/utils/workspace-preferences.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exported = {};
vm.runInNewContext(code, { exports: exported });
const { createWorkspacePreferences, characterStageVisible } = exported;
const plain = value => JSON.parse(JSON.stringify(value));

test('layout choices survive a fresh store without persisting content or consent', () => {
  const values = new Map(), writes = [];
  const storage = { getItem: key => values.get(key), setItem: (key, value) => { writes.push(key); values.set(key, value); } };
  const first = createWorkspacePreferences(storage);
  first.update({ sidebarExpanded: false, characterVisible: false, voice_enabled: true, enable_memory: true, message: 'private' });
  assert.deepEqual(plain(createWorkspacePreferences(storage).getSnapshot()), { sidebarExpanded: false, characterVisible: false });
  assert.deepEqual(writes, ['astra.workspace-layout.v1']);
  assert.deepEqual(JSON.parse(values.get(writes[0])), { version: 1, sidebarExpanded: false, characterVisible: false });
});

test('malformed, unsupported and non-boolean saved values fall back safely', () => {
  for (const value of ['{', 'null', '[]', '{"version":2,"characterVisible":false}', '{"version":1,"sidebarExpanded":"false","characterVisible":0}']) {
    const store = createWorkspacePreferences({ getItem: () => value, setItem() { throw new Error('should not write on read'); } });
    assert.deepEqual(plain(store.getSnapshot()), { sidebarExpanded: true, characterVisible: true });
  }
});

test('storage failures keep this run usable, and reset notifies only when layout changes', () => {
  const store = createWorkspacePreferences({ getItem() { throw new Error('disabled'); }, setItem() { throw new Error('full'); } });
  let notifications = 0;
  const unsubscribe = store.subscribe(() => { notifications++; });
  const original = store.getSnapshot();
  store.update({ characterVisible: true });
  assert.equal(store.getSnapshot(), original);
  store.update({ characterVisible: false });
  assert.equal(store.getSnapshot().characterVisible, false);
  store.reset();
  assert.deepEqual(plain(store.getSnapshot()), { sidebarExpanded: true, characterVisible: true });
  assert.equal(notifications, 2);
  unsubscribe(); store.update({ sidebarExpanded: false }); assert.equal(notifications, 2);
});

test('hiding the normal-window role never hides the desktop pet, including narrow viewports', () => {
  for (const width of [320, 900, 1360]) assert.equal(characterStageVisible('pet', false, width), true);
  assert.equal(characterStageVisible('window', false, 1360), false);
  assert.equal(characterStageVisible('window', true, 1100), false);
  assert.equal(characterStageVisible('window', true, 1360), true);
});
