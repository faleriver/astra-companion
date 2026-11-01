import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import ts from 'typescript';
import { resolve, dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

async function harness() {
  const handlers = new Map(); const events = new Map(); const network = [];
  const dialogs = []; let dialogResponse = 0;
  const policy = {}; const coreState = { approvals: [{ id: 'request-1', status: 'pending', action: 'app.launch', params: { app_id: 'fixture.desktop' }, params_hash: 'hash-1', expires_at: '2099-01-01T00:00:00Z' }] };
  const contents = { id: 8, mainFrame: { url: pathToFileURL(resolve('out/renderer/index.html')).href }, send() {}, setWindowOpenHandler(fn) { policy.openWindow = fn; }, on(name, fn) { events.set(name, fn); } };
  class Window extends EventEmitter { constructor(options) { super(); this.webContents = contents; policy.windowOptions = options; } loadFile() {} loadURL() {} show() {} close() {} minimize() {} maximize() {} unmaximize() {} isMaximized() { return false; } setBackgroundColor() {} }
  const electron = {
    app: { whenReady: () => Promise.resolve(), setName() {}, on() {}, quit() {} }, BrowserWindow: Window,
    dialog: { async showMessageBox(_parent, opts) { dialogs.push(opts); return { response: dialogResponse }; }, async showOpenDialog() { return { canceled: true, filePaths: [] }; }, async showSaveDialog() { return { canceled: true }; } },
    ipcMain: { handle(name, fn) { handlers.set(name, fn); }, on(name, fn) { events.set(name, fn); } },
    session: { defaultSession: {
      setPermissionRequestHandler(fn) { policy.permission = fn; }, setPermissionCheckHandler(fn) { policy.permissionCheck = fn; }, setDisplayMediaRequestHandler(fn) { policy.display = fn; },
      webRequest: { onBeforeRequest(fn) { policy.before = fn; }, onBeforeSendHeaders(_filter, fn) { policy.headers = fn; } },
    } },
  };
  const requireMock = (name) => {
    if (name === 'electron') return electron;
    if (name === 'node:fs') return { statSync: () => ({ isFile: () => true, uid: process.getuid(), mode: 0o100600, size: 48 }), readFileSync: () => 'fixture_token_only_for_tests_012345678901234567890', writeFileSync() { throw new Error('Unexpected export write'); } };
    if (name === 'node:http') return { request(options, callback) {
      const req = new EventEmitter(); let body = '';
      req.write = (part) => { body += part; }; req.setTimeout = () => req;
      req.destroy = (err) => req.emit('error', err);
      req.end = () => { network.push({ options, body: body ? JSON.parse(body) : null }); const res = new EventEmitter(); res.statusCode = 200; callback(res); queueMicrotask(() => { res.emit('data', Buffer.from(JSON.stringify(options.path === '/api/state' ? { ok: true, data: coreState } : { ok: true, data: {} }))); res.emit('end'); }); };
      return req;
    } };
    if (name === 'node:path') return { join: (...parts) => resolve(...parts), dirname, sep };
    if (name === 'node:url') return { fileURLToPath: (url) => decodeURIComponent(url.pathname) };
    throw new Error(`Unexpected dependency ${name}`);
  };
  const source = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { require: requireMock, exports: {}, process, Buffer, URL, __dirname: resolve('out/main'), queueMicrotask, setInterval: () => ({ unref() {} }) });
  await new Promise((r) => setImmediate(r));
  const trusted = { sender: contents, senderFrame: contents.mainFrame };
  return { handlers, events, network, dialogs, policy, contents, trusted, invoke: (channel, ...args) => handlers.get(channel)(trusted, ...args), respond: (value) => { dialogResponse = value; } };
}

test('privileged handlers reject a different renderer and even a same-origin subframe', async () => {
  const h = await harness();
  const badSender = await h.handlers.get('astra:state')({ sender: { id: 9 }, senderFrame: h.contents.mainFrame });
  assert.equal(badSender.error_code, 'UNTRUSTED_SENDER');
  const badFrame = await h.handlers.get('astra:project-grant')({ sender: h.contents, senderFrame: { url: h.contents.mainFrame.url } });
  assert.equal(badFrame.error_code, 'UNTRUSTED_SENDER'); assert.equal(h.network.length, 0);
});
test('no generic action, shell or file-path IPC capability is registered', async () => {
  const h = await harness();
  for (const channel of ['astra:action', 'shell-exec', 'get-screen-capture', 'read-file', 'write-file', 'approve']) assert.equal(h.handlers.has(channel), false);
  const result = await h.invoke('astra:project-grant', { path: '/etc' });
  assert.equal(result.error_code, 'CANCELLED'); assert.equal(h.network.length, 0);
});
test('forged approval hash cannot open a confirmation or execute an action', async () => {
  const h = await harness(); const result = await h.invoke('astra:approval-resolve', 'request-1', true, 'different-hash');
  assert.equal(result.error_code, 'STALE_APPROVAL'); assert.equal(h.dialogs.length, 0);
  assert.equal(h.network.filter((entry) => entry.options.path === '/api/action').length, 0);
});
test('native confirmation defaults to denial and canonical parameters are displayed', async () => {
  const h = await harness(); await h.invoke('astra:approval-resolve', 'request-1', true, 'hash-1');
  assert.equal(h.dialogs[0].defaultId, 0); assert.equal(h.dialogs[0].cancelId, 0);
  assert.match(h.dialogs[0].detail, /fixture.desktop/);
  assert.equal(h.network.at(-1).body.params.approve, false);
});
test('a positive native decision binds request id and parameter hash', async () => {
  const h = await harness(); h.respond(1); await h.invoke('astra:approval-resolve', 'request-1', true, 'hash-1');
  assert.equal(h.network.at(-1).body.params.approve, true); assert.equal(h.network.at(-1).body.params.params_hash, 'hash-1');
  assert.equal(h.network.at(-1).body.params.request_id, 'request-1');
});
test('microphone is off initially, requires native consent, and never permits video', async () => {
  const h = await harness(); let granted;
  h.policy.permission(h.contents, 'media', (value) => { granted = value; }, { mediaTypes: ['audio'] }); assert.equal(granted, false);
  h.respond(1); assert.equal(await h.invoke('astra:microphone', true), true);
  h.policy.permission(h.contents, 'media', (value) => { granted = value; }, { mediaTypes: ['audio'] }); assert.equal(granted, true);
  h.policy.permission(h.contents, 'media', (value) => { granted = value; }, { mediaTypes: ['audio', 'video'] }); assert.equal(granted, false);
  await h.invoke('astra:microphone', false);
  h.policy.permission(h.contents, 'media', (value) => { granted = value; }, { mediaTypes: ['audio'] }); assert.equal(granted, false);
});
test('network blocks cloud origins and backend credentials are scoped to the owned window', async () => {
  const h = await harness(); let decision;
  h.policy.before({ url: 'file:///etc/passwd' }, (value) => { decision = value; }); assert.equal(decision.cancel, true);
  h.policy.before({ url: pathToFileURL(resolve('out/renderer/index.html')).href }, (value) => { decision = value; }); assert.equal(decision.cancel, false);
  h.policy.before({ url: 'https://attacker.invalid/collect' }, (value) => { decision = value; }); assert.equal(decision.cancel, true);
  h.policy.before({ url: 'http://127.0.0.1:12393/ac1/status' }, (value) => { decision = value; }); assert.equal(decision.cancel, false);
  h.policy.headers({ webContentsId: 9, requestHeaders: {} }, (value) => { decision = value; }); assert.equal(decision.cancel, true);
  h.policy.headers({ webContentsId: 8, requestHeaders: {} }, (value) => { decision = value; }); assert.equal(decision.requestHeaders.Origin, 'http://astra.localhost');
});
test('window runs sandboxed and navigation, popups and screen capture are denied', async () => {
  const h = await harness(); const prefs = h.policy.windowOptions.webPreferences;
  assert.equal(prefs.sandbox, true); assert.equal(prefs.contextIsolation, true); assert.equal(prefs.nodeIntegration, false); assert.equal(prefs.webSecurity, true);
  assert.equal(h.policy.openWindow({ url: 'https://example.invalid' }).action, 'deny');
  let prevented = false; h.events.get('will-navigate')({ preventDefault() { prevented = true; } }); assert.equal(prevented, true);
  let capture; h.policy.display({}, (value) => { capture = value; }); assert.equal(Object.keys(capture).length, 0);
});
test('preload only exposes named functions, never raw IPC, capture or credentials', () => {
  const exposed = {};
  const source = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(js, { exports: {}, process: { platform: 'linux' }, require: (name) => { assert.equal(name, 'electron'); return { contextBridge: { exposeInMainWorld(key, value) { exposed[key] = value; } }, ipcRenderer: { invoke() {}, send() {}, on() {}, removeListener() {} } }; } });
  assert.equal(typeof exposed.astra.resolveApproval, 'function');
  for (const object of Object.values(exposed)) for (const key of ['ipcRenderer', 'invoke', 'send', 'desktopCapturer', 'token', 'readFile', 'shell']) assert.equal(key in object, false);
});
