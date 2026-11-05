import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
const nativeRequire = createRequire(import.meta.url);
function setup() {
  const sockets = [];
  class FakeSocket {
    static CONNECTING = 0; static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(text) { this.sent.push(JSON.parse(text)); }
    close() { this.readyState = 3; }
    open() { this.readyState = 1; this.onopen?.(); }
    closed(code = 1000) { this.readyState = 3; this.onclose?.({ code }); }
  }
  const exports = {};
  const source = readFileSync(new URL('../src/renderer/src/services/websocket-service.tsx', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { exports, WebSocket: FakeSocket, Event, window: { location: { origin: 'http://127.0.0.1:12393' }, dispatchEvent() {} }, console, require(name) { if (name === 'rxjs' || name === 'i18next') return nativeRequire(name); if (name.includes('toaster')) return { toaster: { create() {} } }; throw new Error(name); } });
  return { service: exports.wsService, sockets, url: 'ws://127.0.0.1:12393/client-ws' };
}
test('late subscribers receive the actual current connection state immediately', () => {
  const h = setup(); const states = [];
  h.service.connect(h.url); h.sockets[0].open();
  const subscription = h.service.onStateChange((state) => states.push(state));
  assert.deepEqual(states, ['OPEN']); subscription.unsubscribe();
});
test('initial connect queries history on the live socket without creating a blank conversation', () => {
  const h = setup(); const states = [];
  h.service.onStateChange((state) => states.push(state)); h.service.connect(h.url); h.sockets[0].open();
  assert.deepEqual(states, ['CLOSED', 'CONNECTING', 'OPEN']);
  assert.deepEqual(h.sockets[0].sent.map(message => message.type), ['fetch-backgrounds', 'fetch-configs', 'fetch-history-list']);
});
test('duplicate connection attempts do not create a second live socket', () => {
  const h = setup(); h.service.connect(h.url); h.service.connect(h.url);
  assert.equal(h.sockets.length, 1); h.sockets[0].open(); h.service.connect(h.url); assert.equal(h.sockets.length, 1);
});
test('an old sockets delayed close cannot overwrite a new OPEN state', () => {
  const h = setup(); h.service.connect(h.url); const old = h.sockets[0]; old.open();
  h.service.disconnect(); h.service.connect(h.url); h.sockets[1].open(); old.closed(1006);
  assert.equal(h.service.getCurrentState(), 'OPEN'); assert.equal(h.service.getLastError(), '');
});
test('server capacity and authentication closes produce bounded diagnostic codes', () => {
  const h = setup(); h.service.connect(h.url); h.sockets[0].closed(1013);
  assert.equal(h.service.getCurrentState(), 'CLOSED'); assert.equal(h.service.getLastError(), 'CLIENT_LIMIT');
  h.service.connect(h.url); h.sockets[1].closed(1008); assert.equal(h.service.getLastError(), 'AUTH_REQUIRED');
});
test('a remote destination is rejected before creating a WebSocket', () => {
  const h = setup(); h.service.connect('wss://attacker.invalid/client-ws'); assert.equal(h.sockets.length, 0);
});
test('T05 a thinking body never reaches frontend subscribers while phase metadata still does', () => {
  const h=setup();const received=[];h.service.onMessage((event)=>received.push(event));h.service.connect(h.url);h.sockets[0].open();
  for(const payload of [{type:'audio',thinking:'PRIVATE_SENTINEL',display_text:{text:'bad'}},{type:'response',message:{thinking:'PRIVATE_SENTINEL',content:'bad'}}]) h.sockets[0].onmessage({data:JSON.stringify(payload)});
  assert.equal(received.length,0);
  h.sockets[0].onmessage({data:JSON.stringify({type:'generation-state',request_id:'fixture',mode:'deep',state:'thinking',elapsed_seconds:1})});
  assert.equal(received.length,1);assert.equal(received[0].state,'thinking');assert.equal(JSON.stringify(received).includes('PRIVATE_SENTINEL'),false);
});
