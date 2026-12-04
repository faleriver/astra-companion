import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import ts from 'typescript';
import { resolve, dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { webSearchModule } from './helpers/electron-harness.mjs';

async function petHarness({ workArea = {}, preference, failPreferenceSave = false } = {}) {
  const handlers = new Map(); const windowEvents = new Map(); const displayEvents = new Map();
  const network = []; const dialogs = []; const switches = []; const sent = []; const status = [];
  let window; let menu; let dialogResponse = 0;
  let now = 100000;
  const timers = new Set();
  class ClockDate extends Date { static now() { return now; } }
  const area = { x: 0, y: 0, width: 1920, height: 1040, ...workArea };
  const profile = resolve('fixture-profile');
  const preferencePath = resolve(profile, 'pet-size.json');
  const preferenceWrites = [];
  const core = { approvals: [] };
  const contents = { id: 8, mainFrame: { url: pathToFileURL(resolve('out/renderer/index.html')).href },
    send: (...args) => sent.push(args), on: (name, fn) => windowEvents.set(name, fn), setWindowOpenHandler() {} };
  class Window extends EventEmitter {
    constructor(options) { super(); this.options = options; this.webContents = contents; this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height }; this.pinned = false; this.loads = 0; window = this; }
    loadFile() { this.loads++; } loadURL() { this.loads++; } show() { this.shown = true; }
    close() { this.destroyed = true; this.emit('closed'); } isDestroyed() { return Boolean(this.destroyed); }
    minimize() {} maximize() { this.maximized = true; }
    unmaximize() { this.maximized = false; } isMaximized() { return Boolean(this.maximized); }
    setBackgroundColor(value) { this.background = value; } setResizable(value) { this.resizable = value; }
    setMinimumSize(width, height) { this.minimum = { width, height }; }
    getBounds() { if (this.destroyed) throw new Error('Window destroyed'); return { ...this.bounds }; } setBounds(bounds) { this.bounds = { ...bounds }; this.emit('move'); }
    setAlwaysOnTop(value) { this.pinned = value; } isAlwaysOnTop() { return this.pinned; }
    getNativeWindowHandle() { const handle = Buffer.alloc(4); handle.writeUInt32LE(1234); return handle; }
  }
  const electron = {
    app: { whenReady: () => Promise.resolve(), getPath: () => profile, setName() {}, on() {}, quit() { window.quit = true; }, commandLine: { appendSwitch: (...args) => switches.push(args) } },
    BrowserWindow: Window, Menu: { buildFromTemplate(template) { menu = template; return { popup() {} }; } },
    screen: { getPrimaryDisplay: () => ({ workArea: area }), getDisplayMatching: () => ({ workArea: area }), on: (name, callback) => displayEvents.set(name, callback) },
    dialog: { async showMessageBox(_parent, options) { dialogs.push(options); return { response: dialogResponse }; } },
    ipcMain: { handle(name, callback) { handlers.set(name, callback); }, on(name, callback) { windowEvents.set(name, callback); } },
    session: { defaultSession: { setPermissionRequestHandler(fn) { windowEvents.set('permission', fn); }, setPermissionCheckHandler() {}, setDisplayMediaRequestHandler() {}, webRequest: { onBeforeRequest() {}, onBeforeSendHeaders() {} } } },
  };
  const requireMock = (name) => {
    if (name === 'electron') return electron;
    if (name === 'node:fs') return {
      statSync: () => ({ isFile: () => true, uid: 1000, mode: 0o100600, size: 48 }),
      readFileSync(path) { return path === preferencePath ? preference : 'fixture_token_only_for_tests_012345678901234567890'; },
      mkdirSync() {}, renameSync(path, destination) {
        if (path.startsWith(`${preferencePath}.`)) assert.equal(destination, preferencePath);
      },
      writeFileSync(path, data, options) {
        if (path.startsWith(`${preferencePath}.`)) {
          if (failPreferenceSave) throw new Error('fixture disk failure');
          assert.equal(options.mode, 0o600);
          preferenceWrites.push(data);
        } else status.push(JSON.parse(data));
      },
    };
    if (name === 'node:path') return { join: (...parts) => resolve(...parts), dirname, sep };
    if (name === 'node:url') return { fileURLToPath: (url) => decodeURIComponent(url.pathname) };
    if (name === 'node:http') return { request(options, callback) {
      const request = new EventEmitter(); let body = ''; request.write = (part) => { body += part; };
      request.setTimeout = () => request; request.destroy = (error) => request.emit('error', error);
      request.end = () => { network.push({ options, body: body ? JSON.parse(body) : null }); const response = new EventEmitter(); response.statusCode = 200; callback(response);
        queueMicrotask(() => { response.emit('data', Buffer.from(JSON.stringify(options.path === '/api/state' ? { ok: true, data: core } : { ok: true, data: {} }))); response.emit('end'); }); };
      return request;
    } };
    if (name === '../shared/web-search') return webSearchModule();
    if (name === 'node:net' || name === 'node:dns/promises') return {};
    throw new Error(`Unexpected dependency ${name}`);
  };
  const source = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { require: requireMock, exports: {}, process: { platform: 'linux', env: { DISPLAY: ':99' }, getuid: () => 1000, pid: 999 }, Buffer, URL, Date: ClockDate, __dirname: resolve('out/main'), queueMicrotask,
    setInterval: (callback, period) => { const timer = { callback, period, unref() {} }; timers.add(timer); return timer; },
    clearInterval: (timer) => timers.delete(timer) });
  await new Promise((resolve) => setImmediate(resolve)); window.emit('ready-to-show');
  const trusted = { sender: contents, senderFrame: contents.mainFrame };
  return { window, handlers, network, dialogs, switches, sent, status, core, area, displayEvents, windowEvents, preferenceWrites,
    advance(ms, step = 1000 / 60) {
      const end = now + ms;
      while (now < end) { now = Math.min(end, now + step); for (const timer of [...timers]) if (timer.period < 100) timer.callback(); }
    },
    activeAnimationTimers: () => [...timers].filter(timer => timer.period < 100).length,
    invoke: (name, ...args) => handlers.get('astra:' + name)(trusted, ...args),
    respond(value) { dialogResponse = value; }, get menu() { return menu; } };
}

test('pet starts transparent and frameless in the primary work-area corner with app-local X11', async () => {
  const h = await petHarness(); const options = h.window.options;
  assert.equal(options.transparent, true); assert.equal(options.frame, false); assert.equal(options.hasShadow, false);
  assert.equal(options.resizable, false); assert.equal(options.backgroundColor, '#00000000');
  assert.ok(h.switches.some(item => item[0] === 'ozone-platform' && item[1] === 'x11'));
  assert.deepEqual(h.window.bounds, { width: 360, height: 520, x: 1544, y: 504 });
  assert.equal(h.window.pinned, true); assert.equal(h.window.shown, true);
  assert.equal(h.status.at(-1).pet.native_window_id, 1234);
  assert.equal(h.status.at(-1).pet.actual_bounds.x, 1544);
  assert.equal(h.status.at(-1).pet.click_through, false);
});

test('opening and collapsing chat keeps the same renderer/session and character bottom-right position', async () => {
  const h = await petHarness(); const before = { ...h.window.bounds }; const contents = h.window.webContents;
  let state = await h.invoke('pet-chat', true); assert.equal(state.data.chatOpen, true);
  assert.equal(h.window.bounds.width, 1060); assert.equal(h.window.bounds.height, 720);
  assert.equal(h.window.bounds.x + h.window.bounds.width, before.x + before.width);
  assert.equal(h.window.bounds.y + h.window.bounds.height, before.y + before.height);
  state = await h.invoke('pet-chat', false); assert.equal(state.data.chatOpen, false);
  assert.deepEqual(h.window.bounds, before); assert.equal(h.window.webContents, contents); assert.equal(h.window.loads, 1);
  assert.equal(h.network.length, 0); assert.equal(h.dialogs.length, 0);
});

test('the extra-large preset gives Figure 2 about one quarter of a full work area and room for chat', async () => {
  const h = await petHarness({ workArea: { height: 1184 }, preference: '{"size":"extra-large"}' });
  const before = { ...h.window.bounds };
  const artRatio = 903 / 1379;
  const artworkHeight = Math.min(before.width * .92 / artRatio, (before.height - 60) / 1.035);
  const coverage = artworkHeight ** 2 * artRatio / (h.area.width * h.area.height);
  assert.ok(coverage >= .249 && coverage <= .252);
  assert.equal(before.width, 664); assert.equal(before.height, 1025);
  assert.equal(before.x + before.width, h.area.width - 16);
  assert.equal(before.y + before.height, h.area.height - 16);
  const opened = (await h.invoke('pet-chat', true)).data;
  assert.equal(opened.size, 'extra-large');
  assert.deepEqual({ ...opened.characterSize }, { width: before.width, height: before.height });
  assert.equal(h.window.bounds.width, before.width + 700);
  assert.equal(h.window.bounds.height, before.height);
  assert.equal(h.window.bounds.x + opened.characterOffset.x, before.x);
  assert.equal(h.window.bounds.y + opened.characterOffset.y, before.y);
  await h.invoke('pet-chat', false);
  assert.deepEqual(h.window.bounds, before); assert.equal(h.window.loads, 1);
  assert.deepEqual(h.preferenceWrites, []);
});

test('the size menu saves only the chosen preset and keeps its selected corner', async () => {
  const h = await petHarness({ preference: '{"size":"bogus"}' });
  await h.invoke('pet-snap', 'top-left');
  await h.invoke('pet-menu');
  const items = h.menu.find(item => item.label === '桌宠大小').submenu;
  assert.deepEqual(Array.from(items, item => item.label), ['标准', '大', '特大']);
  assert.equal(items[0].checked, true);
  items[2].click();
  assert.equal((await h.invoke('pet-state')).data.size, 'extra-large');
  assert.equal(h.window.bounds.x, 16); assert.equal(h.window.bounds.y, 16);
  assert.ok(h.window.bounds.height > 520);
  assert.deepEqual(h.preferenceWrites.map(data => JSON.parse(data)), [{ size: 'extra-large' }]);
  await h.invoke('pet-size', 'extra-large');
  assert.equal(h.preferenceWrites.length, 1);
  const restarted = await petHarness({ preference: h.preferenceWrites[0] });
  assert.equal((await restarted.invoke('pet-state')).data.size, 'extra-large');
  await h.invoke('pet-size', 'standard');
  assert.equal(h.window.bounds.width, 360); assert.equal(h.window.bounds.height, 520);
});

test('extra-large sizing adapts to a small display and dragging keeps the current character anchor', async () => {
  const h = await petHarness({ workArea: { x: -1040, y: -60, width: 1000, height: 700 } });
  await h.invoke('pet-snap', 'top-left');
  await h.invoke('pet-move', { dx: 110, dy: 110 });
  const before = { ...h.window.bounds };
  await h.invoke('pet-size', 'extra-large');
  const enlarged = { ...h.window.bounds };
  assert.ok(enlarged.width > before.width && enlarged.height > before.height);
  assert.equal(enlarged.y + enlarged.height, before.y + before.height);
  assert.ok(Math.abs(enlarged.x + enlarged.width / 2 - before.x - before.width / 2) <= .5);
  const opened = (await h.invoke('pet-chat', true)).data;
  assert.equal(h.window.bounds.x + opened.characterOffset.x, enlarged.x);
  assert.equal(h.window.bounds.y + opened.characterOffset.y, enlarged.y);
  for (const bounds of [enlarged, h.window.bounds]) {
    assert.ok(bounds.x >= h.area.x && bounds.x + bounds.width <= h.area.x + h.area.width);
    assert.ok(bounds.y >= h.area.y && bounds.y + bounds.height <= h.area.y + h.area.height);
  }
  await h.invoke('pet-chat', false);
  assert.deepEqual(h.window.bounds, enlarged);
  Object.assign(h.area, { width: 300, height: 440 });
  h.displayEvents.get('display-metrics-changed')();
  assert.deepEqual(h.window.bounds, h.area);
});

test('a size preference write failure leaves the previous presentation in place', async () => {
  const h = await petHarness({ failPreferenceSave: true });
  const before = { ...h.window.bounds };
  assert.equal((await h.invoke('pet-size', 'extra-large')).error_code, 'PET_SIZE_SAVE_FAILED');
  assert.equal((await h.invoke('pet-state')).data.size, 'standard');
  assert.deepEqual(h.window.bounds, before);
});

test('dragging is bounded, supports negative display origins, and remembered when chat closes', async () => {
  const h = await petHarness(); h.area.x = -1920; await h.invoke('pet-snap', 'bottom-left');
  await h.invoke('pet-move', { dx: -2000, dy: 2000 });
  assert.equal(h.window.bounds.x, -1920); assert.equal(h.window.bounds.y, 520);
  const moved = { ...h.window.bounds }; await h.invoke('pet-chat', true); await h.invoke('pet-chat', false);
  assert.deepEqual(h.window.bounds, moved);
  assert.equal(h.window.bounds.x >= h.area.x, true);
});

test('larger pet and expanded chat remain inside a smaller work area at a negative origin', async () => {
  const h = await petHarness();
  Object.assign(h.area, { x: -430, y: -40, width: 300, height: 440 });
  await h.invoke('pet-snap', 'bottom-right');
  const bounds = { ...h.area };
  assert.deepEqual(h.window.bounds, bounds);
  await h.invoke('pet-chat', true);
  assert.deepEqual(h.window.bounds, bounds);
  await h.invoke('pet-chat', false);
  assert.deepEqual(h.window.bounds, bounds);
});

test('geometry payloads cannot supply arbitrary rectangles, paths or non-finite movement', async () => {
  const h = await petHarness(); const before = { ...h.window.bounds };
  for (const input of [{ dx: NaN, dy: 0 }, { dx: Infinity, dy: 0 }, { dx: 2001, dy: 0 }, { dx: '1', dy: 0 }, { dx: 1 }, { dx: 1, dy: 2, command: 'id' }, null, []]) {
    assert.equal((await h.invoke('pet-move', input)).error_code, 'INVALID_PARAMS');
  }
  assert.equal((await h.invoke('pet-snap', '/etc')).error_code, 'INVALID_PARAMS');
  for (const size of ['huge', '/etc', 'constructor', 1, { size: 'extra-large' }]) {
    assert.equal((await h.invoke('pet-size', size)).error_code, 'INVALID_PARAMS');
  }
  assert.equal((await h.invoke('pet-chat', { open: true })).error_code, 'INVALID_PARAMS');
  assert.equal((await h.invoke('pet-pin', 'true')).error_code, 'INVALID_PARAMS');
  assert.equal((await h.invoke('pet-menu', { command: 'id' })).error_code, 'INVALID_PARAMS');
  assert.deepEqual(h.window.bounds, before); assert.equal(h.network.length, 0);
});

test('dragging an expanded left-corner panel starts from its displayed bounds', async () => {
  const h = await petHarness(); await h.invoke('pet-snap', 'top-left'); await h.invoke('pet-chat', true);
  const offset = (await h.invoke('pet-state')).data.characterOffset;
  const displayed = { ...h.window.bounds }; await h.invoke('pet-move', { dx: 50, dy: 20 });
  assert.equal(h.window.bounds.x, displayed.x + 50); assert.equal(h.window.bounds.y, displayed.y + 20);
  const character = { x: h.window.bounds.x + offset.x, y: h.window.bounds.y + offset.y };
  await h.invoke('pet-chat', false);
  assert.equal(h.window.bounds.x, character.x); assert.equal(h.window.bounds.y, character.y);
});

test('opening chat keeps the character planted at every corner, center and negative origin', async () => {
  for (const origin of [{ x: 0, y: 0 }, { x: -1920, y: -300 }]) {
    for (const corner of ['bottom-left', 'bottom-right', 'top-left', 'top-right', 'center']) {
      const h = await petHarness(); Object.assign(h.area, origin);
      await h.invoke('pet-snap', corner === 'center' ? 'top-left' : corner);
      if (corner === 'center') await h.invoke('pet-move', { dx: 760, dy: 240 });
      const before = { ...h.window.bounds };
      const opened = (await h.invoke('pet-chat', true)).data;
      assert.equal(h.window.bounds.x + opened.characterOffset.x, before.x, `${corner} x`);
      assert.equal(h.window.bounds.y + opened.characterOffset.y, before.y, `${corner} y`);
      assert.ok(h.window.bounds.x >= h.area.x); assert.ok(h.window.bounds.y >= h.area.y);
      assert.ok(h.window.bounds.x + h.window.bounds.width <= h.area.x + h.area.width);
      assert.ok(h.window.bounds.y + h.window.bounds.height <= h.area.y + h.area.height);
      assert.equal(opened.chatSide, corner.endsWith('left') ? 'right' : 'left');
      assert.equal(h.window.bounds.width, 1060);
      await h.invoke('pet-chat', false); assert.deepEqual(h.window.bounds, before);
      const collapsed = (await h.invoke('pet-state')).data;
      assert.equal(collapsed.characterOffset.x, 0); assert.equal(collapsed.characterOffset.y, 0);
      assert.equal(h.window.loads, 1);
    }
  }
});

test('a constrained display shrinks the panel on the roomier side without shifting the character', async () => {
  for (const dimensions of [{ width: 1000, height: 800 }, { width: 300, height: 440 }]) {
    const h = await petHarness(); Object.assign(h.area, { x: -500, y: -150, ...dimensions });
    await h.invoke('pet-snap', 'top-left');
    if (dimensions.width === 1000) await h.invoke('pet-move', { dx: 300, dy: 80 });
    const before = { ...h.window.bounds };
    const opened = (await h.invoke('pet-chat', true)).data;
    assert.equal(h.window.bounds.x + opened.characterOffset.x, before.x);
    assert.equal(h.window.bounds.y + opened.characterOffset.y, before.y);
    assert.ok(h.window.bounds.width <= h.area.width); assert.ok(h.window.bounds.height <= h.area.height);
    if (dimensions.width === 1000) { assert.equal(opened.chatSide, 'right'); assert.equal(h.window.bounds.width, 684); }
    await h.invoke('pet-chat', false); assert.deepEqual(h.window.bounds, before);
  }
});

test('after a full leftward stroll, opening chat expands right without moving the character', async () => {
  const h = await petHarness(); const run = (await h.invoke('pet-roam-start')).data; h.advance(run.durationMs);
  const before = { ...h.window.bounds };
  const opened = (await h.invoke('pet-chat', true)).data;
  assert.equal(opened.chatSide, 'right');
  assert.equal(h.window.bounds.x + opened.characterOffset.x, before.x);
  assert.equal(h.window.bounds.y + opened.characterOffset.y, before.y);
  await h.invoke('pet-chat', false); assert.deepEqual(h.window.bounds, before);
});

test('all presentation IPC still rejects subframes and foreign renderers', async () => {
  const h = await petHarness();
  for (const name of ['pet-state','pet-chat','pet-move','pet-snap','pet-size','pet-pin','pet-menu','pet-roam-start','pet-roam-stop','pet-roam-state']) {
    const result = await h.handlers.get('astra:' + name)({ sender: h.window.webContents, senderFrame: { url: h.window.webContents.mainFrame.url } });
    assert.equal(result.error_code, 'UNTRUSTED_SENDER');
  }
  assert.equal(h.network.length, 0);
});

test('a desktop stroll traverses the complete available width with gentle acceleration and no per-frame status writes', async () => {
  const h = await petHarness();
  const before = { ...h.window.bounds };
  const started = await h.invoke('pet-roam-start');
  assert.equal(started.ok, true); assert.equal(started.data.direction, 'left');
  assert.equal(started.data.distancePx, before.x - 16); assert.equal(started.data.runId, 1);
  assert.equal(h.activeAnimationTimers(), 1);
  const writes = h.status.length, events = h.sent.length;
  h.advance(200); const first = h.window.bounds.x;
  h.advance(200); const second = h.window.bounds.x;
  assert.ok(before.x - first < first - second, 'take-off smoothly accelerates');
  assert.equal(h.status.length, writes); assert.equal(h.sent.length, events);
  assert.equal(h.window.bounds.y, before.y);
  h.advance(started.data.durationMs - 400);
  assert.equal(h.window.bounds.x, 16); assert.equal(h.window.bounds.y, before.y);
  const final = (await h.invoke('pet-roam-state')).data;
  assert.equal(final.progress, 1); assert.equal(final.reason, 'complete'); assert.equal(final.moving, false);
  assert.equal(h.activeAnimationTimers(), 0); assert.equal(h.status.length, writes + 1);
  assert.equal(h.sent.length, events + 1); assert.equal(h.window.loads, 1);
  assert.equal(h.network.length, 0); assert.equal(h.dialogs.length, 0);
  const back = (await h.invoke('pet-roam-start')).data;
  assert.equal(back.direction, 'right'); assert.equal(back.runId, 2);
  h.advance(back.durationMs); assert.equal(h.window.bounds.x, before.x);
});

test('stroll is bounded at a negative display origin and preserves user-selected height', async () => {
  const h = await petHarness();
  Object.assign(h.area, { x: -1920, y: -300 });
  await h.invoke('pet-snap', 'top-left');
  await h.invoke('pet-move', { dx: 100, dy: 110 });
  const y = h.window.bounds.y;
  const started = (await h.invoke('pet-roam-start', { direction: 'right' })).data;
  let previousX = h.window.bounds.x;
  for (let elapsed = 0; elapsed < started.durationMs; elapsed += 100) {
    h.advance(100); const bounds = h.window.bounds;
    assert.ok(bounds.x >= previousX); assert.ok(bounds.x >= h.area.x);
    assert.ok(bounds.x + bounds.width <= h.area.x + h.area.width);
    assert.equal(bounds.y, y); previousX = bounds.x;
  }
  assert.equal(h.window.bounds.x, h.area.x + h.area.width - h.window.bounds.width - 16);
});

test('chat open, dragging and presentation changes cancel a stroll without replacing the renderer', async () => {
  for (const interrupt of [
    h => h.invoke('pet-chat', true), h => h.invoke('pet-move', { dx: 1, dy: 2 }),
    h => h.invoke('mode', 'window'), h => h.invoke('pet-snap', 'top-left'),
    h => h.window.setBounds({ ...h.window.bounds, x: h.window.bounds.x - 7 }),
    h => h.window.emit('minimize'), h => h.window.emit('resize'),
    h => h.displayEvents.get('display-removed')(),
    h => h.windowEvents.get('did-finish-load')(),
    h => h.windowEvents.get('render-process-gone')({}, { reason: 'crashed' }),
    h => h.invoke('pet-roam-stop'),
  ]) {
    const h = await petHarness(); await h.invoke('pet-roam-start'); h.advance(1000);
    await interrupt(h);
    assert.equal((await h.invoke('pet-roam-state')).data.moving, false);
    assert.equal(h.activeAnimationTimers(), 0);
    const interrupted = { ...h.window.bounds }; h.advance(10000);
    assert.deepEqual(h.window.bounds, interrupted); assert.equal(h.window.loads, 1);
  }
});

test('a suspended timer stops in place instead of teleporting or replaying motion', async () => {
  const h = await petHarness(); await h.invoke('pet-roam-start'); h.advance(1000);
  const before = { ...h.window.bounds }; h.advance(10000, 10000);
  assert.deepEqual(h.window.bounds, before);
  assert.equal((await h.invoke('pet-roam-state')).data.reason, 'suspended');
  assert.equal(h.activeAnimationTimers(), 0);
});

test('stroll commands reject invalid payloads, open chat, ordinary mode and insufficient space', async () => {
  const h = await petHarness();
  for (const value of [null, [], 'left', { direction: 'up' }, { direction: 1 }, { direction: 'left', x: 99999 }, { speed: 100000 }, { command: 'id' }]) {
    assert.equal((await h.invoke('pet-roam-start', value)).error_code, 'INVALID_PARAMS');
  }
  assert.equal((await h.invoke('pet-roam-stop', { command: 'id' })).error_code, 'INVALID_PARAMS');
  assert.equal((await h.invoke('pet-roam-state', { path: '/' })).error_code, 'INVALID_PARAMS');
  await h.invoke('pet-chat', true);
  assert.equal((await h.invoke('pet-roam-start')).error_code, 'CHAT_OPEN');
  await h.invoke('mode', 'window');
  assert.equal((await h.invoke('pet-roam-start')).error_code, 'NOT_PET_MODE');
  await h.invoke('mode', 'pet');
  h.area.width = 360; await h.invoke('pet-snap', 'bottom-right');
  assert.equal((await h.invoke('pet-roam-start')).error_code, 'NO_ROAM_SPACE');
  assert.equal(h.activeAnimationTimers(), 0); assert.equal(h.network.length, 0);
});

test('repeated start requests preserve one route and close releases its timer', async () => {
  const h = await petHarness(); const first = (await h.invoke('pet-roam-start')).data;
  h.advance(2000); const second = (await h.invoke('pet-roam-start', { direction: 'right' })).data;
  assert.equal(second.runId, first.runId); assert.equal(second.direction, first.direction);
  assert.ok(second.elapsedMs >= 1999); assert.ok(second.progress > 0);
  assert.equal(h.activeAnimationTimers(), 1);
  h.window.close(); assert.equal(h.activeAnimationTimers(), 0);
});

test('ordinary window mode restores room for existing controls without replacing the renderer', async () => {
  const h = await petHarness(); const contents = h.window.webContents;
  const ordinary = await h.invoke('mode', 'window'); assert.equal(ordinary.data.mode, 'window');
  assert.equal(h.window.bounds.width, 1360); assert.equal(h.window.bounds.height, 860);
  assert.equal(h.window.resizable, true); assert.equal(h.window.pinned, false); assert.equal(h.window.background, '#111827');
  await h.invoke('mode', 'pet'); assert.equal(h.window.bounds.width, 360); assert.equal(h.window.resizable, false);
  assert.equal(h.window.webContents, contents); assert.equal(h.window.loads, 1); assert.equal(h.dialogs.length, 0);
});

test('menu offers chat, normal window, corner positioning, pinning and explicit exit', async () => {
  const h = await petHarness(); await h.invoke('pet-menu');
  h.menu.find((item) => item.label === '打开聊天面板').click(); assert.equal((await h.invoke('pet-state')).data.chatOpen, true);
  await h.invoke('pet-menu'); h.menu.find((item) => item.label === '桌宠置顶').click(); assert.equal(h.window.pinned, false);
  h.menu.find((item) => item.label === '放在角落').submenu[3].click();
  await h.invoke('pet-chat', false); assert.equal(h.window.bounds.x, 16); assert.equal(h.window.bounds.y, 16);
  h.menu.find((item) => item.label === '退出 Astra').click(); assert.equal(h.window.quit, true);
});

test('a removed display and small work area cannot strand the pet off-screen', async () => {
  const h = await petHarness(); h.area.width = 280; h.area.height = 400;
  h.displayEvents.get('display-removed')(); await h.invoke('pet-chat', true);
  const bounds = h.window.bounds; assert.equal(bounds.width <= 280, true); assert.equal(bounds.height <= 400, true);
  assert.equal(bounds.x >= 0 && bounds.y >= 0, true); assert.equal(bounds.x + bounds.width <= 280, true);
});

test('pet mode retains microphone consent and per-action native denial defaults', async () => {
  const h = await petHarness(); let granted;
  h.windowEvents.get('permission')(h.window.webContents, 'media', (value) => { granted = value; }, { mediaTypes: ['audio'] });
  assert.equal(granted, false); h.respond(1); await h.invoke('microphone', true);
  await h.invoke('pet-chat', true); h.windowEvents.get('permission')(h.window.webContents, 'media', (value) => { granted = value; }, { mediaTypes: ['audio'] });
  assert.equal(granted, true);
  h.core.approvals = [{ id: 'host-1', status: 'pending', action: 'host.exec', params_hash: 'hash-1', params: { command: 'id', as_root: true, timeout_seconds: 5 } }];
  h.respond(0); await h.invoke('approval-resolve', 'host-1', true, 'hash-1');
  assert.equal(h.dialogs.at(-1).defaultId, 0); assert.equal(h.network.at(-1).body.params.approve, false);
  assert.equal(h.network.at(-1).body.params.params_hash, 'hash-1');
});

test('closing the native window records closed status without touching destroyed handles', async () => {
  const h = await petHarness(); assert.doesNotThrow(() => h.window.close());
  assert.equal(h.status.at(-1).closed, true); assert.equal(h.status.at(-1).ready_to_show, false);
  assert.equal(h.status.at(-1).pet.always_on_top, false);
});
