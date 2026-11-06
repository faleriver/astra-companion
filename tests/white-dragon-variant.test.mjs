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

test('new and invalid preferences use the detailed variant without overwriting any saved character choice', () => {
  for (const storage of [undefined, store(), store('unknown'), store('true'),
    { getItem() { throw new Error('denied'); } }]) assert.equal(load(storage).getSnapshot(), 'detailed');
});

test('explicit variant choices persist across module remount without changing the character choice', () => {
  const storage = store('classic');
  const first = load(storage); first.set('detailed');
  assert.equal(first.getSnapshot(), 'detailed');
  const remounted = load(storage); assert.equal(remounted.getSnapshot(), 'detailed');
  remounted.set('classic'); assert.equal(load(storage).getSnapshot(), 'classic');
  remounted.set('retake'); assert.equal(load(storage).getSnapshot(), 'retake');
  assert.deepEqual(storage.writes, [[key, 'detailed'], [key, 'classic'], [key, 'retake']]);
  assert.deepEqual([...storage.values.keys()], [key]);
});

test('the native review launch activates retake without changing a stored preference', () => {
  const storage = store('classic');
  assert.equal(load(storage, '?astra_retake=1').getSnapshot(), 'retake');
  assert.equal(load(storage, '?astra_retake=0').getSnapshot(), 'classic');
  assert.equal(load(storage).getSnapshot(), 'classic');
  assert.deepEqual(storage.writes, []);
});

test('coordinated desktop trial preserves saved original and can switch to the previous retake', () => {
  const storage = store('classic');
  const active = load(storage, '?astra_coordinated=1');
  assert.equal(active.getSnapshot(), 'coordinated');
  assert.equal(load(storage).getSnapshot(), 'classic');
  assert.deepEqual(storage.writes, []);
  active.set('retake');
  assert.equal(active.getSnapshot(), 'retake');
  active.set('coordinated');
  assert.equal(load(storage).getSnapshot(), 'coordinated');
});

test('unchanged and invalid values neither publish nor overwrite the saved preference', () => {
  const storage = store('detailed'), preference = load(storage);
  let calls = 0; preference.subscribe(() => calls++);
  for (const value of ['detailed', '', 'mao', null, undefined, {}, true]) preference.set(value);
  assert.equal(preference.getSnapshot(), 'detailed'); assert.equal(calls, 0); assert.deepEqual(storage.writes, []);
  preference.set('classic'); assert.equal(calls, 1); assert.equal(preference.getSnapshot(), 'classic');
});

test('subscriptions observe the new snapshot once and unsubscribed renderers remain detached', () => {
  const preference = load(store('classic')), snapshots = [], detached = [];
  preference.subscribe(() => snapshots.push(preference.getSnapshot()));
  const stop = preference.subscribe(() => detached.push(preference.getSnapshot()));
  preference.set('detailed'); stop(); stop(); preference.set('classic');
  assert.deepEqual(snapshots, ['detailed', 'classic']); assert.deepEqual(detached, ['detailed']);
});

test('a storage write failure preserves the active explicit selection and subscriber notification', () => {
  const preference = load({ getItem: () => 'classic', setItem() { throw new Error('full'); } });
  const changes = []; preference.subscribe(() => changes.push(preference.getSnapshot()));
  assert.doesNotThrow(() => preference.set('detailed'));
  assert.equal(preference.getSnapshot(), 'detailed'); assert.deepEqual(changes, ['detailed']);
});
