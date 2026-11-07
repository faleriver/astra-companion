import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, dependencies, globals) {
  const exports = {};
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    assert.ok(name in dependencies, `Unexpected capability: ${name}`);
    return dependencies[name];
  }, ...globals });
  return exports;
}

function harness(kind = 'text') {
  const state = [], effects = [], handlers = new Map(), raf = [];
  const calls = { sent: [], begin: [], retry: [], failed: [], humans: [], forceNewMessage: [], ai: [], toast: [], events: [], prevented: 0, focused: 0, stopMic: 0, ids: 0 };
  const policy = { memoryBlocked: false, socket: 'OPEN', busy: false, sendSucceeds: true, mode: 'normal', retryOf: null };
  const { HistoryNavigation } = load('../src/renderer/src/utils/history-navigation.ts', {}, {});
  const history = new HistoryNavigation(() => 'navigation-fixture', () => () => {});
  let cursor = 0, output, hook;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
    },
    useEffect(callback) {
      const index = cursor++;
      if (!(index in effects)) effects[index] = { callback, ran: false, cleanup: null };
    },
    useCallback: callback => callback,
  };
  const window = {
    addEventListener(name, listener) {
      if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(listener);
    },
    removeEventListener(name, listener) { handlers.get(name)?.delete(listener); },
    dispatchEvent(event) {
      calls.events.push(event.type);
      for (const listener of handlers.get(event.type) || []) listener(event);
      return true;
    },
  };
  const context = { sendMessage: message => { calls.sent.push(message); } };
  const dependencies = {
    react,
    '@/context/websocket-context': { useWebSocket: () => context },
    '@/context/ai-state-context': { useAiState: () => ({ setAiState: value => calls.ai.push(value) }) },
    '@/context/chat-history-context': { useChatHistory: () => ({
      appendHumanMessage: text => calls.humans.push(text),
      setForceNewMessage: value => calls.forceNewMessage.push(value),
    }) },
    '@/context/vad-context': { useVAD: () => ({ autoStopMic: true, stopMic: () => { calls.stopMic++; } }) },
    '@/utils/generation-session': { generationSession: {
      isBusy: () => policy.busy,
      begin(id) { calls.begin.push(id); return { request_id: id, mode: policy.mode }; },
      beginNormalRetry(id) {
        calls.retry.push(id);
        return policy.retryOf ? { request_id: id, mode: 'normal', retry_of: policy.retryOf } : null;
      },
      failed: code => calls.failed.push(code),
    } },
    '@/services/websocket-service': { wsService: {
      getCurrentState: () => policy.socket,
      sendMessage(message) { calls.sent.push(message); return policy.sendSucceeds; },
    } },
    '@/components/ui/toaster': { toaster: { create: value => calls.toast.push(value) } },
    '@/utils/session-memory': { sessionMemoryControls: { getSnapshot: () => ({ blocked: policy.memoryBlocked }) } },
    '@/utils/history-navigation': { historyNavigation: history },
    '@/utils/white-dragon-dialogue-cues': { whiteDragonDialogueCues: { observeUser() {} } },
  };
  const globals = {
    window, Event, CustomEvent,
    crypto: { randomUUID() { calls.ids++; return `request-${calls.ids}`; } },
    requestAnimationFrame: callback => { raf.push(callback); return raf.length; },
    document: { querySelector(selector) {
      assert.equal(selector, '.composer-input'); return { focus() { calls.focused++; } };
    } },
  };
  if (kind === 'text') hook = load('../src/renderer/src/hooks/footer/use-text-input.tsx', dependencies, globals).useTextInput;
  else hook = load('../src/renderer/src/hooks/utils/use-send-audio.tsx', dependencies, globals).useSendAudio;
  const render = () => {
    cursor = 0; output = hook();
    for (const effect of effects) if (effect && !effect.ran) { effect.ran = true; effect.cleanup = effect.callback(); }
    return output;
  };
  render();
  return {
    calls, policy, window, render, get current() { return output; },
    confirmHistory() { assert.equal(history.acceptCreated('history-confirmed', undefined, true), true); },
    draft(value) { output.setInputText({ target: { value } }); return render(); },
    key(patch = {}) {
      output.handleKeyPress({ key: 'Enter', shiftKey: false, keyCode: 13,
        nativeEvent: { isComposing: false }, preventDefault() { calls.prevented++; }, ...patch });
      return render();
    },
    starter(text) { window.dispatchEvent({ type: 'astra-compose-text', detail: { text } }); render(); },
    flushFocus() { for (const callback of raf.splice(0)) callback(); },
    unmount() { for (const effect of effects) effect?.cleanup?.(); },
  };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('unconfirmed history blocks the actual text hook without consuming draft, then an ACK allows one send', async () => {
  const h = harness(); h.draft('  解释一下这段代码  ');
  await h.current.handleSend(); h.render();
  assert.equal(h.current.inputText, '  解释一下这段代码  ');
  assert.equal(h.calls.begin.length, 0); assert.equal(h.calls.sent.length, 0);
  assert.equal(h.calls.humans.length, 0); assert.equal(h.calls.stopMic, 0); assert.equal(h.calls.ids, 0);
  h.confirmHistory();
  await h.current.handleSend(); h.render();
  assert.equal(h.calls.begin.length, 1); assert.equal(h.calls.sent.length, 1);
  assert.deepEqual(plain(h.calls.sent[0]), { type: 'text-input', text: '解释一下这段代码', mode: 'normal', request_id: 'request-1' });
  assert.deepEqual(h.calls.humans, ['解释一下这段代码']); assert.equal(h.current.inputText, '');
  assert.deepEqual(h.calls.ai, ['thinking-speaking']); assert.equal(h.calls.stopMic, 1);
});

test('ordinary retry submits the previous request ID and preserves the draft and existing human bubble', async () => {
  const h = harness();
  h.confirmHistory();
  h.policy.mode = 'deep';
  h.draft('原来的深入问题');
  await h.current.handleSend();
  h.draft('下一条消息的草稿');
  h.policy.retryOf = 'request-1';
  h.policy.socket = 'CLOSED';
  h.current.retryNormal();
  assert.equal(h.calls.retry.length, 0);
  assert.equal(h.calls.sent.length, 1);

  h.policy.socket = 'OPEN';
  h.current.retryNormal();
  h.render();
  assert.deepEqual(h.calls.retry, ['request-2']);
  assert.deepEqual(plain(h.calls.sent.slice(1)), [{
    type: 'retry-normal', request_id: 'request-2', retry_of: 'request-1',
  }]);
  assert.deepEqual(h.calls.humans, ['原来的深入问题']);
  assert.deepEqual(h.calls.forceNewMessage, [true]);
  assert.equal(h.current.inputText, '下一条消息的草稿');
});

test('IME composition, native composing flags, keyCode 229 and Shift+Enter cannot submit', () => {
  const h = harness(); h.confirmHistory(); h.draft('正在输入中文');
  h.key({ nativeEvent: { isComposing: true } });
  h.key({ keyCode: 229 }); h.key({ shiftKey: true });
  h.current.handleCompositionStart(); h.render(); h.key();
  assert.equal(h.calls.sent.length, 0); assert.equal(h.calls.begin.length, 0); assert.equal(h.calls.prevented, 0);
  assert.equal(h.current.inputText, '正在输入中文');
  h.current.handleCompositionEnd(); h.render(); h.key();
  assert.equal(h.calls.sent.length, 1); assert.deepEqual(h.calls.humans, ['正在输入中文']); assert.equal(h.calls.prevented, 1);
});

test('starter actions fill only the owned draft, preserve existing writing and never send automatically', () => {
  const h = harness(); h.confirmHistory();
  h.starter('帮我整理思路'); h.flushFocus();
  assert.equal(h.current.inputText, '帮我整理思路'); assert.equal(h.calls.focused, 1);
  h.draft('我已经写了一半'); h.starter('解释这段代码'); h.flushFocus();
  assert.equal(h.current.inputText, '我已经写了一半\n解释这段代码'); assert.equal(h.calls.focused, 2);
  for (const invalid of ['', '   ', null, {text:'bad'}, 'x'.repeat(2001)]) h.starter(invalid);
  assert.equal(h.current.inputText, '我已经写了一半\n解释这段代码');
  assert.equal(h.calls.sent.length, 0); assert.equal(h.calls.humans.length, 0); assert.equal(h.calls.begin.length, 0);
  h.unmount(); h.starter('卸载后不再改草稿'); assert.equal(h.current.inputText, '我已经写了一半\n解释这段代码');
});

test('offline transport and rejected sends do not append a human message or erase the draft', async () => {
  const h = harness(); h.confirmHistory(); h.draft('草稿保留'); h.policy.socket = 'CLOSED';
  await h.current.handleSend(); h.render(); assert.equal(h.calls.begin.length, 0); assert.equal(h.calls.sent.length, 0);
  assert.equal(h.current.inputText, '草稿保留');
  h.policy.socket = 'OPEN'; h.policy.sendSucceeds = false;
  await h.current.handleSend(); h.render();
  assert.equal(h.calls.begin.length, 1); assert.equal(h.calls.humans.length, 0); assert.equal(h.current.inputText, '草稿保留');
  assert.deepEqual(h.calls.failed, ['BACKEND_OFFLINE']);
});

test('history-blocked recording throws before begin or partitions; confirmation permits the actual audio hook', async () => {
  const h = harness('audio'); const samples = new Float32Array(5000); samples[4999] = .25;
  await assert.rejects(h.current.sendAudioPartition(samples), /HISTORY_NOT_CONFIRMED/);
  assert.equal(h.calls.begin.length, 0); assert.equal(h.calls.sent.length, 0); assert.equal(h.calls.ids, 0);
  h.confirmHistory();
  await h.current.sendAudioPartition(samples);
  assert.equal(h.calls.begin.length, 1); assert.equal(h.calls.sent.length, 3);
  assert.equal(h.calls.sent[0].type, 'mic-audio-data'); assert.equal(h.calls.sent[0].audio.length, 4096);
  assert.equal(h.calls.sent[1].audio.length, 904); assert.equal(h.calls.sent[1].audio.at(-1), .25);
  assert.deepEqual(plain(h.calls.sent[2]), { type: 'mic-audio-end', mode: 'normal', request_id: 'request-1' });
});

test('memory consent and disconnected transport still gate audio before any generation or partition', async () => {
  const h = harness('audio'); h.confirmHistory(); h.policy.memoryBlocked = true;
  await assert.rejects(h.current.sendAudioPartition(new Float32Array(8)), /MEMORY_SETTINGS_NOT_CONFIRMED/);
  h.policy.memoryBlocked = false; h.policy.socket = 'CLOSED';
  await assert.rejects(h.current.sendAudioPartition(new Float32Array(8)), /BACKEND_OFFLINE/);
  assert.equal(h.calls.begin.length, 0); assert.equal(h.calls.sent.length, 0); assert.equal(h.calls.ids, 0);
});
