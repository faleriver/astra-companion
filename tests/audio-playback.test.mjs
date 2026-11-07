import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function load(file, require = () => { throw new Error('Unexpected dependency'); }) {
  const exports = {}; const js = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { exports, require, atob, Blob, URL, Error, setTimeout, clearTimeout, console }); return exports;
}
const { parseWavPCM } = load('../src/renderer/src/utils/wav-pcm.ts');
const { AudioPlaybackController } = load('../src/renderer/src/utils/audio-playback.ts', (name) => {
  assert.equal(name, './wav-pcm'); return { parseWavPCM };
});
const { classifyWhiteDragonReply, WhiteDragonDialogueCues } = load('../src/renderer/src/utils/white-dragon-dialogue-cues.ts', (name) => {
  assert.equal(name, './generation-session'); return { generationSession: { subscribe() {} } };
});
const { TaskQueue } = load('../src/renderer/src/utils/task-queue.ts');
const { LAppWavFileHandler } = load('../src/renderer/WebSDK/src/lappwavfilehandler.ts', (name) => { assert.match(name, /wav-pcm/); return { parseWavPCM }; });
function wav(samples = [0, 16384, -32768, 32767], channels = 1, rate = 16000) {
  const b = Buffer.alloc(44 + samples.length * 2); b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * channels * 2, 28); b.writeUInt16LE(channels * 2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((n, i) => b.writeInt16LE(n, 44 + i * 2)); return b;
}
const base64 = wav().toString('base64');
const turn = () => new Promise((r) => setTimeout(r, 5));
function setup(rejection, expectedBytes = 52) {
  const elements = []; const reports = []; const errors = []; const revoked = []; let lips = 0; let stops = 0; let enabled = true;
  class Audio extends EventTarget {
    constructor() { super(); this.src = ''; this.duration = 0.25; this.error = null; this.playCalls = 0; this.pauseCalls = 0; this.paused = true; this.currentTime = 0; this.HAVE_FUTURE_DATA = 3; this.readyState = 4; }
    play() { this.playCalls += 1; this.paused = false; return rejection ? Promise.reject(rejection) : Promise.resolve(); }
    pause() { this.pauseCalls += 1; this.paused = true; }
    removeAttribute() { this.src = ''; this.dispatchEvent(new Event('abort')); }
  }
  const controller = new AudioPlaybackController({ audio: () => { const audio = new Audio(); elements.push(audio); return audio; }, url: () => 'blob:fixture', revoke: (url) => revoked.push(url) });
  const options = { enabled: () => enabled, report: (event) => reports.push(event), onPlaying: (bytes) => { assert.equal(bytes.byteLength, expectedBytes); lips += 1; return true; }, onStop: () => { stops += 1; }, onError: (code) => errors.push(code) };
  return { controller, options, elements, reports, errors, revoked, muted: () => { enabled = false; }, counts: () => ({ lips, stops }) };
}
test('playback attaches before src, plays without load reset, starts lip sync only on playing', async () => {
  const h = setup(); const p = h.controller.play(base64, h.options); assert.equal(h.elements[0].playCalls, 1); assert.equal(h.counts().lips, 0);
  h.elements[0].dispatchEvent(new Event('playing')); assert.equal(h.counts().lips, 1); assert.equal(h.reports.at(-1).lip_ready, true);
  h.elements[0].dispatchEvent(new Event('ended')); await p; assert.equal(h.reports.at(-1).stage, 'ended'); assert.deepEqual(h.errors, []); assert.equal(h.revoked.length, 1);
});
test('rejected audio.play is visible and resolves the task rather than deadlocking', async () => {
  const error = new Error('fixture'); error.name = 'NotAllowedError'; const h = setup(error);
  await h.controller.play(base64, h.options); assert.deepEqual(h.errors, ['NotAllowedError']); assert.equal(h.reports.at(-1).stage, 'error');
});
test('an unexpected abort has a diagnostic, while cleanup abort is ignored', async () => {
  const h = setup(); const p = h.controller.play(base64, h.options); h.elements[0].dispatchEvent(new Event('abort')); await p;
  assert.deepEqual(h.errors, ['UNEXPECTED_ABORT']); assert.equal(h.counts().stops, 1);
});
test('explicit stop resolves and releases the current audio and lip state exactly once', async () => {
  const h = setup(); const p = h.controller.play(base64, h.options); h.elements[0].dispatchEvent(new Event('playing')); h.controller.stop(); h.controller.stop(); await p;
  assert.equal(h.reports.at(-1).stage, 'stopped'); assert.equal(h.counts().stops, 1); assert.deepEqual(h.errors, []);
});
test('disabled voice reports a skip without creating an audio element', async () => {
  const h = setup(); h.muted(); await h.controller.play(base64, h.options); assert.equal(h.elements.length, 0); assert.equal(h.reports[0].code, 'VOICE_DISABLED');
});
test('a stopped old audio cannot stop or finish the replacement audio', async () => {
  const h = setup(); const first = h.controller.play(base64, h.options); const old = h.elements[0]; const second = h.controller.play(base64, h.options);
  old.dispatchEvent(new Event('ended')); assert.equal(h.elements[1].pauseCalls, 0); h.elements[1].dispatchEvent(new Event('playing')); h.elements[1].dispatchEvent(new Event('ended')); await Promise.all([first, second]); assert.equal(h.counts().lips, 1);
});
test('lip amplitude follows the actual stereo playback clock and clears on stop or end', async () => {
  const samples = Array.from({ length: 320 }, (_, frame) => frame < 160 ? [0, 0] : [16384, -16384]).flat();
  const bytes = wav(samples, 2, 8000);
  const h = setup(undefined, bytes.length);
  for (const finish of ['stop', 'ended']) {
    const playback = h.controller.play(bytes.toString('base64'), h.options);
    const audio = h.elements.at(-1);
    audio.currentTime = .02;
    assert.equal(h.controller.getRms(), 0);
    audio.dispatchEvent(new Event('playing'));
    assert.equal(h.controller.getRms(), .5);
    audio.currentTime = 0;
    assert.equal(h.controller.getRms(), 0);
    audio.currentTime = .04;
    assert.equal(h.controller.getRms(), 0);
    audio.currentTime = .02;
    if (finish === 'stop') h.controller.stop();
    else audio.dispatchEvent(new Event('ended'));
    await playback;
    assert.equal(h.controller.getRms(), 0);
  }
});
test('semantic clock starts with audible playback and holds through buffering, pause and seek', async () => {
  const h = setup();
  const clocks = [];
  let readClock;
  const playback = h.controller.play(base64, { ...h.options, onClock: (clock, read) => { clocks.push(clock); readClock = read; } });
  const audio = h.elements[0];
  audio.dispatchEvent(new Event('waiting'));
  assert.equal(clocks.length, 0);
  audio.dispatchEvent(new Event('playing'));
  audio.currentTime = .1;
  assert.equal(readClock().position, .1);
  audio.dispatchEvent(new Event('waiting'));
  audio.currentTime = .13;
  assert.equal(readClock().state, 'waiting');
  assert.equal(readClock().position, .1);
  audio.dispatchEvent(new Event('playing'));
  assert.equal(h.counts().lips, 1);
  audio.pause();
  audio.dispatchEvent(new Event('pause'));
  audio.currentTime = .20;
  audio.dispatchEvent(new Event('seeking'));
  assert.equal(readClock().state, 'seeking');
  audio.currentTime = .21;
  assert.equal(readClock().position, .20);
  audio.dispatchEvent(new Event('seeked'));
  assert.equal(readClock().state, 'paused');
  assert.equal(readClock().position, .21);
  audio.paused = false;
  audio.dispatchEvent(new Event('playing'));
  audio.currentTime = .25;
  audio.dispatchEvent(new Event('ended'));
  await playback;
  assert.deepEqual(clocks.map(clock => clock.state), ['playing','waiting','playing','paused','seeking','paused','playing','ended']);
  assert.equal(readClock().position, .25);
  assert.equal(readClock().duration, .25);
});
test('reply intent is bounded and silent text never acquires a speech clock', () => {
  assert.equal(classifyWhiteDragonReply('你好，见到你很高兴。'), 'greet');
  assert.equal(classifyWhiteDragonReply('第一，确定问题。'), 'explain');
  assert.equal(classifyWhiteDragonReply('你想先看哪个例子？'), 'question');
  assert.equal(classifyWhiteDragonReply('明白了。'), 'confirm');
  assert.equal(classifyWhiteDragonReply('这段时间确实不容易。', ['happy', 'concerned']), 'concern');
  assert.equal(classifyWhiteDragonReply('太棒了！'), 'happy');
  assert.equal(classifyWhiteDragonReply('```bash\nsudo rm whatever\n```', ['happy']), null);
  assert.equal(classifyWhiteDragonReply('！？'), null);
  let accepted = 'first';
  const cues = new WhiteDragonDialogueCues(id => id === accepted);
  const first = cues.start('first', '第一，确定问题。');
  cues.text(first);
  assert.equal(cues.sample().source, 'text');
  assert.equal(cues.sample().intent, 'explain');
  assert.equal(Object.hasOwn(cues.sample(), 'position'), false);
  assert.equal(JSON.stringify(cues.sample()).includes('确定问题'), false);
  const second = cues.start('first', '第二，先用小例子。');
  assert.ok(second.playbackEpoch > first.playbackEpoch);
  const live = { state: 'playing', position: .2, duration: 2 };
  cues.audio(second, live, () => ({ ...live }));
  live.position = .7;
  assert.equal(cues.getSnapshot().position, .2);
  assert.equal(cues.sample().position, .7);
  cues.audio(first, { ...live, state: 'ended' }, () => live);
  assert.equal(cues.sample().segmentId, second.segmentId);
  accepted = 'other';
  cues.discardStale();
  assert.equal(cues.sample(), null);
  const third = cues.start('other', '好的。');
  cues.text(third);
  cues.stop();
  cues.audio(third, live, () => live);
  assert.equal(cues.sample(), null);
  assert.equal(cues.start('other', '迟到的回复。'), null);
});
test('unsupported RMS data does not interrupt media element playback', async () => {
  const bytes = Buffer.from('unsupported PCM');
  const h = setup(undefined, bytes.length);
  const playback = h.controller.play(bytes.toString('base64'), h.options);
  h.elements[0].dispatchEvent(new Event('playing'));
  assert.equal(h.controller.getRms(), 0);
  h.elements[0].dispatchEvent(new Event('ended'));
  await playback;
  assert.deepEqual(h.errors, []);
  assert.equal(h.reports.at(-1).stage, 'ended');
});
test('queued playback is sequential and cancellation cannot let stale completion release the new queue', async () => {
  const queue = new TaskQueue(0); const order = []; let oldResolve; let newResolve;
  queue.addTask(() => { order.push('old'); return new Promise((r) => { oldResolve = r; }); }); queue.clearQueue();
  queue.addTask(() => { order.push('new'); return new Promise((r) => { newResolve = r; }); }); oldResolve(); await turn();
  queue.addTask(async () => { order.push('third'); }); assert.deepEqual(order, ['old', 'new']); newResolve(); await queue.waitForCompletion(); assert.deepEqual(order, ['old', 'new', 'third']);
});
test('WAV decoding and SDK in-memory lip sync need no fetch or data URL', () => {
  const bytes = wav(); const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length); const pcm = parseWavPCM(buffer);
  assert.equal(pcm.sampleRate, 16000); assert.equal(pcm.samples, 4); assert.deepEqual(Array.from(pcm.channels[0]).slice(0, 3), [0, 0.5, -1]);
  const handler = new LAppWavFileHandler(); assert.equal(handler.startBuffer(buffer), true); handler.update(3 / 16000); assert.ok(handler.getRms() > 0); handler.releasePcmData(); handler.update(1); assert.equal(handler.getRms(), 0);
});
test('truncated or unsupported WAV is rejected with no allocation beyond its bounds', () => {
  assert.throws(() => parseWavPCM(new ArrayBuffer(12)), /WAV_SIZE/); const bytes = wav(); bytes.writeUInt32LE(999999, 40); const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length); assert.throws(() => parseWavPCM(buffer), /WAV_CHUNK/);
});
