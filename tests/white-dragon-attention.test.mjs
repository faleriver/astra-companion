import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/renderer/src/utils/white-dragon-attention.ts', import.meta.url), 'utf8');
function load(storage) {
  const exports = {};
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, { exports, localStorage: storage });
  return exports;
}

const profile = { desktopIdleEligible: true, mode: 'natural', focus: 'rest', reducedMotion: false, activity: 'idle' };
const context = { enabled: true, visible: true, busy: false, pendingApproval: false };

test('only a visible, idle natural-mode pet can start an unsolicited cue', () => {
  const { canWhiteDragonNudge: allowed } = load();
  assert.equal(allowed(profile, context), true);
  for (const override of [
    { desktopIdleEligible: false }, { mode: 'quiet' }, { mode: 'off' }, { focus: 'work' },
    { reducedMotion: true }, { activity: 'speaking' }, { activity: 'thinking' }, { activity: 'listening' },
  ]) assert.equal(allowed({ ...profile, ...override }, context), false);
  for (const override of [
    { enabled: false }, { visible: false }, { busy: true }, { pendingApproval: true },
  ]) assert.equal(allowed(profile, { ...context, ...override }), false);
});

test('quiet interval and cooldown keep cues spaced out and avoid immediate repetitions', () => {
  const { WhiteDragonAttentionClock } = load();
  const clock = new WhiteDragonAttentionClock(() => 0);
  const emitted = [];
  for (let now = 0; now <= 180000; now += 1000) {
    const cue = clock.tick(now, true);
    if (cue) emitted.push([now, cue.gesture]);
  }
  assert.deepEqual(emitted, [[35000, 'peek'], [103000, 'flutter'], [171000, 'peek']]);
});

test('work interruption and a suspended timer wait for a fresh quiet interval', () => {
  const { WhiteDragonAttentionClock } = load();
  const clock = new WhiteDragonAttentionClock(() => 0);
  for (let now = 0; now <= 34000; now += 1000) assert.equal(clock.tick(now, true), null);
  assert.equal(clock.tick(35000, false), null);
  assert.equal(clock.tick(36000, true), null);
  assert.equal(clock.tick(120000, true), null);
  for (let now = 121000; now < 155000; now += 1000) assert.equal(clock.tick(now, true), null);
  assert.equal(clock.tick(155000, true).gesture, 'peek');
});

test('the local preference stops scheduling independently of an explicit preview', () => {
  const writes = [];
  const { whiteDragonAttention: attention } = load({ getItem: () => 'off', setItem: (...args) => writes.push(args) });
  assert.equal(attention.getSnapshot(), false);
  let notices = 0;
  let previews = 0;
  const stopNotice = attention.subscribe(() => notices++);
  const stopPreview = attention.subscribePreview(() => previews++);
  attention.preview();
  attention.setEnabled(true);
  attention.setEnabled(true);
  stopNotice();
  stopPreview();
  attention.preview();
  assert.equal(previews, 1);
  assert.equal(notices, 1);
  assert.deepEqual(writes, [['astra.white-dragon-attention.v1', 'on']]);
});
