import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/renderer/src/utils/audio-diagnostics.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports });
test('passive DOM diagnostics record actual playing/end and retain buffer lip readiness', () => {
  const attrs = {}; const target = { setAttribute: (k, v) => { attrs[k] = v; } };
  let state = exports.initialAudioDiagnosticState;
  for (const event of [{stage:'starting',code:'OK',enabled:true}, {stage:'playing',code:'OK',enabled:true,lip_ready:true}, {stage:'ended',code:'OK',enabled:true}]) state = exports.publishAudioDiagnostic(target, state, event);
  assert.equal(attrs['data-astra-audio-stage'], 'ended'); assert.equal(attrs['data-astra-audio-playing-count'], '1'); assert.equal(attrs['data-astra-audio-ended-count'], '1'); assert.equal(attrs['data-astra-audio-lip-ready'], 'true');
  state = exports.publishAudioDiagnostic(target, state, {stage:'starting',code:'OK',enabled:true}); assert.equal(state.lipReady, false);
});
test('DOM diagnostics expose only allowed enums, booleans and counts', () => {
  const attrs = {}; const target = { setAttribute: (k, v) => { attrs[k] = v; } };
  exports.publishAudioDiagnostic(target, exports.initialAudioDiagnosticState, {stage:'private text',code:'private audio content',enabled:'yes',lip_ready:'secret',duration_ms:123, transcript:'secret'});
  assert.equal(attrs['data-astra-audio-stage'], 'error'); assert.equal(attrs['data-astra-audio-code'], 'UNKNOWN_ERROR'); assert.equal(attrs['data-astra-audio-enabled'], 'false');
  assert.equal(Object.keys(attrs).length, 6); assert.equal(JSON.stringify(attrs).includes('secret'), false); assert.equal(JSON.stringify(attrs).includes('private'), false);
});
