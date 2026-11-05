import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import ts from 'typescript';
import { resolve, dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { webSearchModule } from './helpers/electron-harness.mjs';

async function petHarness() {
  const handlers = new Map(); const windowEvents = new Map(); const displayEvents = new Map();
  const network = []; const dialogs = []; const switches = []; const sent = []; const status = [];
  let window; let menu; let dialogResponse = 0;
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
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
    app: { whenReady: () => Promise.resolve(), setName() {}, on() {}, quit() { window.quit = true; }, commandLine: { appendSwitch: (...args) => switches.push(args) } },
    BrowserWindow: Window, Menu: { buildFromTemplate(template) { menu = template; return { popup() {} }; } },
    screen: { getPrimaryDisplay: () => ({ workArea: area }), getDisplayMatching: () => ({ workArea: area }), on: (name, callback) => displayEvents.set(name, callback) },
    dialog: { async showMessageBox(_parent, options) { dialogs.push(options); return { response: dialogResponse }; } },
    ipcMain: { handle(name, callback) { handlers.set(name, callback); }, on(name, callback) { windowEvents.set(name, callback); } },
    session: { defaultSession: { setPermissionRequestHandler(fn) { windowEvents.set('permission', fn); }, setPermissionCheckHandler() {}, setDisplayMediaRequestHandler() {}, webRequest: { onBeforeRequest() {}, onBeforeSendHeaders() {} } } },
  };
  const requireMock = (name) => {
    if (name === 'electron') return electron;
    if (name === 'node:fs') return { statSync: () => ({ isFile: () => true, uid: 1000, mode: 0o100600, size: 48 }), readFileSync: () => 'fixture_token_only_for_tests_012345678901234567890', mkdirSync() {}, renameSync() {}, writeFileSync(_path, data) { status.push(JSON.parse(data)); } };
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
  vm.runInNewContext(js, { require: requireMock, exports: {}, process: { platform: 'linux', env: { DISPLAY: ':99' }, getuid: () => 1000, pid: 999 }, Buffer, URL, __dirname: resolve('out/main'), queueMicrotask, setInterval: () => ({ unref() {} }) });
  await new Promise((resolve) => setImmediate(resolve)); window.emit('ready-to-show');
  const trusted = { sender: contents, senderFrame: contents.mainFrame };
  return { window, handlers, network, dialogs, switches, sent, status, core, area, displayEvents, windowEvents,
    invoke: (name, ...args) => handlers.get('astra:' + name)(trusted, ...args),
    respond(value) { dialogResponse = value; }, get menu() { return menu; } };
}

test('pet starts transparent and frameless in the primary work-area corner with app-local X11', async () => {
  const h = await petHarness(); const options = h.window.options;
  assert.equal(options.transparent, true); assert.equal(options.frame, false); assert.equal(options.hasShadow, false);
  assert.equal(options.resizable, false); assert.equal(options.backgroundColor, '#00000000');
  assert.deepEqual(h.switches[0], ['ozone-platform', 'x11']);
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
  assert.equal((await h.invoke('pet-chat', { open: true })).error_code, 'INVALID_PARAMS');
  assert.equal((await h.invoke('pet-pin', 'true')).error_code, 'INVALID_PARAMS');
  assert.equal((await h.invoke('pet-menu', { command: 'id' })).error_code, 'INVALID_PARAMS');
  assert.deepEqual(h.window.bounds, before); assert.equal(h.network.length, 0);
});

test('dragging an expanded left-corner panel starts from its displayed bounds', async () => {
  const h = await petHarness(); await h.invoke('pet-snap', 'top-left'); await h.invoke('pet-chat', true);
  const displayed = { ...h.window.bounds }; await h.invoke('pet-move', { dx: 50, dy: 20 });
  assert.equal(h.window.bounds.x, displayed.x + 50); assert.equal(h.window.bounds.y, displayed.y + 20);
  const right = h.window.bounds.x + h.window.bounds.width;
  await h.invoke('pet-chat', false); assert.equal(h.window.bounds.x + h.window.bounds.width, right);
});

test('all presentation IPC still rejects subframes and foreign renderers', async () => {
  const h = await petHarness();
  for (const name of ['pet-state','pet-chat','pet-move','pet-snap','pet-pin','pet-menu']) {
    const result = await h.handlers.get('astra:' + name)({ sender: h.window.webContents, senderFrame: { url: h.window.webContents.mainFrame.url } });
    assert.equal(result.error_code, 'UNTRUSTED_SENDER');
  }
  assert.equal(h.network.length, 0);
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
