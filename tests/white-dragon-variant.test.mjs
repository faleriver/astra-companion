import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/renderer/src/utils/white-dragon-variant.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const key = 'astra.white-dragon-variant.v1';
function load(localStorage, search) {
  const exports = {};
  vm.runInNewContext(code, { exports, localStorage, URLSearchParams, location: search === undefined ? undefined : { search } });
  return exports.whiteDragonVariant;
}
function store(saved) {
  const values = new Map(saved === undefined ? [] : [[key, saved]]), writes = [];
  return { values, writes, getItem: name => values.get(name) ?? null,
    setItem(name, value) { values.set(name, value); writes.push([name, value]); } };
}

test('formal White Dragon ignores old launch flags and migrates only the legacy appearance key', () => {
  for (const legacy of ['classic', 'detailed', 'retake', 'coordinated', 'unknown']) {
    const storage = store(legacy);
    storage.values.set('astra.active-history', 'keep');
    storage.values.set('astra.character-model.v1', 'white-dragon');
    assert.equal(load(storage, '?astra_coordinated=1&astra_retake=1'), 'original');
    assert.equal(load(storage), 'original');
    assert.deepEqual(storage.writes, [[key, 'original']]);
    assert.equal(storage.values.get('astra.active-history'), 'keep');
    assert.equal(storage.values.get('astra.character-model.v1'), 'white-dragon');
  }
});

test('missing, restored and inaccessible storage still choose the approved original', () => {
  for (const storage of [store(), store('original')]) {
    assert.equal(load(storage), 'original');
    assert.deepEqual(storage.writes, []);
  }
  assert.equal(load(undefined), 'original');
  assert.equal(load({ getItem: () => 'detailed', setItem() { throw new Error('read only'); } }), 'original');
});
