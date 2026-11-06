import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/renderer/src/utils/white-dragon-retake-actions.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const actions = {};
vm.runInNewContext(compiled, { exports: actions });
const { sampleWhiteDragonRetakeAction: sample, sampleWhiteDragonRetakeReturn: settle, whiteDragonRetakeActions: bus } = actions;

test('the native preview holds neutral at both ends and samples a symmetric peak', () => {
  assert.equal(sample(0).amount, 0);
  assert.equal(sample(.1).amount, 0);
  assert.equal(sample(1.2).amount, 1);
  assert.equal(sample(2.3).amount < 1e-12, true);
  assert.equal(sample(2.4).amount, 0);
  assert.equal(sample(Infinity).amount, 0);
  for (let i = 0; i <= 72; i++) {
    const halfRate = sample(i / 30);
    assert.equal(halfRate.amount, sample(i * 2 / 60).amount);
    assert.ok(Math.abs(halfRate.amount - sample((72 - i) / 30).amount) < 1e-12);
  }
});

test('cancellation retains the displayed pose and velocity, then reaches neutral', () => {
  for (const time of [.63, 1.77]) {
    const from = sample(time);
    assert.equal(settle(from, 0), from.amount);
    assert.equal(settle(from, .65), 0);
    const estimate = (settle(from, 1e-6) - from.amount) / 1e-6;
    assert.ok(Math.abs(estimate - from.velocity) < 1e-4);
  }
});

test('manual actions are dispatched only to the currently subscribed renderer', () => {
  const current = [], disposed = [];
  const unsubscribe = bus.subscribe(value => disposed.push(value));
  bus.subscribe(value => current.push(value));
  unsubscribe();
  bus.play('knee');
  bus.play('arm');
  bus.play('both');
  assert.deepEqual(current, ['knee', 'arm']);
  assert.deepEqual(disposed, []);
});
