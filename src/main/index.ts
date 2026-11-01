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
function localRequest(path: string, body?: unknown, backend = false, timeoutMs = 15000): Promise<Result> {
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
      req.setTimeout(timeoutMs, () => req.destroy(new Error('Timeout')));
      req.on('error', () => resolve({ ok: false, error_code: backend ? 'BACKEND_OFFLINE' : 'CORE_OFFLINE' }));
      if (payload) req.write(payload); req.end();
    } catch { resolve({ ok: false, error_code: backend ? 'BACKEND_OFFLINE' : 'CORE_OFFLINE' }); }
  });
}
const action = (name: string, params: unknown = {}, timeoutMs = 15000) => localRequest('/api/action', { action: name, params }, false, timeoutMs);
const isId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const isVersion = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exactKeys = (value: any, allowed: string[]): boolean => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((key) => allowed.includes(key));
// Make invisible/reordering controls visible without changing executable data.
const visiblePreview = (value: string): string => value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,
  (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
function validMemoryFields(p: any, requireContent: boolean): boolean {
  if ((requireContent || p.content !== undefined) && (typeof p.content !== 'string' || !p.content.trim() || p.content.length > 4000)) return false;
  if (p.scope !== undefined && (!exactKeys(p.scope, ['kind','id']) || !['personal','topic','project'].includes(p.scope.kind) || (p.scope.kind !== 'personal' && (typeof p.scope.id !== 'string' || !p.scope.id.trim() || p.scope.id.length > 128)) || (p.scope.kind === 'personal' && p.scope.id !== undefined))) return false;
  if (p.topic_tags !== undefined && (!Array.isArray(p.topic_tags) || p.topic_tags.length > 8 || p.topic_tags.some((tag: unknown) => typeof tag !== 'string' || !tag.trim() || tag.length > 40))) return false;
  if (p.expires_at !== undefined && p.expires_at !== null && (typeof p.expires_at !== 'string' || p.expires_at.length > 40 || !/(Z|[+-]\d\d:\d\d)$/.test(p.expires_at) || !Number.isFinite(Date.parse(p.expires_at)))) return false;
  return true;
}
const proposalBinding = (p: any): boolean => isId(p.proposal_id) && isVersion(p.expected_version) && isHash(p.content_hash);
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
  handle('astra:host-admin-start', async (p) => {
    if (p !== undefined && !exactKeys(p, [])) return { ok:false,error_code:'INVALID_PARAMS' };
    const current = await localRequest('/api/state');
    if (!current.ok) return current;
    const host = current.data?.host_access;
    if (host?.enabled !== true) return { ok:false,error_code:'HOST_ACCESS_DISABLED' };
    if (host.admin_active === true) return { ok:true,data:host };
    const automatic = (host.configured_approval_mode || host.approval_mode) === 'session_auto';
    const choice = await dialog.showMessageBox(mainWindow!, {
      type:'warning', title:'Astra · 本机管理员访问', message:'开启本次完整管理员会话？',
      detail:`能力：读取和修改本机全部路径，执行 root 命令。\n执行方式：${automatic ? '本次管理员会话内自动执行，命令和文件写入不再逐次弹窗。' : '文件写入和命令执行仍需逐次审核。'}\n系统将请求管理员身份认证；不要在聊天中输入密码。\n可在权限页立即关闭管理员通道。窗口与模型继续使用普通用户身份。`,
      buttons:['取消','开启管理员会话'], defaultId:0,cancelId:0,noLink:true,
    });
    if (choice.response !== 1) return { ok:false,error_code:'CANCELLED' };
    return action('host.admin.start', {}, 120000);
  });
  handle('astra:host-admin-stop', (p) => {
    if (p !== undefined && !exactKeys(p, [])) return { ok:false,error_code:'INVALID_PARAMS' };
    return action('host.admin.stop');
  });
  handle('astra:host-cancel', (p) => {
    if (p !== undefined && !exactKeys(p, [])) return { ok:false,error_code:'INVALID_PARAMS' };
    return action('host.cancel');
  });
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
    'service-allow': 'service.allow', 'service-status': 'service.status', 'service-logs': 'service.logs',
    'app-allow': 'app.allow', 'app-launch': 'app.launch', 'study-create': 'study.create', 'study-submit': 'study.submit',
  };
  for (const [channel, name] of Object.entries(actions)) handle(`astra:${channel}`, (params) => action(name, params));
  handle('astra:memory-propose', (p) => {
    if (!exactKeys(p, ['type','content','scope','topic_tags','expires_at','replacement_for']) || !['preference','summary'].includes(p.type) || !validMemoryFields(p, true) || (p.replacement_for !== undefined && !isId(p.replacement_for))) return { ok:false,error_code:'INVALID_PARAMS' };
    return action('memory.propose', p);
  });
  handle('astra:memory-proposal-update', (p) => {
    if (!exactKeys(p, ['proposal_id','expected_version','content_hash','content','scope','topic_tags','expires_at']) || !proposalBinding(p) || !validMemoryFields(p, false)) return { ok:false,error_code:'INVALID_PARAMS' };
    return action('memory.proposal.update', p);
  });
  for (const name of ['accept','reject']) handle(`astra:memory-${name}`, async (p) => {
    if (!exactKeys(p, ['proposal_id','expected_version','content_hash']) || !proposalBinding(p)) return { ok:false,error_code:'INVALID_PARAMS' };
    const current = await localRequest('/api/state');
    if (!current.ok) return current;
    const proposal = current.data?.memory_proposals?.find((row: any) => row.id === p.proposal_id && row.status === 'pending');
    if (!proposal || proposal.version !== p.expected_version || proposal.content_hash !== p.content_hash) return { ok:false,error_code:'STALE_PROPOSAL' };
    return action(`memory.${name}`, p);
  });
  handle('astra:memory-update', async (p) => {
    if (!exactKeys(p, ['memory_id','expected_version','content','scope','topic_tags','expires_at']) || !isId(p.memory_id) || !isVersion(p.expected_version) || !validMemoryFields(p, true)) return { ok:false,error_code:'INVALID_PARAMS' };
    const current = await localRequest('/api/state');
    if (!current.ok) return current;
    const previous = current.data?.memories?.find((row: any) => row.id === p.memory_id && row.version === p.expected_version);
    if (!previous) return { ok:false,error_code:'STALE_MEMORY' };
    const answer = await dialog.showMessageBox(mainWindow!, {type:'question',title:'更正已采纳记忆',message:'用新版本替换这条记忆？',detail:`当前版本：${previous.version}\n原内容：${previous.content}\n\n新内容：${p.content}\n\n作用域：${JSON.stringify(p.scope || previous.scope)}\n标签：${JSON.stringify(p.topic_tags || previous.topic_tags || [])}\n旧版本及其派生摘要将失效；授权和审批规则不会改变。`,buttons:['取消','确认更正'],defaultId:0,cancelId:0,noLink:true});
    if (answer.response !== 1) return { ok:false,error_code:'CANCELLED' };
    return action('memory.update', p);
  });
  handle('astra:memory-delete', async (p) => {
    if (!exactKeys(p, ['memory_id','expected_version']) || !isId(p.memory_id) || !isVersion(p.expected_version)) return { ok:false,error_code:'INVALID_PARAMS' };
    return action('memory.delete', p);
  });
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
      const hostOperation = row.action === 'host.exec' || row.action === 'host.write';
      const identity = row.params?.as_root === true ? 'root 管理员' : '当前普通用户';
      const expiry = typeof row.expires_at === 'number' ? new Date(row.expires_at * 1000).toLocaleString('zh-CN') : row.expires_at;
      const hostDetail = hostOperation ? `\n身份：${identity}\n${row.action === 'host.exec' ? `命令（控制字符以转义显示）：\n${visiblePreview(row.params.command)}\n工作目录：${visiblePreview(row.params.cwd || '未指定（执行器默认目录）')}\n执行时限：${row.params.timeout_seconds}秒` : `目标路径：${visiblePreview(row.params.path)}\n创建：${row.params.create === true ? '是' : '否'}\n原文件SHA256：${row.params.expected_sha256 || '新文件'}\n写入内容：\n${visiblePreview(row.params.content)}`}\n参数SHA256：${row.params_hash}\n权限仅限这一条固定请求。` : '\n权限：单次本地操作；不会更改管理员会话设置。';
      const answer = await dialog.showMessageBox(mainWindow!, { type: hostOperation ? 'warning' : 'question', title: hostOperation ? 'Astra · 本机操作审核' : 'Astra · 单次操作授权', message: `允许执行 ${row.action}？`, detail: `请求 ${row.id}\n参数：${visiblePreview(JSON.stringify(row.params, null, 2))}\n到期：${expiry}${hostDetail}`, buttons: ['拒绝', '允许此次操作'], defaultId: 0, cancelId: 0, noLink: true });
      if (answer.response !== 1) approve = false;
    }
    return action('approval.resolve', { request_id: id, approve, params_hash: hash }, row.action === 'host.exec' ? 340000 : 15000);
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
