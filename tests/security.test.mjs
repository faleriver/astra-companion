import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import ts from 'typescript';
import { resolve, dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { harness } from './helpers/electron-harness.mjs';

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
