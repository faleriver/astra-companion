import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
const nativeRequire = createRequire(import.meta.url);
function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    if (name in dependencies) return dependencies[name];
    if (name === 'react/jsx-runtime') return nativeRequire(name);
    throw new Error(name);
  }, ...globals });
  return exports;
}
const { presentConnection } = load('../src/renderer/src/utils/connection-presenter.ts');
const { HistoryNavigation, historyNavigationError, composerNoticeLabel } = load('../src/renderer/src/utils/history-navigation.ts');
const { GenerationSession } = load('../src/renderer/src/utils/generation-session.ts');
const connected = {socketState:'OPEN',coreConnected:true,native:true};
const plain = value => JSON.parse(JSON.stringify(value));

test('ready transport never promotes pending operations or unknown Core status to completed authority', () => {
  const ready=presentConnection(connected);assert.equal(ready.kind,'ready');assert.equal(ready.action,null);
  const partial=presentConnection({...connected,coreConnected:false});assert.equal(partial.kind,'partial');assert.equal(partial.action,'settings');
  assert.equal(presentConnection({...connected,native:false,coreConnected:false}).kind,'ready');
  assert.equal(/已执行|已完成|管理员已开启/.test(JSON.stringify(partial)),false);
});
test('connection progress distinguishes a slow local start without promising a fixed completion time', () => {
  assert.equal(presentConnection({...connected,socketState:'CONNECTING',connectingMs:11999}).kind,'connecting');
  const slow=presentConnection({...connected,socketState:'CONNECTING',connectingMs:12000});
  assert.equal(slow.kind,'slow');assert.equal(slow.action,'retry');assert.ok(slow.description.includes('草稿'));
  assert.equal(presentConnection({...connected,socketState:'CLOSING'}).action,null);
});
test('authentication and capacity codes produce specific recovery, unknown diagnostics stay private', () => {
  assert.equal(presentConnection({...connected,socketState:'CLOSED',errorCode:'AUTH_REQUIRED'}).kind,'authentication');
  assert.equal(presentConnection({...connected,socketState:'CLOSED',errorCode:'CLIENT_LIMIT'}).kind,'capacity');
  const unknown=presentConnection({...connected,socketState:'CLOSED',errorCode:'PRIVATE_SENTINEL'});
  assert.equal(unknown.kind,'offline');assert.ok(!JSON.stringify(unknown).includes('PRIVATE_SENTINEL'));
  assert.ok(unknown.description.includes('不会自动重发'));
});
test('manual recovery reconnects only the fixed transport and never resends an old message', () => {
  const calls=[];
  const {default:Component}=load('../src/renderer/src/components/product/connection-status.tsx',{
    'react-icons/fi':{FiRefreshCw:()=>null,FiInfo:()=>null},
    '@/hooks/utils/use-connection-status':{useConnectionStatus:()=>presentConnection({...connected,socketState:'CLOSED'})},
    '@/services/websocket-service':{wsService:{disconnect:()=>calls.push('disconnect'),connect:url=>calls.push(url)}},
    '@/context/websocket-context':{defaultWsUrl:'ws://127.0.0.1:12393/client-ws'},'./connection-status.css':{},
  });
  const tree=Component({});const button=tree.props.children.at(-1);button.props.onClick();
  assert.deepEqual(calls,['disconnect','ws://127.0.0.1:12393/client-ws']);
});

function navigation() {
  let sequence=0, timeout;
  const nav=new HistoryNavigation(()=>`navigation-${++sequence}`,callback=>{timeout=callback;return()=>{timeout=null;};});
  return {nav, expire:()=>{const fire=timeout;timeout=null;fire?.();}};
}
test('history begins blocked and only the legitimate bootstrap or matching explicit ACK confirms it', () => {
  const {nav}=navigation();assert.equal(nav.getSnapshot().blocked,true);
  assert.equal(nav.acceptCreated('history-initial',undefined,false),false);
  assert.equal(nav.acceptCreated('history-initial',undefined,true),true);
  assert.equal(nav.getSnapshot().blocked,false);assert.equal(nav.getSnapshot().confirmedUid,'history-initial');
  assert.equal(nav.beginLoad('../private'),false);assert.equal(nav.beginLoad('target'),true);
  assert.equal(nav.beginNew(),false);assert.equal(nav.getSnapshot().blocked,true);
  assert.equal(nav.acceptLoaded('other','navigation-1'),false);assert.equal(nav.acceptLoaded('target','wrong'),false);
  assert.equal(nav.acceptCreated('bootstrap-late',undefined,true),false);
  assert.equal(nav.acceptLoaded('target','navigation-1'),true);assert.equal(nav.getSnapshot().confirmedUid,'target');
});
test('a timed-out switch remains unconfirmed, can be retried, and ignores the old request ACK', () => {
  const {nav,expire}=navigation();nav.acceptCreated('initial',undefined,true);nav.beginNew();expire();
  assert.equal(nav.getSnapshot().pending,false);assert.equal(nav.getSnapshot().blocked,true);
  assert.equal(nav.getSnapshot().error,'HISTORY_SWITCH_TIMEOUT');assert.equal(nav.beginNew(),true);
  assert.equal(nav.acceptCreated('old','navigation-1'),false);assert.equal(nav.getSnapshot().blocked,true);
  assert.equal(nav.acceptCreated('current','navigation-2'),true);assert.equal(nav.getSnapshot().blocked,false);
});
test('the exact delayed ACK can confirm a timeout only if a newer request has not replaced it', () => {
  const {nav,expire}=navigation();nav.beginLoad('target');expire();
  assert.equal(nav.acceptLoaded('target','navigation-1'),true);assert.equal(nav.getSnapshot().blocked,false);
  assert.deepEqual(plain(nav.getSnapshot()),{pending:false,blocked:false,kind:null,targetUid:null,navigationId:null,confirmedUid:'target',error:''});
});
test('disconnect revokes a previous navigation and operation errors do not silently unlock sending', () => {
  const {nav}=navigation();nav.beginLoad('target');nav.disconnected();
  assert.equal(nav.acceptLoaded('target','navigation-1'),false);assert.equal(nav.getSnapshot().blocked,true);
  nav.beginNew();nav.failed('HISTORY_LOAD_FAILED');assert.equal(nav.getSnapshot().blocked,true);
  assert.equal(nav.getSnapshot().pending,false);assert.ok(historyNavigationError(nav.getSnapshot().error).includes('无法打开'));
  assert.equal(historyNavigationError('PRIVATE_SENTINEL').includes('PRIVATE_SENTINEL'),false);
});

test('restore chooses the exact last confirmed ID, including empty chats omitted from the list', () => {
  const saved = new Map();
  const { readActiveHistory, rememberActiveHistory, startupHistoryUid } = load(
    '../src/renderer/src/utils/history-navigation.ts', {}, { window: { localStorage: {
      getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value),
    } } },
  );
  const recent = [{ uid: '../malformed' }, { uid: 'newest-saved-chat' }];
  assert.equal(startupHistoryUid(recent, readActiveHistory('character')), 'newest-saved-chat');
  rememberActiveHistory('character', 'last-open-empty-chat');
  assert.equal(startupHistoryUid(recent, readActiveHistory('character')), 'last-open-empty-chat');
  assert.equal(readActiveHistory('different-character'), undefined);
  rememberActiveHistory('character', null);
  assert.equal(startupHistoryUid(recent, readActiveHistory('character')), null);
  rememberActiveHistory('character', '../invalid');
  assert.equal(readActiveHistory('character'), null);
});

function restorationFixture() {
  const events = new EventTarget();
  const saved = new Map();
  const sent = [];
  const toasts = [];
  const generation = new GenerationSession();
  const noop = () => {};
  const view = { uid: null, messages: [] };
  const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  const restore = load('../src/renderer/src/utils/history-navigation.ts', {}, { window: { localStorage: storage } });
  const { nav } = navigation();
  let receive;
  const socket = { getCurrentState: () => 'OPEN', getLastError: () => '', connect: noop,
    sendMessage: message => { sent.push(plain(message)); return true; },
    onMessage: listener => { receive = listener; return { unsubscribe: noop }; },
    onStateChange: () => ({ unsubscribe: noop }) };
  const { default: Handler } = load('../src/renderer/src/services/websocket-handler.tsx', {
    react: { useEffect: fn => fn(), useState: value => [value, noop], useCallback: fn => fn,
      useMemo: fn => fn(), useRef: current => ({ current }) },
    'react-i18next': { useTranslation: () => ({ t: key => key }) },
    '@/services/websocket-service': { wsService: socket },
    '@/context/websocket-context': { WebSocketContext: { Provider: noop } },
    '@/context/live2d-config-context': { useLive2DConfig: () => ({ setModelInfo: noop }) },
    '@/context/subtitle-context': { useSubtitle: () => ({ setSubtitleText: noop }) },
    '@/utils/task-queue': { audioTaskQueue: { clearQueue: noop, hasTask: () => false } },
    '@/components/canvas/live2d': { useAudioTask: () => ({ addAudioTask: noop }) },
    '@/context/bgurl-context': { useBgUrl: () => ({}) },
    '@/context/character-config-context': { useConfig: () => ({ setConfUid: noop }) },
    '@/context/chat-history-context': { useChatHistory: () => ({ currentHistoryUid: view.uid,
      setCurrentHistoryUid: uid => { view.uid = uid; }, setMessages: messages => { view.messages = messages; },
      setHistoryList: noop, clearResponse: noop }) },
    '@/components/ui/toaster': { toaster: { create: notice => toasts.push(plain(notice)) } },
    '@/context/vad-context': { useVAD: () => ({}) },
    '@/context/ai-state-context': { useAiState: () => ({ setAiState: noop, setBackendSynthComplete: noop }) },
    '@/context/group-context': { useGroup: () => ({}) },
    '@/hooks/utils/use-interrupt': { useInterrupt: () => ({}) },
    '@/context/browser-context': { useBrowser: () => ({}) },
    '@/utils/generation-session': { generationSession: generation },
    '@/utils/generation-status': {},
    '@/utils/session-memory': { sessionMemoryControls: { disconnected: noop } },
    '@/utils/history-navigation': { ...restore, historyNavigation: nav },
    '@/utils/auto-memory-notification': { dismissAutoMemoryNotices: noop },
    '@/utils/white-dragon-reactions': { whiteDragonReactions: { reset: noop } },
    '@/utils/white-dragon-dialogue-cues': { whiteDragonDialogueCues: { observeUser: noop } },
    '@/utils/character-model': { characterModelPreferences: { getSnapshot: () => ({ model: 'white-dragon', revision: 0 }), subscribe: () => noop } },
  }, { window: events, Event, CustomEvent });
  Handler({});
  const emit = message => receive(message);
  const connect = () => {
    emit({ type: 'set-model-and-conf', conf_uid: 'fixture' });
    emit({ type: 'ac1-status', chat_persistence: true });
  };
  return { view, sent, emit, connect, nav, generation, toasts, remember: uid => restore.rememberActiveHistory('fixture', uid),
    disconnect: () => events.dispatchEvent(new Event('astra-backend-offline')) };
}

test('an acknowledged local stop shows cancellation without a failure toast for that request', () => {
  const h = restorationFixture();
  const { request_id } = h.generation.begin('active-turn');
  const cancellation = { type: 'error', request_id, message: 'USER_CANCELLED' };

  h.emit(cancellation);
  assert.equal(h.toasts.length, 1);
  h.generation.stopRequested();
  h.emit(cancellation);
  assert.equal(h.toasts.length, 1);

  h.emit({ ...cancellation, request_id: 'another-turn' });
  h.emit({ ...cancellation, message: 'CONVERSATION_ERROR' });
  assert.equal(h.toasts.length, 3);

  h.emit({ type: 'generation-state', request_id, mode: 'normal', state: 'cancelled' });
  assert.equal(h.generation.getSnapshot().active.state, 'cancelled');
  assert.equal(h.generation.begin('next-turn').state, 'submitted');
});

test('startup restores the saved chat only after its matching reply and keeps visible chat on failed reconnect', () => {
  const h = restorationFixture();
  h.remember('selected');
  h.connect();
  h.emit({ type: 'history-list', histories: [{ uid: 'newest' }] });
  assert.deepEqual(h.sent[0], { type: 'fetch-and-set-history', history_uid: 'selected', navigation_id: 'navigation-1' });
  h.emit({ type: 'history-data', history_uid: 'selected', navigation_id: 'old', messages: ['stale'] });
  assert.equal(h.view.uid, null);
  h.emit({ type: 'history-data', history_uid: 'selected', navigation_id: 'navigation-1', messages: [{ content: 'saved' }] });
  h.disconnect();
  h.connect();
  h.emit({ type: 'history-list', histories: [] });
  assert.equal(h.sent[1].history_uid, 'selected');
  h.emit({ type: 'history-error', error_code: 'HISTORY_NOT_FOUND', navigation_id: 'navigation-2' });
  assert.equal(h.nav.getSnapshot().blocked, true);
  assert.equal(h.view.uid, 'selected');
  assert.deepEqual(plain(h.view.messages), [{ content: 'saved', id: 'selected:0' }]);
  assert.equal(h.sent.length, 2);
});

test('a failed history store never causes automatic replacement of the current selection', () => {
  const h = restorationFixture();
  h.remember('selected');
  h.connect();
  h.emit({ type: 'history-error', error_code: 'HISTORY_STORAGE_ERROR' });
  h.emit({ type: 'history-list', histories: [] });
  assert.equal(h.sent.length, 0);
  assert.equal(h.nav.getSnapshot().error, 'HISTORY_STORAGE_ERROR');
  assert.equal(h.nav.getSnapshot().blocked, true);
});

test('composer diagnoses actual connection and history codes with readable recovery rather than raw codes', () => {
  const expected = {CONNECTION_CLOSED:'重新连接',CONNECTION_FAILED:'无法连接',BACKEND_OFFLINE:'暂未连接',
    AUTH_REQUIRED:'验证已失效',CLIENT_LIMIT:'连接数量',HISTORY_SWITCH_TIMEOUT:'会话尚未确认',
    HISTORY_NOT_FOUND:'这段对话已不可用',HISTORY_LOAD_FAILED:'无法打开',INVALID_HISTORY_NAVIGATION:'切换未完成',
    HISTORY_NAVIGATION_FAILED:'切换暂未完成',HISTORY_NOT_CONFIRMED:'尚未确认'};
  for(const [code,meaning] of Object.entries(expected)) {
    const label=composerNoticeLabel(code);assert.ok(label.includes(meaning),code);assert.equal(label.includes(code),false);
    assert.equal(historyNavigationError(code),label);
  }
});

test('composer notice formatting preserves human progress text and conceals unknown diagnostic codes', () => {
  for(const text of ['', '正在停止，等待后端释放', '本轮记忆版本已失效，旧引用已清除。']) assert.equal(composerNoticeLabel(text),text);
  assert.equal(composerNoticeLabel('PRIVATE_SENTINEL').includes('PRIVATE_SENTINEL'),false);
  assert.ok(composerNoticeLabel('PRIVATE_SENTINEL').includes('重试'));
});

test('displaying a readable notice never changes the diagnostic code, nonce or blocked state', () => {
  const {nav}=navigation();nav.beginLoad('target');nav.failed('CONNECTION_CLOSED');
  const before=plain(nav.getSnapshot());assert.ok(composerNoticeLabel(before.error).includes('重新连接'));
  assert.deepEqual(plain(nav.getSnapshot()),before);assert.equal(nav.getSnapshot().error,'CONNECTION_CLOSED');
  assert.equal(nav.getSnapshot().blocked,true);assert.equal(nav.getSnapshot().navigationId,'navigation-1');
});
