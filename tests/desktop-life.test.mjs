import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(path, dependencies = {}, globals = {}) {
  const source = readFileSync(new URL(`../src/renderer/src/${path}.ts`, import.meta.url), 'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { exports, require: name => {
    assert.ok(name in dependencies, `unexpected dependency ${name}`); return dependencies[name];
  }, ...globals });
  return exports;
}
const preferences = load('utils/desktop-life-preferences');
const { DesktopLifePlanner, DesktopLifeTodoTracker } = load('hooks/canvas/use-desktop-life', {
  react: {}, '../../utils/desktop-life-preferences': preferences,
});
const prefs = patch => {
  const store = new preferences.DesktopLifePreferenceStore(); store.update(patch ?? {}); return store.getSnapshot();
};
const world = patch => ({ petBounds: { x: 300, y: 300, width: 300, height: 500 },
  workArea: { x: 0, y: 0, width: 1920, height: 1080 },
  capabilities: { windows: 'full', passThrough: true }, surfaces: [], ...patch });
const tick = (planner, change = {}) => planner.tick({ world: world(), preferences: prefs(),
  focus: 'off', chatOpen: false, now: 10000, ...change });
const plain = value => JSON.parse(JSON.stringify(value));

test('local preferences round-trip negative monitor positions and reject malformed fields without touching voice', () => {
  const values = new Map([['voice_enabled', 'false']]);
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const first = new preferences.DesktopLifePreferenceStore(storage);
  first.update({ docking: 'screen-edge', edge: 'left', workCorner: 'top-left', autoYield: false });
  first.remember({ x: -1700, y: -120 });
  const second = new preferences.DesktopLifePreferenceStore(storage);
  assert.equal(second.getSnapshot().docking, 'screen-edge');
  assert.deepEqual(plain(second.getSnapshot().rememberedPosition), { x: -1700, y: -120 });
  second.update({ docking: 'invented', edge: 'north', autoYield: 'yes', rememberedPosition: { x: NaN, y: 0 }, voice_enabled: true });
  assert.equal(second.getSnapshot().docking, 'screen-edge');
  assert.equal(second.getSnapshot().autoYield, false);
  assert.deepEqual(plain(second.getSnapshot().rememberedPosition), { x: -1700, y: -120 });
  assert.equal(values.get('voice_enabled'), 'false');
  assert.equal(JSON.parse(values.get(preferences.desktopLifePreferenceKey)).voice_enabled, undefined);
});

test('blocked or malformed storage keeps a usable in-memory preference and stable subscriptions', () => {
  const invalid = new preferences.DesktopLifePreferenceStore({ getItem: () => '{', setItem: () => { throw new Error(); } });
  let changes = 0;
  const stop = invalid.subscribe(() => changes++);
  invalid.update({ followChat: false }); invalid.update({ followChat: false });
  assert.equal(invalid.getSnapshot().followChat, false); assert.equal(changes, 1);
  stop(); invalid.update({ followChat: true }); assert.equal(changes, 1);
  const future = new preferences.DesktopLifePreferenceStore({ getItem: () => '{"version":99,"autoYield":false}', setItem() {} });
  assert.equal(future.getSnapshot().autoYield, true);
});

test('work retreat remembers the original position once and restores it after work without a teleport', () => {
  const planner = new DesktopLifePlanner();
  tick(planner);
  const retreat = tick(planner, { focus: 'work', now: 11000 });
  assert.deepEqual(plain(retreat.remember), { x: 300, y: 300 });
  assert.equal(retreat.move.kind, 'retreat');
  assert.deepEqual(plain({ x: retreat.move.x, y: retreat.move.y }), { x: 1608, y: 568 });
  assert.ok(retreat.move.durationMs >= 900 && retreat.move.durationMs <= 4200);
  assert.equal(tick(planner, { focus: 'work', now: 12000 }).move, undefined);
  const finish = tick(planner, { now: 16000, world: world({ petBounds: { x: 1608, y: 568, width: 300, height: 500 } }) });
  assert.equal(finish.move.kind, 'restore');
  assert.deepEqual(plain({ x: finish.move.x, y: finish.move.y }), { x: 300, y: 300 });
  const moving = tick(planner, { now: 16500, world: world({ petBounds: { x: 1200, y: 500, width: 300, height: 500 } }) });
  assert.equal(moving.remember, undefined, 'never overwrite remembered position with a movement midpoint');
});

test('rapid work cancellation cancels an in-flight retreat even before its first position update', () => {
  const planner = new DesktopLifePlanner(); tick(planner);
  tick(planner, { focus: 'work', now: 11000 });
  const restore = tick(planner, { focus: 'off', now: 11020 });
  assert.equal(restore.move.kind, 'restore');
  assert.equal(restore.move.x, 300);
  assert.equal(restore.move.y, 300);
});

test('expanded chat holds its native anchor and defers both work restoration and docking', () => {
  const planner = new DesktopLifePlanner(); tick(planner);
  const retreat = tick(planner, { focus: 'work', now: 11000 });
  const parked = world({ petBounds: { ...world().petBounds, x: retreat.move.x, y: retreat.move.y } });
  assert.deepEqual(plain(tick(planner, { world: parked, chatOpen: true, now: 17000,
    preferences: prefs({ docking: 'screen-edge', edge: 'left' }) })), {});
  const close = tick(planner, { world: parked, now: 18000 });
  assert.equal(close.move.kind, 'restore');
  assert.equal(close.move.x, 300);
  const initialChat = new DesktopLifePlanner();
  assert.equal(tick(initialChat, { focus: 'work', chatOpen: true }).move, undefined);
});

test('explicit return uses the same movement guard and negative-monitor destinations stay within the work area', () => {
  const planner = new DesktopLifePlanner(); tick(planner);
  const destination = { x: -1800, y: -100 };
  const negative = world({ workArea: { x: -1920, y: -200, width: 1920, height: 1080 },
    petBounds: { x: -800, y: 300, width: 300, height: 500 } });
  const move = planner.restore(destination, negative, 11000);
  assert.equal(move.kind, 'restore'); assert.equal(move.x, -1800); assert.equal(move.y, -100);
  const midpoint = tick(planner, { world: negative, now: 11500, preferences: prefs({ rememberedPosition: destination }) });
  assert.equal(midpoint.remember, undefined);
  const clipped = new DesktopLifePlanner().restore({ x: 9000, y: -9999 }, negative, 20000);
  assert.equal(clipped.x, -300); assert.equal(clipped.y, -200);
});

test('nearby-window docking uses geometry only, keeps a gap and never invents unavailable surfaces', () => {
  const setting = prefs({ docking: 'nearby-window' });
  const nearby = world({ surfaces: [{ id: 'opaque-17', kind: 'window', stackIndex: 0,
    bounds: { x: 700, y: 100, width: 800, height: 700 } }] });
  const move = tick(new DesktopLifePlanner(), { world: nearby, preferences: setting }).move;
  assert.equal(move.kind, 'approach'); assert.equal(move.x, 390); assert.equal(move.y, 300);
  assert.ok(move.x + nearby.petBounds.width < nearby.surfaces[0].bounds.x);
  assert.equal(tick(new DesktopLifePlanner(), { preferences: setting,
    world: world({ capabilities: { windows: 'unavailable', passThrough: true } }) }).move, undefined);
  assert.equal(tick(new DesktopLifePlanner(), { preferences: setting, world: world({ surfaces: [{ id: 'full', kind: 'window', stackIndex: 0,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 } }] }) }).move, undefined);
});

test('todo reactions follow an observed pending-to-completed transition exactly once without replaying history', () => {
  const tracker = new DesktopLifeTodoTracker();
  assert.equal(tracker.receive([{ id: 'old', status: 'completed' }, { id: 'a', status: 'pending' }]).length, 0);
  const result = tracker.receive([{ id: 'old', status: 'completed' }, { id: 'a', status: 'completed', title: '写完\n报告' },
    { id: 'a', status: 'completed' }]);
  assert.equal(result.length, 1); assert.equal(result[0].title, '写完报告');
  assert.equal(tracker.receive([{ id: 'a', status: 'completed' }]).length, 0);
  tracker.receive([]);
  assert.equal(tracker.receive([{ id: 'a', status: 'completed' }]).length, 0, 'reappearing history is not a new transition');
  tracker.receive([{ id: 'b', status: 'pending' }]);
  assert.equal(tracker.receive([{ id: 'b', status: 'done' }]).length, 1);
});

test('the mounted hook keeps reading metadata and notifying tasks while movement is busy, then resumes one deferred retreat', async () => {
  const effects = [], intervals = [], cues = [], notices = [], moves = [], input = [];
  let allowed = false, reads = 0;
  const target = new EventTarget(), document = new EventTarget(); document.visibilityState = 'visible';
  const window = Object.assign(target, { setInterval: fn => { intervals.push(fn); return intervals.length; },
    setTimeout: () => 91 });
  class LocalCustomEvent extends Event { constructor(type, init) { super(type); this.detail = init?.detail; } }
  const react = { useRef: value => ({ current: value }), useState: value => [value, () => {}], useEffect: fn => effects.push(fn) };
  const isolatedPreferences = load('utils/desktop-life-preferences');
  const { useDesktopLife, desktopLifeCommandEvent } = load('hooks/canvas/use-desktop-life', {
    react, '../../utils/desktop-life-preferences': isolatedPreferences,
  }, { window, document, performance: { now: () => 10000 }, CustomEvent: LocalCustomEvent,
    clearInterval() {}, clearTimeout() {} });
  const api = { desktopWorldState: async () => { reads++; return { ok: true, data: world() }; },
    movePetTo: async move => { moves.push(move); return { ok: true }; },
    setPetInputEnabled: async enabled => { input.push(enabled); return { ok: true }; } };
  useDesktopLife({ active: true, chatOpen: false, focus: 'work', canMove: () => allowed, api,
    onCue: cue => cues.push(cue), onNotice: message => notices.push(message) });
  const cleanup = effects.map(fn => fn());
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  assert.equal(reads, 1); assert.equal(moves.length, 0); assert.deepEqual(input, [true]);
  target.dispatchEvent(new LocalCustomEvent('astra-core-state', { detail: { focus: 'work', todos: [{ id: 'a', status: 'pending' }] } }));
  target.dispatchEvent(new LocalCustomEvent('astra-core-state', { detail: { focus: 'work', todos: [{ id: 'a', status: 'completed' }] } }));
  await flush();
  assert.equal(notices.length, 1); assert.equal(cues.length, 1); assert.equal(moves.length, 0);
  target.dispatchEvent(new LocalCustomEvent(desktopLifeCommandEvent, { detail: { command: 'preview', scene: 'sit' } }));
  assert.equal(cues.length, 1, 'an authored scene belongs to the root scene player; it must never become a fake listen cue');
  allowed = true; intervals[0](); await flush();
  assert.equal(moves.length, 1); assert.equal(moves[0].kind, 'retreat');
  intervals[0](); await flush(); assert.equal(moves.length, 1, 'a repeated poll must not restart the same move');
  cleanup.reverse().forEach(fn => fn?.());
});
