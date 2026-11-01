import { app, BrowserWindow, dialog, ipcMain, session, type IpcMainInvokeEvent } from 'electron';
import { readFileSync, statSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { request } from 'node:http';
import { join, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Result, Mode } from '../shared/astra';

const runtime = join(process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.()}`, 'astra-companion');
const rendererFile = join(__dirname, '../renderer/index.html');
let mainWindow: BrowserWindow | null = null;
let microphoneAllowed = false;
const status: Record<string, unknown> = { pid: process.pid, started_at: new Date().toISOString(), renderer_loaded: false, react_mounted: false, ready: false, ready_to_show: false, live2d_first_frame: false, load_failure: null, closed: false };
function writeStatus(patch: Record<string, unknown> = {}): void {
  Object.assign(status, patch, { updated_at: new Date().toISOString() });
  status.ready = Boolean(status.renderer_loaded && status.react_mounted && status.ready_to_show && !status.load_failure && !status.closed);
  try {
    mkdirSync(runtime, { recursive: true, mode: 0o700 });
    const tmp = join(runtime, `desktop.status.${process.pid}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(status)}\n`, { mode: 0o600 });
    renameSync(tmp, join(runtime, 'desktop.status.json'));
  } catch { /* Diagnostics must never prevent safe window close. */ }
}
function readToken(name: string): string {
  const p = join(runtime, name); const info = statSync(p);
  if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) || info.size > 256) throw new Error('Invalid credential permissions');
  const token = readFileSync(p, 'utf8').trim();
  if (!/^[a-zA-Z0-9_\-]{24,256}$/.test(token)) throw new Error('Invalid credential');
  return token;
}
function localRequest(path: string, body?: unknown, backend = false): Promise<Result> {
  return new Promise((resolve) => {
    try {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = request({
        ...(backend ? { host: '127.0.0.1', port: 12393 } : { socketPath: join(runtime, 'core.sock') }),
        path, method: payload ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${readToken(backend ? 'backend.token' : 'ui.token')}`, ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}) },
      }, (res) => {
        const chunks: Buffer[] = []; let size = 0;
        res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 2 * 1024 * 1024) req.destroy(new Error('Response limit')); else chunks.push(chunk); });
        res.on('end', () => { try { const data = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(backend ? { ok: res.statusCode === 200, data } : data); } catch { resolve({ ok: false, error_code: 'INVALID_RESPONSE' }); } });
      });
      req.setTimeout(15000, () => req.destroy(new Error('Timeout')));
      req.on('error', () => resolve({ ok: false, error_code: backend ? 'BACKEND_OFFLINE' : 'CORE_OFFLINE' }));
      if (payload) req.write(payload); req.end();
    } catch { resolve({ ok: false, error_code: backend ? 'BACKEND_OFFLINE' : 'CORE_OFFLINE' }); }
  });
}
const action = (name: string, params: unknown = {}) => localRequest('/api/action', { action: name, params });
function trusted(event: IpcMainInvokeEvent | Electron.IpcMainEvent): boolean {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return false;
  try {
    const url = new URL(event.senderFrame.url);
    if (url.protocol === 'file:') return fileURLToPath(url) === rendererFile;
    return Boolean(process.env.ELECTRON_RENDERER_URL && url.origin === new URL(process.env.ELECTRON_RENDERER_URL).origin);
  } catch { return false; }
}
function handle(channel: string, fn: (...args: any[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) return { ok: false, error_code: 'UNTRUSTED_SENDER' };
    if (Buffer.byteLength(JSON.stringify(args)) > 32 * 1024) return { ok: false, error_code: 'LIMIT_EXCEEDED' };
    return fn(...args);
  });
}
function setupIPC(): void {
  handle('astra:audio-status', (p) => {
    if (!['settings', 'muted', 'starting', 'playing', 'ended', 'stopped', 'error'].includes(p?.stage) || typeof p.code !== 'string' || !/^[A-Za-z_]{1,64}$/.test(p.code) || typeof p.enabled !== 'boolean') return { ok: false, error_code: 'INVALID_PARAMS' };
    const previous = (status.audio || {}) as Record<string, unknown>;
    writeStatus({ audio: { ...previous, stage: p.stage, code: p.code, enabled: p.enabled, updated_at: new Date().toISOString(), ...(typeof p.lip_ready === 'boolean' ? { lip_ready: p.lip_ready } : {}), ...(Number.isFinite(p.duration_ms) && p.duration_ms >= 0 && p.duration_ms <= 120000 ? { duration_ms: p.duration_ms } : {}), ...(p.stage === 'playing' ? { last_playing_at: new Date().toISOString(), playing_count: Number(previous.playing_count || 0) + 1 } : {}), ...(p.stage === 'ended' ? { last_ended_at: new Date().toISOString() } : {}) } });
    return { ok: true };
  });
  handle('astra:microphone-status', (p) => {
    const stages = ['consent', 'device', 'context', 'worklet', 'processor-fallback', 'recording', 'stopping', 'resample', 'sending', 'idle', 'error'];
    if (!stages.includes(p?.stage) || typeof p.code !== 'string' || !/^[A-Za-z_]{1,64}$/.test(p.code) || typeof p.recording !== 'boolean') return { ok: false, error_code: 'INVALID_PARAMS' };
    writeStatus({ microphone: { stage: p.stage, code: p.code, recording: p.recording, ...(Number.isInteger(p.sample_rate) && p.sample_rate <= 192000 ? { sample_rate: p.sample_rate } : {}), ...(Number.isInteger(p.samples) && p.samples <= 960000 ? { samples: p.samples } : {}) } });
    return { ok: true };
  });
  handle('astra:frame-stats', (p) => {
    if (!Number.isInteger(p?.frames) || p.frames < 0 || p.frames > 5000 || typeof p.interval_ms !== 'number' || p.interval_ms < 100 || p.interval_ms > 10000 || !['work', 'rest', 'off'].includes(p.mode)) return { ok: false, error_code: 'INVALID_PARAMS' };
    writeStatus({ frame_stats: { measured_at: new Date().toISOString(), frames: p.frames, interval_ms: Math.round(p.interval_ms), mode: p.mode, fps: Math.round(p.frames * 10000 / p.interval_ms) / 10 } });
    return { ok: true };
  });
  handle('astra:renderer-ready', () => { writeStatus({ react_mounted: true }); return { ok: true }; });
  handle('astra:state', () => localRequest('/api/state'));
  handle('astra:backend-status', () => localRequest('/ac1/status', undefined, true));
  handle('astra:system', () => action('system.snapshot'));
  handle('astra:live2d-frame', (p) => {
    if (p?.webgl !== true || !Number.isInteger(p.width) || p.width < 1 || p.width > 16384 || !Number.isInteger(p.height) || p.height < 1 || p.height > 16384) return { ok: false, error_code: 'INVALID_PARAMS' };
    writeStatus({ live2d_first_frame: true, webgl_frame: { width: p.width, height: p.height }, live2d_ready_at: new Date().toISOString() });
    return { ok: true };
  });
  handle('astra:project-grant', async () => {
    const selection = await dialog.showOpenDialog(mainWindow!, { title: '授权一个项目目录，只读访问', properties: ['openDirectory'], buttonLabel: '授权此项目' });
    if (selection.canceled || selection.filePaths.length !== 1) return { ok: false, error_code: 'CANCELLED' };
    return action('project.grant', { path: selection.filePaths[0] });
  });
  const actions: Record<string, string> = {
    'project-revoke': 'project.revoke', 'settings': 'settings.update',
    'todo-create': 'todo.create', 'todo-update': 'todo.update', 'todo-complete': 'todo.complete', 'todo-delete': 'todo.delete',
    'reminder-create': 'reminder.create', 'reminder-cancel': 'reminder.cancel', 'focus': 'focus.set',
    'memory-propose': 'memory.propose', 'memory-accept': 'memory.accept', 'memory-reject': 'memory.reject', 'memory-update': 'memory.update', 'memory-delete': 'memory.delete',
    'service-allow': 'service.allow', 'service-status': 'service.status', 'service-logs': 'service.logs',
    'app-allow': 'app.allow', 'app-launch': 'app.launch', 'study-create': 'study.create', 'study-submit': 'study.submit',
  };
  for (const [channel, name] of Object.entries(actions)) handle(`astra:${channel}`, (params) => action(name, params));
  handle('astra:memory-export', async () => {
    const choice = await dialog.showSaveDialog(mainWindow!, { title: '导出长期记忆到本地文件', defaultPath: 'astra-memory.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (choice.canceled || !choice.filePath) return { ok: false, error_code: 'CANCELLED' };
    const exported = await action('memory.export'); if (!exported.ok) return exported;
    writeFileSync(choice.filePath, `${JSON.stringify(exported.data, null, 2)}\n`, { mode: 0o600 });
    return { ok: true, data: { saved: true } };
  });
  handle('astra:approval-resolve', async (id: string, approve: boolean, hash: string) => {
    if (typeof id !== 'string' || typeof approve !== 'boolean' || typeof hash !== 'string') return { ok: false, error_code: 'INVALID_PARAMS' };
    const state = await localRequest('/api/state');
    const row = state.data?.approvals?.find((item: any) => item.id === id && item.status === 'pending');
    if (!row || row.params_hash !== hash) return { ok: false, error_code: 'STALE_APPROVAL' };
    if (approve) {
      const answer = await dialog.showMessageBox(mainWindow!, { type: 'question', title: 'Astra · 单次操作授权', message: `允许执行 ${row.action}？`, detail: `请求 ${row.id}\n参数：${JSON.stringify(row.params, null, 2)}\n到期：${row.expires_at}\n权限：单次本地操作；不会授予 Shell 或管理员权限。`, buttons: ['拒绝', '允许此次操作'], defaultId: 0, cancelId: 0, noLink: true });
      if (answer.response !== 1) approve = false;
    }
    return action('approval.resolve', { request_id: id, approve, params_hash: hash });
  });
  handle('astra:microphone', async (enabled: boolean) => {
    if (enabled !== true) { microphoneAllowed = false; return false; }
    const answer = await dialog.showMessageBox(mainWindow!, { type: 'question', title: '麦克风授权', message: '为本次语音输入启用麦克风？', detail: '音频只发送给本机语音后端。停止录音、断线或退出后撤销；摄像头和屏幕捕获始终关闭。', buttons: ['取消', '启用本次录音'], defaultId: 0, cancelId: 0 });
    microphoneAllowed = answer.response === 1; return microphoneAllowed;
  });
  handle('astra:mode', async (mode: Mode) => {
    if (mode !== 'window' && mode !== 'pet') return { ok: false, error_code: 'INVALID_PARAMS' };
    if (mode === 'pet') {
      const choice = await dialog.showMessageBox(mainWindow!, { type: 'info', message: '桌宠模式是实验功能', detail: 'Wayland 无法保证全局置顶、定位或鼠标穿透。窗口保持可点击，可通过右上角“返回窗口”恢复。', buttons: ['取消', '进入实验模式'], defaultId: 0, cancelId: 0 });
      if (choice.response !== 1) return { ok: false, error_code: 'CANCELLED' };
    }
    mainWindow?.setBackgroundColor(mode === 'pet' ? '#18202b' : '#111827');
    mainWindow?.webContents.send('astra:mode-changed', mode);
    return { ok: true, data: { mode, transparency: false, always_on_top: false, click_through: false } };
  });
  for (const name of ['minimize', 'maximize', 'close']) ipcMain.on(`astra:window-${name}`, (event) => {
    if (!trusted(event)) return;
    if (name === 'minimize') mainWindow?.minimize();
    if (name === 'maximize') mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow?.maximize();
    if (name === 'close') mainWindow?.close();
  });
}
app.whenReady().then(() => {
  app.setName('Astra Companion'); const s = session.defaultSession;
  s.setPermissionRequestHandler((contents, permission, callback, details) => {
    const media = (details as Electron.MediaAccessPermissionRequest).mediaTypes || [];
    const granted = contents === mainWindow?.webContents && permission === 'media' && microphoneAllowed && media.length > 0 && media.every((type) => type === 'audio');
    if (permission === 'media') writeStatus({ media_permission_request: { types: media.filter((type) => ['audio', 'video', 'unknown'].includes(type)), consent: microphoneAllowed, granted } });
    callback(granted);
  });
  s.setPermissionCheckHandler((contents, permission, _origin, details) => {
    const granted = contents === mainWindow?.webContents && permission === 'media' && microphoneAllowed && details.mediaType === 'audio';
    if (permission === 'media') writeStatus({ media_permission_check: { type: ['audio', 'video'].includes(details.mediaType || '') ? details.mediaType : 'unknown', consent: microphoneAllowed, granted } });
    return granted;
  });
  s.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  s.webRequest.onBeforeRequest((details, callback) => {
    try {
      const url = new URL(details.url);
      const dev = process.env.ELECTRON_RENDERER_URL && url.origin === new URL(process.env.ELECTRON_RENDERER_URL).origin;
      const local = (url.protocol === 'http:' || url.protocol === 'ws:') && url.hostname === '127.0.0.1' && url.port === '12393';
      const asset = url.protocol === 'file:' && fileURLToPath(url).startsWith(dirname(rendererFile) + sep);
      callback({ cancel: !asset && !['data:', 'blob:', 'devtools:'].includes(url.protocol) && !local && !dev });
    } catch { callback({ cancel: true }); }
  });
  s.webRequest.onBeforeSendHeaders({ urls: ['http://127.0.0.1:12393/*', 'ws://127.0.0.1:12393/*'] }, (details, callback) => {
    if (details.webContentsId !== mainWindow?.webContents.id) { callback({ cancel: true }); return; }
    try { callback({ requestHeaders: { ...details.requestHeaders, Authorization: `Bearer ${readToken('backend.token')}`, Origin: 'http://astra.localhost' } }); }
    catch { callback({ cancel: true }); }
  });
  mainWindow = new BrowserWindow({ width: 1360, height: 860, minWidth: 900, minHeight: 650, title: 'Astra Companion · AC1', frame: true, show: false, backgroundColor: '#111827', autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false, spellcheck: false },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  writeStatus();
  setInterval(() => writeStatus(), 5000).unref();
  mainWindow.webContents.on('did-finish-load', () => writeStatus({ renderer_loaded: true }));
  mainWindow.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => { if (isMainFrame) writeStatus({ load_failure: { code }, renderer_loaded: false }); });
  mainWindow.webContents.on('render-process-gone', (_event, details) => writeStatus({ load_failure: { reason: details.reason }, ready_to_show: false }));
  mainWindow.on('closed', () => { microphoneAllowed = false; writeStatus({ closed: true, ready_to_show: false }); mainWindow = null; });
  mainWindow.once('ready-to-show', () => { writeStatus({ ready_to_show: true }); mainWindow?.show(); }); setupIPC();
  if (process.env.ELECTRON_RENDERER_URL) mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  else mainWindow.loadFile(rendererFile);
});
app.on('window-all-closed', () => app.quit());
