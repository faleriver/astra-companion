import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import ts from 'typescript';
import { resolve, dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isIP } from 'node:net';

export function webSearchModule() {
  const source = readFileSync(new URL('../../src/shared/web-search.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(js, { exports, URL });
  return exports;
}

export async function harness() {
  const handlers = new Map(); const events = new Map(); const network = [];
  const dialogs = []; let dialogResponse = 0;
  const opened = []; const hostLookups = [];
  let addresses = [{ address: '93.184.216.34', family: 4 }];
  const policy = {}; const coreState = { approvals: [{ id: 'request-1', status: 'pending', action: 'app.launch', params: { app_id: 'fixture.desktop' }, params_hash: 'hash-1', expires_at: '2099-01-01T00:00:00Z' }] };
  const contents = { id: 8, mainFrame: { url: pathToFileURL(resolve('out/renderer/index.html')).href }, send() {}, setWindowOpenHandler(fn) { policy.openWindow = fn; }, on(name, fn) { events.set(name, fn); } };
  class Window extends EventEmitter { constructor(options) { super(); this.webContents = contents; policy.windowOptions = options; } loadFile() {} loadURL() {} show() {} close() {} minimize() {} maximize() {} unmaximize() {} isMaximized() { return false; } setBackgroundColor() {} }
  const electron = {
    app: { whenReady: () => Promise.resolve(), setName() {}, on() {}, quit() {} }, BrowserWindow: Window,
    dialog: { async showMessageBox(_parent, opts) { dialogs.push(opts); return { response: dialogResponse }; }, async showOpenDialog() { return { canceled: true, filePaths: [] }; }, async showSaveDialog() { return { canceled: true }; } },
    ipcMain: { handle(name, fn) { handlers.set(name, fn); }, on(name, fn) { events.set(name, fn); } },
    shell: { async openExternal(url) { opened.push(url); } },
    session: { defaultSession: {
      setPermissionRequestHandler(fn) { policy.permission = fn; }, setPermissionCheckHandler(fn) { policy.permissionCheck = fn; }, setDisplayMediaRequestHandler(fn) { policy.display = fn; },
      webRequest: { onBeforeRequest(fn) { policy.before = fn; }, onBeforeSendHeaders(_filter, fn) { policy.headers = fn; } },
    } },
  };
  const requireMock = (name) => {
    if (name === 'electron') return electron;
    if (name === 'node:fs') return { statSync: () => ({ isFile: () => true, uid: process.getuid(), mode: 0o100600, size: 48 }), readFileSync: () => 'fixture_token_only_for_tests_012345678901234567890', writeFileSync() { throw new Error('Unexpected export write'); } };
    if (name === 'node:http') return { request(options, callback) {
      const req = new EventEmitter(); let body = ''; let timeout;
      req.write = (part) => { body += part; }; req.setTimeout = (value) => {timeout=value; return req;};
      req.destroy = (err) => req.emit('error', err);
      req.end = () => { network.push({ options, body: body ? JSON.parse(body) : null, timeout }); const res = new EventEmitter(); res.statusCode = 200; callback(res); queueMicrotask(() => { res.emit('data', Buffer.from(JSON.stringify(options.path === '/api/state' ? { ok: true, data: coreState } : { ok: true, data: {} }))); res.emit('end'); }); };
      return req;
    } };
    if (name === 'node:path') return { join: (...parts) => resolve(...parts), dirname, sep };
    if (name === 'node:url') return { fileURLToPath: (url) => decodeURIComponent(url.pathname) };
    if (name === 'node:net') return { isIP };
    if (name === 'node:dns/promises') return { async lookup(host) { hostLookups.push(host); return addresses; } };
    if (name === '../shared/web-search') return webSearchModule();
    throw new Error(`Unexpected dependency ${name}`);
  };
  const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { require: requireMock, exports: {}, process, Buffer, URL, __dirname: resolve('out/main'), queueMicrotask, setInterval: () => ({ unref() {} }) });
  await new Promise((r) => setImmediate(r));
  const trusted = { sender: contents, senderFrame: contents.mainFrame };
  return { state:coreState, handlers, events, network, dialogs, policy, contents, trusted, opened, hostLookups,
    invoke: (channel, ...args) => handlers.get(channel)(trusted, ...args),
    respond: (value) => { dialogResponse = value; }, resolveTo(value) { addresses = value; } };
}

