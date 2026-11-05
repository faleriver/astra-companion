import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function fixture(saved = null) {
  const exports = {};
  const source = readFileSync(new URL('../src/renderer/src/utils/desktop-roaming.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports });
  const writes = [], starts = [], stops = [];
  let listener, startResult, snapshotResult, time = 10;
  const controller = new exports.DesktopRoamingController({ getItem: () => saved,
    setItem: (...values) => writes.push(values) }, () => time);
  const state = (runId, moving, extra = {}) => ({ runId, moving, direction: 'left', durationMs: 14000,
    elapsedMs: 0, distancePx: 1000, progress: 0, ...extra });
  const api = {
    petRoamState: () => new Promise(resolve => { snapshotResult = resolve; }),
    onPetRoamChanged: cb => { listener = cb; return () => { listener = null; }; },
    startPetRoam: input => { starts.push(input); return new Promise(resolve => { startResult = resolve; }); },
    stopPetRoam: () => { stops.push(true); return Promise.resolve({ ok: true, data: state(1, false) }); },
  };
  controller.setAllowed(true);
  const disconnect = controller.connect(api);
  return { controller, writes, starts, stops, state, disconnect,
    event: value => listener(value), now: n => { time = n; },
    resolveStart: value => startResult({ ok: true, data: value }),
    resolveSnapshot: value => snapshotResult({ ok: true, data: value }),
  };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('full-width roaming is enabled by default and a saved off preference remains off', () => {
  const h = fixture(); assert.equal(h.controller.getSnapshot().enabled, true);
  const off = fixture('off'); assert.equal(off.controller.start(), false);
  off.controller.setEnabled(true); assert.equal(off.controller.start(), true);
  assert.deepEqual(off.writes, [['astra.desktop-roaming.v1', 'on']]);
});

test('single flight start and duplicate start notifications preserve a continuous gait clock', async () => {
  const h = fixture();
  assert.equal(h.controller.start(), true); assert.equal(h.controller.start(), false);
  h.event(h.state(1, true)); h.now(100); h.resolveStart(h.state(1, true)); await flush();
  assert.equal(h.controller.getSnapshot().receivedAt, 10);
  assert.equal(h.controller.getSnapshot().movement.moving, true); assert.equal(h.starts.length, 1);
  h.resolveSnapshot(h.state(0, false)); await flush();
  assert.equal(h.controller.getSnapshot().movement.moving, true, 'late initial state cannot reset a notified run');
});

test('chat, generation, approval, quiet or hidden eligibility stops native movement and gait', async () => {
  const h = fixture(); h.controller.start(); h.event(h.state(1, true));
  h.controller.setAllowed(false);
  assert.equal(h.controller.getSnapshot().movement.moving, false);
  assert.equal(h.stops.length, 1); assert.equal(h.controller.start(), false);
  h.resolveStart(h.state(1, true)); await flush();
  assert.equal(h.controller.getSnapshot().movement.moving, false);
  h.controller.setAllowed(true); h.event(h.state(1, true));
  assert.equal(h.controller.getSnapshot().movement.moving, false, 'a finished run never revives');
});

test('a click while start is pending still dispatches stop and ignores late response', async () => {
  const h = fixture(); h.controller.start(); h.controller.stop();
  h.resolveStart(h.state(1, true)); await flush();
  assert.equal(h.stops.length, 1); assert.notEqual(h.controller.getSnapshot().movement?.moving, true);
});

test('off preference and disconnect stop locomotion without touching chat or permission APIs', async () => {
  const h = fixture(); h.controller.start(); h.event(h.state(1, true));
  h.controller.setEnabled(false); await flush();
  assert.equal(h.stops.length, 1); assert.equal(h.controller.getSnapshot().movement.moving, false);
  assert.equal(h.controller.start(), false);
  h.disconnect(); assert.equal(h.controller.start(), false);
  assert.deepEqual(h.writes, [['astra.desktop-roaming.v1', 'off']]);
});

test('stale stop notifications cannot interrupt a newer native walk', async () => {
  const h = fixture(); h.event(h.state(2, true)); h.event(h.state(1, false));
  assert.equal(h.controller.getSnapshot().movement.runId, 2);
  assert.equal(h.controller.getSnapshot().movement.moving, true);
  h.event(h.state(2, false)); h.event(h.state(2, true));
  assert.equal(h.controller.getSnapshot().movement.moving, false);
});

function hookFixture() {
  const exports = {}, events = new Map(), documentEvents = new Map();
  let cleanup, tick, now = 0, busy = false, pending = 0;
  let profile = { mode: 'natural', reducedMotion: false, focus: 'rest', activity: 'idle' };
  const calls = { stops: 0, starts: 0, allowed: [] };
  const notify = {};
  const subscribe = name => fn => { notify[name] = fn; return () => {}; };
  const roaming = {
    setAllowed: value => calls.allowed.push(value), connect: () => () => {},
    subscribe: subscribe('movement'), getSnapshot: () => ({ movement: null }),
    stop: () => calls.stops++, start: () => { calls.starts++; return true; },
  };
  const dependencies = {
    react: { useEffect: fn => { cleanup = fn(); } },
    '@/context/mode-context': { useMode: () => ({ mode: 'pet', chatOpen: false }) },
    '@cubismsdksamples/companionmotion': { companionMotionRuntime: { getProfile: () => profile } },
    '@/utils/companion-status': { companionStatus: { getSnapshot: () => ({ pendingCount: pending }), subscribe: subscribe('approvals') } },
    '@/utils/generation-session': { generationSession: { isBusy: () => busy, subscribe: subscribe('generation') } },
    '@/utils/character-motion': { characterMotionPreferences: { subscribe: subscribe('motion') } },
    '@/utils/desktop-roaming': { desktopRoaming: roaming },
    '@/utils/white-dragon-attention': { whiteDragonAttention: { subscribe: subscribe('attention'), getSnapshot: () => true } },
  };
  const source = readFileSync(new URL('../src/renderer/src/hooks/canvas/use-desktop-roaming.ts', import.meta.url), 'utf8');
  const doc = { visibilityState: 'visible', addEventListener: (name, fn) => documentEvents.set(name, fn), removeEventListener() {} };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports, require: name => dependencies[name], performance: { now: () => now }, document: doc,
    window: { astra: { startPetRoam() {}, onPetRoamChanged() {} },
      addEventListener: (name, fn) => events.set(name, fn), removeEventListener() {},
      setInterval: fn => { tick = fn; return 1; }, clearInterval() {} },
    Math: { random: () => 0 },
  });
  exports.useDesktopRoaming(true, { current: { startTravel: () => true, stopTravel() {} } });
  return { calls, notify, events, documentEvents, doc, cleanup: () => cleanup(),
    update: patch => { profile = { ...profile, ...patch }; },
    focus: value => { profile = { ...profile, focus: value }; events.get('astra-focus')(); },
    tick: time => { now = time; tick(); },
    busy: value => { busy = value; notify.generation(); },
    pending: value => { pending = value; notify.approvals(); },
  };
}

test('repeated three-second focus polls do not cancel walks or starve the autonomous scheduler', () => {
  const h = hookFixture();
  for (let now = 3000; now <= 60000; now += 3000) { h.focus('rest'); h.tick(now); }
  assert.equal(h.calls.stops, 0);
  assert.equal(h.calls.starts, 1);
  h.focus('work'); assert.equal(h.calls.stops, 1); assert.equal(h.calls.allowed.at(-1), false);
  h.focus('work'); assert.equal(h.calls.stops, 1);
  h.focus('rest'); assert.equal(h.calls.stops, 2);
});

test('hook eligibility follows replies, approvals, recording, visibility and reduced motion', () => {
  const h = hookFixture(); assert.equal(h.calls.allowed.at(-1), true);
  h.busy(true); assert.equal(h.calls.allowed.at(-1), false);
  h.busy(false); assert.equal(h.calls.allowed.at(-1), true);
  h.pending(1); assert.equal(h.calls.allowed.at(-1), false);
  h.pending(0); h.update({ activity: 'listening' }); h.tick(250); assert.equal(h.calls.allowed.at(-1), false);
  h.update({ activity: 'idle', reducedMotion: true }); h.notify.motion(); assert.equal(h.calls.allowed.at(-1), false);
  h.update({ reducedMotion: false }); h.doc.visibilityState = 'hidden'; h.documentEvents.get('visibilitychange')();
  assert.equal(h.calls.allowed.at(-1), false);
  h.documentEvents.get('pointerdown')(); assert.equal(h.calls.stops, 1);
});
