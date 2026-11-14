import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const source = stripTypeScriptTypes(readFileSync(new URL('../src/renderer/src/utils/character-action-loading.ts', import.meta.url), 'utf8'));
const { createCharacterActionLoading: create } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const harness = () => {
  const states = [];
  return { states, loading: create(state => states.push(state)) };
};

test('preparation reports its action and readiness clears feedback once', () => {
  const { states, loading } = harness();
  const token = loading.begin('双手比心');
  assert.deepEqual(states, [{ phase: 'loading', label: '双手比心' }]);
  loading.finish(token, true);
  loading.finish(token, false);
  assert.deepEqual(states, [{ phase: 'loading', label: '双手比心' }, { phase: 'idle' }]);
});

test('a newer action owns the indicator even if the older promise fails or resolves later', () => {
  for (const oldReady of [true, false]) {
    const { states, loading } = harness();
    const old = loading.begin('双手比心'), next = loading.begin('单手托掌');
    assert.equal(loading.finish(old, oldReady), false, 'stale completion must not update even diagnostic state');
    assert.deepEqual(states.at(-1), { phase: 'loading', label: '单手托掌' });
    assert.equal(states.length, 2);
    assert.equal(loading.finish(next, true), true);
    assert.deepEqual(states.at(-1), { phase: 'idle' });
  }
});

test('Stop or a basic gesture immediately clears preparation and ignores later completion', () => {
  for (const ready of [true, false]) {
    const { states, loading } = harness();
    const token = loading.begin('双手比心');
    loading.clear();
    loading.finish(token, ready);
    assert.deepEqual(states, [{ phase: 'loading', label: '双手比心' }, { phase: 'idle' }]);
  }
});

test('only the current failure is shown and a retry clears that error', () => {
  const { states, loading } = harness();
  const first = loading.begin('双手比心');
  loading.finish(first, false);
  assert.deepEqual(states.at(-1), { phase: 'error', label: '双手比心' });
  const retry = loading.begin('双手比心');
  loading.finish(first, true);
  assert.deepEqual(states.at(-1), { phase: 'loading', label: '双手比心' });
  loading.finish(retry, true);
  assert.deepEqual(states.at(-1), { phase: 'idle' });
});

test('unmount clears status and late promises cannot notify or restart it', () => {
  const { states, loading } = harness();
  const token = loading.begin('单手托掌');
  loading.dispose();loading.dispose();
  loading.finish(token, false);
  assert.equal(loading.begin('双手比心'), -1);
  assert.deepEqual(states, [{ phase: 'loading', label: '单手托掌' }, { phase: 'idle' }]);
});

test('idle clears do not produce repeated announcements', () => {
  const { states, loading } = harness();
  for(let i=0;i<120;i++)loading.clear();
  assert.deepEqual(states, []);
});
