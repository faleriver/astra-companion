import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import ts from 'typescript';
import { resolve, dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { harness, webSearchModule } from './helpers/electron-harness.mjs';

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

test('web search IPC only accepts a bounded explicit query and never allows a different frame', async () => {
  const h = await harness();
  for (const params of [null, { query: '   ' }, { query: 'a\nb' }, { query: 'x'.repeat(281) },
    { query: 'a', context: 'private' }, { query: 'a', max_results: 6 }, { query: 'a', max_results: 2.5 }]) {
    assert.equal((await h.invoke('astra:web-search', params)).error_code, 'INVALID_PARAMS');
  }
  assert.equal((await h.handlers.get('astra:web-search')({
    sender: h.contents, senderFrame: { url: h.contents.mainFrame.url },
  }, { query: '公开资料' })).error_code, 'UNTRUSTED_SENDER');
  assert.equal(h.network.length, 0);
  assert.equal((await h.invoke('astra:web-search', { query: '  Go 官方文档 ', max_results: 3 })).ok, true);
  assert.deepEqual(h.network.at(-1).body, { action: 'web.search', params: { query: 'Go 官方文档', max_results: 3 } });
});

test('external source opening denies local, private, malformed and credential-bearing URLs before shell launch', async () => {
  const h = await harness();
  for (const url of ['file:///etc/passwd', 'data:text/html,x', 'javascript:alert(1)', 'https://u:p@example.com',
    'https://@example.com', 'https://localhost', 'https://foo.local/', 'http://2130706433', 'http://0x7f000001',
    'http://172.17.0.2', 'http://[::ffff:127.0.0.1]', 'https://example.com:8443/', 'https://example.com/%0d']) {
    assert.equal((await h.invoke('astra:open-web-source', url)).error_code, 'UNSAFE_WEB_SOURCE', url);
  }
  assert.equal(h.hostLookups.length, 0);
  assert.equal(h.opened.length, 0);
  h.resolveTo([{ address: '93.184.216.34', family: 4 }, { address: 'fc00::2', family: 6 }]);
  assert.equal((await h.invoke('astra:open-web-source', 'https://public.example.com/')).error_code, 'UNSAFE_WEB_SOURCE');
  assert.equal(h.opened.length, 0);
  h.resolveTo([{ address: '93.184.216.34', family: 4 }, { address: '2606:4700::1', family: 6 }]);
  assert.equal((await h.invoke('astra:open-web-source', 'https://public.example.com/docs')).ok, true);
  assert.deepEqual(h.opened, ['https://public.example.com/docs']);
  assert.equal((await h.handlers.get('astra:open-web-source')({ sender: {} }, 'https://example.com')).error_code, 'UNTRUSTED_SENDER');
});

test('preload search and opening require current renderer activation before sending IPC', async () => {
  const exposed = {}; const invocations = []; const userActivation = { isActive: false };
  const source = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(js, { exports: {}, process: { platform: 'linux' }, navigator: { userActivation }, require: () => ({
    contextBridge: { exposeInMainWorld(key, value) { exposed[key] = value; } },
    ipcRenderer: { invoke(...args) { invocations.push(args); return Promise.resolve({ ok: true }); } },
  }) });
  assert.equal((await exposed.astra.webSearch({ query: 'Go' })).error_code, 'USER_ACTIVATION_REQUIRED');
  assert.equal((await exposed.astra.openWebSource('https://go.dev/')).error_code, 'USER_ACTIVATION_REQUIRED');
  assert.equal(invocations.length, 0);
  userActivation.isActive = true;
  await exposed.astra.webSearch({ query: 'Go' }); await exposed.astra.openWebSource('https://go.dev/');
  assert.deepEqual(invocations.map(([name]) => name), ['astra:web-search', 'astra:open-web-source']);
});

test('a search citation needs a successful bounded provider receipt and safe source URLs', () => {
  const { parseWebSearchReceipt } = webSearchModule();
  const data = { provider: 'DuckDuckGo', query: 'Go', fetched_at: '2026-11-05T08:20:00Z', untrusted: true,
    results: [{ title: '<script>not markup</script>', url: 'https://go.dev/doc/', snippet: 'Reference' }] };
  const receipt = (value) => JSON.stringify({ ok: true, data: value });
  assert.equal(parseWebSearchReceipt(receipt(data)).results[0].title, data.results[0].title);
  const searx = parseWebSearchReceipt(receipt({ ...data, provider: 'SearXNG', results: [{ ...data.results[0], excerpt: 'Extracted public page summary' }] }));
  assert.equal(searx.provider, 'SearXNG');
  assert.equal(searx.results[0].excerpt, 'Extracted public page summary');
  assert.equal(parseWebSearchReceipt(JSON.stringify({ ok: false, data })), null);
  assert.equal(parseWebSearchReceipt(receipt({ ...data, untrusted: false })), null);
  assert.equal(parseWebSearchReceipt(receipt({ ...data, results: [...data.results, { ...data.results[0], url: 'https://192.168.2.2' }] })), null);
  assert.equal(parseWebSearchReceipt('assistant said: ' + receipt(data)), null);
});
