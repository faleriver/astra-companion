import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/renderer/src/utils/backend-model-status.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports });
const view = exports.backendModelView;
test('model identity and full locked/resident digests are independent backend values', () => {
  const locked = 'sha256:' + 'a'.repeat(64); const resident = 'b'.repeat(64);
  const result = view({ selected_model: 'gemma4:12b-it-qat', model: 'gemma4:12b-it-qat', display_name: 'Gemma 4 12B QAT（本地）', digest: locked, runner_version: 'fixture-version', load_state: 'loaded', loaded_model: 'gemma4:12b-it-qat', loaded_digest: resident, loaded_context_length: 4096 });
  assert.equal(result.displayName, 'Gemma 4 12B QAT（本地）'); assert.equal(result.model, 'gemma4:12b-it-qat'); assert.equal(result.digest, locked); assert.equal(result.loadedDigest, resident); assert.equal(result.runnerVersion, 'fixture-version'); assert.equal(result.loadedContext, '4096'); assert.equal(result.loadLabel, '已加载');
});
test('an unloaded selected model is never presented as resident or assigned its locked digest', () => {
  const result = view({ model: 'fixture:selected', digest: 'c'.repeat(64), load_state: 'unloaded', loaded_model: null, loaded_digest: null });
  assert.match(result.loadLabel, /未驻留/); assert.equal(result.loadedModel, '无 / 未报告'); assert.equal(result.loadedDigest, '未报告');
});
test('rollback and unknown status show the actual backend identity without a hardcoded 12B label', () => {
  const fallback = view({ model: 'fixture:fallback', display_name: 'Fallback fixture', load_state: 'loaded' });
  assert.equal(fallback.model, 'fixture:fallback'); assert.equal(fallback.displayName, 'Fallback fixture');
  assert.equal(view(null).displayName, '等待后端模型状态'); assert.match(view({}).loadLabel, /尚未报告/);
});
test('missing, invalid and mismatch metadata cannot be called a successfully loaded model', () => {
  const result = view({ model: {}, digest: 'short-id-only', load_state: 'digest_mismatch', loaded_context_length: '4096' });
  assert.equal(result.warning, true); assert.equal(result.digest, '摘要格式异常'); assert.match(result.loadLabel, /摘要不匹配/); assert.equal(result.loadedContext, '未报告');
  assert.equal(view({ load_state: 'unexpected' }).loadLabel, '后端状态未识别');
});

test('selected and requested identities remain distinct and all actual residents are shown', () => {
  const result = view({ selected_model: 'fixture:selected', model: 'fixture:actual-request', digest: 'a'.repeat(64), loaded_models: [{ name: 'fixture:resident', digest: 'b'.repeat(64), context_length: 4096 }], load_state: 'unloaded' });
  assert.equal(result.selectedModel, 'fixture:selected'); assert.equal(result.model, 'fixture:actual-request'); assert.equal(result.residents.length, 1); assert.equal(result.residents[0].model, 'fixture:resident'); assert.equal(result.residents[0].digest, 'b'.repeat(64));
});
