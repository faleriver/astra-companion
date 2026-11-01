import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name];
  }, console, ...globals });
  return exports;
}

function harness() {
  const text = [], subtitles = [], expressions = [], queued = [], played = [], forwarded = [];
  let current = true;
  const react = { useRef: (value) => ({ current: value }), useCallback: (fn) => fn, useEffect() {} };
  const expression = load('../src/renderer/src/hooks/canvas/use-live2d-expression.ts', { react });
  const { useAudioTask } = load('../src/renderer/src/hooks/utils/use-audio-task.ts', {
    react,
    '@/context/ai-state-context': { useAiState: () => ({ aiState: 'thinking-speaking', backendSynthComplete: false }) },
    '@/context/subtitle-context': { useSubtitle: () => ({ setSubtitleText: (value) => subtitles.push(value) }) },
    '@/context/chat-history-context': { useChatHistory: () => ({ appendResponse: (value) => text.push(value), appendAIMessage() {} }) },
    '@/context/websocket-context': { useWebSocket: () => ({ sendMessage: (value) => forwarded.push(value) }) },
    '@/utils/task-queue': { audioTaskQueue: { addTask: (task) => queued.push(task) } },
    '@/hooks/canvas/use-live2d-expression': expression,
    '@/utils/voice-output': { voiceOutputEnabled: () => false },
    '@/utils/audio-playback': { localAudioPlayback: { play: async (_, options) => played.push(options.enabled()), stop() {} } },
    '@/utils/audio-diagnostics': { reportAudioDiagnostic() {} },
    '@/utils/generation-session': { generationSession: { accepts: () => current } },
    '@/components/ui/toaster': { toaster: { create() {} } },
  }, { window: { getLAppAdapter: () => ({ getExpressionName: (index) => `exp_0${index + 1}`, setExpression: (name) => expressions.push(name) }) } });
  return { text, subtitles, expressions, played, forwarded, hook: useAudioTask(),
    revoke: () => { current = false; }, drain: async () => { for (const task of queued.splice(0)) await task(); } };
}

test('sentence-final silent action changes the face without erasing the last subtitle or adding blank chat', async () => {
  const h = harness();
  await h.hook.addAudioTask({ requestId: 'current', audioBase64: '', displayText: { text: '你好😊' }, expressions: [] });
  await h.hook.addAudioTask({ requestId: 'current', audioBase64: '', displayText: { text: '' }, expressions: [3] });
  await h.drain();
  assert.deepEqual(h.text, ['你好😊']); assert.deepEqual(h.subtitles, ['你好😊']);
  assert.deepEqual(h.expressions, ['exp_04']); assert.equal(h.played.length, 0); assert.equal(h.forwarded.length, 1);
});

test('muting voice still permits expressions and the last emotion in a frame wins', async () => {
  const h = harness();
  await h.hook.addAudioTask({ requestId: 'current', audioBase64: 'fixture-wav', displayText: { text: '收到' }, expressions: [0, 3] });
  await h.drain();
  assert.deepEqual(h.expressions, ['exp_04']); assert.deepEqual(h.played, [false]);
});

test('queued expression from a stopped or revoked request cannot animate the new response', async () => {
  const h = harness();
  await h.hook.addAudioTask({ requestId: 'old', audioBase64: '', displayText: { text: 'old' }, expressions: [3] });
  h.revoke(); await h.drain();
  assert.deepEqual(h.expressions, []); assert.deepEqual(h.text, []); assert.deepEqual(h.subtitles, []);
});
