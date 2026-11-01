// Developer smoke test: authenticates outside the evaluated renderer service.
// Does not generate model text or expose any credential in output.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
const NativeWebSocket = globalThis.WebSocket;
const require = createRequire(import.meta.url);
const runtime = join(process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`, 'astra-companion');
const token = readFileSync(join(runtime, 'backend.token'), 'utf8').trim();
const sockets = [];
class AuthSocket extends NativeWebSocket {
  constructor(url) { super(url, { headers: { Authorization: `Bearer ${token}`, Origin: 'http://127.0.0.1:12393' } }); sockets.push(this); }
}
const exports = {};
const source = readFileSync(new URL('../src/renderer/src/services/websocket-service.tsx', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
vm.runInNewContext(js, { exports, WebSocket: AuthSocket, Event, window: { location: { origin: 'http://127.0.0.1:12393' }, dispatchEvent() {} }, console, require(name) { if (name === 'rxjs' || name === 'i18next') return require(name); if (name.includes('toaster')) return { toaster: { create() {} } }; throw new Error('Unexpected test dependency'); } });
const service = exports.wsService;
const states = []; const messageTypes = new Set();
service.onStateChange((state) => states.push(state));
service.onMessage((message) => messageTypes.add(message.type));
try {
  service.connect('ws://127.0.0.1:12393/client-ws');
  const start = Date.now();
  while (Date.now() - start < 8000 && !(service.getCurrentState() === 'OPEN' && messageTypes.has('set-model-and-conf'))) await new Promise((resolve) => setTimeout(resolve, 100));
  const passed = service.getCurrentState() === 'OPEN' && messageTypes.has('set-model-and-conf');
  console.log(JSON.stringify({ passed, states, message_types: [...messageTypes], close_code: service.getLastError(), generated: false }));
  if (!passed) process.exitCode = 1;
} finally { service.disconnect(); for (const socket of sockets) socket.close(); }
