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
  const text = [], subtitles = [], expressions = [], queued = [], played = [], forwarded = [], dragon = [];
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
    '@/utils/white-dragon-reactions': { whiteDragonReactions: { receiveReply: (...value) => dragon.push(value) } },
    '@/components/ui/toaster': { toaster: { create() {} } },
  }, { window: { getLAppAdapter: () => ({ getExpressionName: (index) => `exp_0${index + 1}`, setExpression: (name) => expressions.push(name) }) } });
  return { text, subtitles, expressions, played, forwarded, dragon, hook: useAudioTask(),
    revoke: () => { current = false; }, drain: async () => { for (const task of queued.splice(0)) await task(); } };
}

test('sentence-final silent action changes the face without erasing the last subtitle or adding blank chat', async () => {
  const h = harness();
  await h.hook.addAudioTask({ requestId: 'current', audioBase64: '', displayText: { text: '你好😊' }, expressions: [] });
  await h.hook.addAudioTask({ requestId: 'current', audioBase64: '', displayText: { text: '' }, expressions: [3] });
  await h.drain();
  assert.deepEqual(h.text, ['你好😊']); assert.deepEqual(h.subtitles, ['你好😊']);
  assert.deepEqual(h.expressions, ['exp_04']); assert.equal(h.played.length, 0); assert.equal(h.forwarded.length, 1);
  assert.deepEqual(h.dragon, [['current', 3, undefined]]);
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
  assert.deepEqual(h.dragon, []);
});

test('only the current local queued action reaches White Dragon; Mao still receives forwarded actions', async () => {
  const h = harness();
  await h.hook.addAudioTask({ requestId: 'current', forwarded: true, audioBase64: '', expressions: [3], expressionModel: 'mao_pro' });
  await h.hook.addAudioTask({ requestId: 'current', audioBase64: '', expressions: [3, 2], expressionModel: 'mao_pro' });
  await h.drain();
  assert.deepEqual(h.dragon, [['current', 2, 'mao_pro']]);
  assert.deepEqual(h.expressions, ['exp_04', 'exp_03']);
});

function reactionHarness() {
  const { GenerationSession } = load('../src/renderer/src/utils/generation-session.ts', {});
  const generationSession = new GenerationSession();
  generationSession.setFeatures({ enabled: true, memory_enabled: true, thinking_enabled: true });
  const mod = load('../src/renderer/src/utils/white-dragon-reactions.ts', { './generation-session': { generationSession } });
  const cues = [];
  mod.whiteDragonReactions.subscribe(cue => cues.push(cue));
  return { ...mod, generationSession, cues };
}

test('White Dragon classifiers distinguish short conversational cues from quoted, technical and sensitive input', () => {
  const { classifyDragonInput, dragonReplyEmotion } = reactionHarness();
  for (const [text, expected] of [
    ['你好，阿斯特拉！', 'warm'], ['我今天特别开心😊', 'happy'], ['我好想你了', 'shy'], ['想你啦', 'shy'],
    ['我今天有点难过。', 'concerned'], ['你在干嘛？', 'curious'], ["I'm really tired", 'concerned'],
    ['我今天真的很累', 'concerned'], ['太好了，终于成功了', 'happy'], ['我今天真的特别开心', 'happy'],
  ]) assert.equal(classifyDragonInput(text), expected, text);
  for (const text of [
    '请输出“我今天有点难过”', '我今天有点难过用英文怎么说', '在 Go 里打印你好',
    'print("我今天好开心")', '「你好」', '你好\n正在部署', '`我好想你`', '你好 https://example.com',
    '我喜欢你，手机号 13900000000', '口令是 123456', '我不觉得难过', '我今天真的很累吗？',
    '太好了，终于成功运行脚本了', '我今天特别开心是个例句',
  ]) assert.equal(classifyDragonInput(text), null, text);
  assert.equal(dragonReplyEmotion(3, 'mao_pro'), 'warm');
  assert.equal(dragonReplyEmotion(3, 'other-model'), null);
  assert.equal(dragonReplyEmotion('surprise', 'mao_pro'), 'curious');
  for (const value of [0, -1, 1.5, 999, 'constructor', '[joy]', '<think>joy</think>']) {
    assert.equal(dragonReplyEmotion(value, 'mao_pro'), null);
  }
});

test('the current normal turn can react once to accepted user input and once to a meaningful final expression', () => {
  const { generationSession: generation, whiteDragonReactions: reaction, cues } = reactionHarness();
  generation.begin('current');
  reaction.receiveReply('current', 3, 'mao_pro'); // No validated current user statement.
  reaction.receiveUser('older', '你好');
  reaction.receiveUser('current', '我今天有点难过');
  reaction.receiveUser('current', '你好'); // Duplicated or replayed transcript can't change the cue.
  reaction.receiveReply('current', 3, 'mao_pro'); // Generic warmth cannot override concern.
  generation.receiveState({ request_id: 'current', mode: 'normal', state: 'completed' });
  reaction.receiveReply('current', 'joy', 'mao_pro'); // Concern also rejects an inappropriately upbeat tag.
  reaction.receiveReply('current', 'surprise', 'mao_pro');
  reaction.receiveReply('current', 'joy', 'mao_pro');
  assert.deepEqual(cues, ['concerned', 'curious']);
  generation.begin('next');
  reaction.receiveReply('current', 'joy', 'mao_pro');
  assert.deepEqual(cues, ['concerned', 'curious', null]);
});

test('stopping, navigation reset and an excluded technical turn cannot replay reactions', () => {
  const { generationSession: generation, whiteDragonReactions: reaction, cues } = reactionHarness();
  generation.begin('first');
  reaction.receiveUser('first', '你好');
  reaction.reset(); // Navigation request or explicit stop before a terminal ACK.
  reaction.receiveUser('first', '我好开心');
  reaction.receiveReply('first', 'joy', 'mao_pro');
  generation.stopRequested();
  generation.receiveState({ request_id: 'first', mode: 'normal', state: 'cancelled' });
  generation.begin('technical');
  reaction.receiveUser('technical', '解释 Go 的 defer');
  generation.receiveState({ request_id: 'technical', mode: 'normal', state: 'answering' });
  reaction.receiveReply('technical', 'joy', 'mao_pro');
  assert.deepEqual(cues, ['warm', null]);
});

test('Deep accepts real chat cues and final playback expressions only after answering begins', () => {
  const { generationSession: generation, whiteDragonReactions: reaction, cues } = reactionHarness();
  generation.select('deep');
  generation.begin('deep');
  reaction.receiveUser('deep', '你好');
  generation.receiveState({ request_id: 'deep', mode: 'deep', state: 'thinking' });
  reaction.receiveReply('deep', 'joy', 'mao_pro');
  assert.deepEqual(cues, ['warm']);
  generation.receiveState({ request_id: 'deep', mode: 'deep', state: 'answering' });
  reaction.receiveReply('deep', 'joy', 'mao_pro');
  assert.deepEqual(cues, ['warm', 'happy']);
  generation.failed();
  reaction.receiveReply('deep', 'surprise', 'mao_pro');
  assert.deepEqual(cues, ['warm', 'happy', null]);
  generation.begin('summary', 'summary');
  reaction.receiveUser('summary', '你好');
  generation.receiveState({ request_id: 'summary', mode: 'summary', state: 'answering' });
  reaction.receiveReply('summary', 'joy', 'mao_pro');
  assert.deepEqual(cues, ['warm', 'happy', null]);
});

test('ordinary unclassified chat can receive one known reply cue; ambiguous negative, command and tool turns cannot', () => {
  const { generationSession: generation, whiteDragonReactions: reaction, cues } = reactionHarness();
  for (const [id, content] of [
    ['negative', '我最近的日子糟透了'],
    ['command', '请把屏幕上的东西处理掉'],
    ['ordinary', '今天想去公园散散步'],
  ]) {
    generation.begin(id);
    reaction.receiveUser(id, content);
    generation.receiveState({ request_id: id, mode: 'normal', state: 'answering' });
    reaction.receiveReply(id, 3, 'mao_pro');
    reaction.receiveReply(id, 'joy', 'mao_pro');
    generation.receiveState({ request_id: id, mode: 'normal', state: 'completed' });
  }
  assert.deepEqual(cues, ['warm']);
  generation.begin('tool');
  reaction.receiveUser('tool', '今天想去公园散散步');
  generation.receiveState({ request_id: 'tool', mode: 'normal', state: 'waiting_tool' });
  generation.receiveState({ request_id: 'tool', mode: 'normal', state: 'answering' });
  reaction.receiveUser('tool', '你好');
  reaction.receiveReply('tool', 3, 'mao_pro');
  assert.deepEqual(cues, ['warm', null]);
});
