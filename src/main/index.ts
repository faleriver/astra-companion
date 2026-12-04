import { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, shell, type IpcMainInvokeEvent, type Rectangle } from 'electron';
import { readFileSync, statSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { request } from 'node:http';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { join, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Result, Mode, PetState, PetCorner, PetSize, PetRoamState, PetRoamDirection } from '../shared/astra';
import type { MaterialLibraryQuery } from '../shared/material-library';
import { publicIpAddress, publicWebUrl, webSearchQuery } from '../shared/web-search';

const runtime = join(process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.()}`, 'astra-companion');
const previewState = process.env.ASTRA_DELIVERY_PREVIEW_STATE;
const desktopRuntime = previewState ? join(previewState, 'status') : runtime;
if (previewState) app.setPath('userData', join(previewState, 'profile'));
if (process.platform === 'linux') app.commandLine?.appendSwitch('disable-accelerated-video-decode');
const rendererFile = join(__dirname, '../renderer/index.html');
let mainWindow: BrowserWindow | null = null;
let desktopWorld: ReturnType<typeof import('./desktop-world').createDesktopWorld> | undefined;
let desktopInputEnabled = true;
let microphoneAllowed = false;
// XWayland is scoped to this Electron process. GNOME/global display settings and
// other applications retain their existing Wayland backend.
const useXWayland = process.platform === 'linux' && Boolean(process.env.DISPLAY);
if (useXWayland) app.commandLine?.appendSwitch('ozone-platform', 'x11');
const pet: PetState = { mode: 'pet', chatOpen: false, pinned: true, corner: 'bottom-right', size: 'standard' };
const corners: PetCorner[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
const petSizeLabels: Record<PetSize, string> = { standard: '标准', large: '大', 'extra-large': '特大' };
const standardPetSize = { width: 360, height: 520 };
const petChatSize = { width: 700, height: 720 };
let petSizePreference: string | undefined;
let materialIndexPath: string | undefined;
let materialLibrary: Promise<ReturnType<typeof import('./material-library').createMaterialLibrary>> | undefined;
let petAnchor: Rectangle | null = null;
let petAtCorner = true;
let normalBounds: Rectangle | null = null;
let lastAppliedBounds: Rectangle | null = null;
let previewTimer: ReturnType<typeof setTimeout> | null = null;
let previewGeneration = 0;
let roamTimer: ReturnType<typeof setInterval> | null = null;
let roamPlan: { origin: Rectangle; area: Rectangle; targetX: number; targetY?: number; startedAt: number; lastTick: number; rampMs: number } | null = null;
let roam: PetRoamState = { runId: 0, moving: false, direction: 'left', durationMs: 0, elapsedMs: 0, distancePx: 0, progress: 0 };
function roamSnapshot(): PetRoamState { return { ...roam }; }
function publishRoam(): Result<PetRoamState> {
  const state = roamSnapshot();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('astra:pet-roam-changed', state);
  writeStatus();
  return { ok: true, data: state };
}
function stopRoam(reason: PetRoamState['reason'] = 'stopped'): Result<PetRoamState> {
  if (roamTimer) clearInterval(roamTimer);
  roamTimer = null; roamPlan = null;
  if (!roam.moving) return { ok: true, data: roamSnapshot() };
  roam = { ...roam, moving: false, reason };
  return publishRoam();
}
/** Integrated smoothstep velocity: gentle take-off/braking, steady steps between. */
function roamProgress(elapsed: number, duration: number, ramp: number): number {
  const t = Math.min(duration, Math.max(0, elapsed));
  const integral = (u: number) => u * u * u - .5 * u * u * u * u;
  if (t < ramp) return ramp * integral(t / ramp) / (duration - ramp);
  if (t > duration - ramp) return 1 - ramp * integral((duration - t) / ramp) / (duration - ramp);
  return (t - ramp / 2) / (duration - ramp);
}
function stepRoam(): void {
  const plan = roamPlan;
  const window = mainWindow;
  if (!plan || !roam.moving) return;
  if (!window || window.isDestroyed() || pet.mode !== 'pet' || pet.chatOpen) { stopRoam('presentation'); return; }
  const now = Date.now();
  // A suspended computer or stalled compositor must not teleport the character.
  if (now < plan.lastTick || now - plan.lastTick > 1500) { stopRoam('suspended'); return; }
  plan.lastTick = now;
  const elapsedMs = Math.min(roam.durationMs, Math.max(0, now - plan.startedAt));
  const progress = roamProgress(elapsedMs, roam.durationMs, plan.rampMs);
  roam = { ...roam, elapsedMs, progress };
  const bounds = clampBounds({ ...plan.origin, x: plan.origin.x + (plan.targetX - plan.origin.x) * progress,
    y: plan.origin.y + ((plan.targetY ?? plan.origin.y) - plan.origin.y) * progress }, plan.area);
  petAnchor = bounds; lastAppliedBounds = bounds;
  // No focus changes, renderer reloads or status-file writes in this frame loop.
  const previous = window.getBounds();
  if (bounds.x !== previous.x || bounds.y !== previous.y) window.setBounds(bounds);
  if (elapsedMs >= roam.durationMs) stopRoam('complete');
}
function startRoam(direction?: PetRoamDirection): Result<PetRoamState> {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, error_code: 'WINDOW_UNAVAILABLE', data: roamSnapshot() };
  if (pet.mode !== 'pet') return { ok: false, error_code: 'NOT_PET_MODE', data: roamSnapshot() };
  if (pet.chatOpen) return { ok: false, error_code: 'CHAT_OPEN', data: roamSnapshot() };
  if (roam.moving) return { ok: true, data: roamSnapshot() };
  const origin = clampBounds(mainWindow.getBounds());
  const area = workArea(origin);
  const margin = Math.min(16, Math.max(0, (area.width - origin.width) / 2));
  const left = area.x + margin, right = area.x + area.width - origin.width - margin;
  const heading = direction || (origin.x - left >= right - origin.x ? 'left' : 'right');
  const targetX = heading === 'left' ? left : right;
  const distancePx = Math.abs(targetX - origin.x);
  if (distancePx < 24) return { ok: false, error_code: 'NO_ROAM_SPACE', data: roamSnapshot() };
  const durationMs = Math.round(distancePx / 75 * 1000 + 700);
  const now = Date.now();
  petAtCorner = false;
  roamPlan = { origin, area, targetX, startedAt: now, lastTick: now, rampMs: Math.min(700, durationMs / 3) };
  roam = { runId: roam.runId + 1, moving: true, direction: heading, durationMs, elapsedMs: 0, distancePx, progress: 0 };
  roamTimer = setInterval(stepRoam, 1000 / 60);
  roamTimer.unref?.();
  return publishRoam();
}
function movePetTo(params: { x: number; y: number; durationMs: number; kind?: PetRoamState['kind'] }): Result<PetRoamState> {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, error_code: 'WINDOW_UNAVAILABLE' };
  if (pet.mode !== 'pet' || pet.chatOpen) return { ok: false, error_code: 'PRESENTATION_BUSY' };
  stopRoam('interaction');
  const origin = clampBounds(mainWindow.getBounds());
  const area = workArea(origin);
  const target = clampBounds({ ...origin, x: params.x, y: params.y }, area);
  const distancePx = Math.abs(target.x - origin.x);
  const totalDistance = Math.hypot(target.x - origin.x, target.y - origin.y);
  if (totalDistance < 2) return { ok: true, data: roamSnapshot() };
  const now = Date.now();
  const durationMs = Math.min(30_000, Math.max(900, params.durationMs, totalDistance / 75 * 1000 + 700));
  petAtCorner = false;
  roamPlan = { origin, area, targetX: target.x, targetY: target.y, startedAt: now, lastTick: now, rampMs: Math.min(700, durationMs / 3) };
  roam = { runId: roam.runId + 1, moving: true, direction: target.x < origin.x ? 'left' : 'right',
    durationMs, elapsedMs: 0, distancePx, progress: 0, kind: params.kind ?? 'walk' };
  roamTimer = setInterval(stepRoam, 1000 / 60); roamTimer.unref?.();
  return publishRoam();
}
function workArea(bounds?: Rectangle | null): Rectangle {
  const display = bounds ? screen?.getDisplayMatching(bounds) : screen?.getPrimaryDisplay();
  return display?.workArea || { x: 0, y: 0, width: 1920, height: 1080 };
}
function clampBounds(bounds: Rectangle, area = workArea(bounds)): Rectangle {
  const width = Math.min(Math.max(1, Math.round(bounds.width)), area.width);
  const height = Math.min(Math.max(1, Math.round(bounds.height)), area.height);
  return { width, height, x: Math.round(Math.min(Math.max(bounds.x, area.x), area.x + area.width - width)),
    y: Math.round(Math.min(Math.max(bounds.y, area.y), area.y + area.height - height)) };
}
function petSizeForArea(area: Rectangle): Pick<Rectangle, 'width' | 'height'> {
  const standard = { width: Math.min(standardPetSize.width, area.width), height: Math.min(standardPetSize.height, area.height) };
  if (pet.size === 'standard') return standard;
  // Invert the Figure 2 fit in the renderer. The target area is the artwork
  // bounding rectangle, with the caption and toolbar reserve outside it.
  const artAspect = 903 / 1379;
  const coverage = pet.size === 'extra-large' ? .25 : .15;
  const artHeight = Math.min(Math.sqrt(area.width * area.height * coverage / artAspect),
    (area.height - 32 - 60) / 1.035, (area.width - 32) * .92 / artAspect);
  return {
    width: Math.max(standard.width, Math.ceil(artHeight * artAspect / .92)),
    height: Math.max(standard.height, Math.ceil(artHeight * 1.035 + 60)),
  };
}
function cornerBounds(corner: PetCorner, area = workArea(petAnchor)): Rectangle {
  const { width, height } = petSizeForArea(area);
  const margin = Math.min(16, Math.max(0, (area.width - width) / 2), Math.max(0, (area.height - height) / 2));
  return clampBounds({ width, height, x: corner.endsWith('right') ? area.x + area.width - width - margin : area.x + margin,
    y: corner.startsWith('bottom') ? area.y + area.height - height - margin : area.y + margin }, area);
}
function petSnapshot(): PetState {
  return { ...pet, ...(pet.characterOffset ? { characterOffset: { ...pet.characterOffset } } : {}),
    ...(petAnchor ? { characterSize: { width: petAnchor.width, height: petAnchor.height } } : {}) };
}
function publishPet(): Result<PetState> {
  const state = petSnapshot();
  mainWindow?.webContents.send('astra:pet-state-changed', state);
  mainWindow?.webContents.send('astra:mode-changed', state.mode);
  writeStatus();
  scheduleOwnWindowPreview();
  return { ok: true, data: state };
}
function scheduleOwnWindowPreview(): void {
  // Explicit local diagnostics only: this captures our own renderer, never the
  // desktop, microphone or other windows.
  if (process.env.AC1_PET_CAPTURE !== '1') return;
  if (previewTimer) clearTimeout(previewTimer);
  const generation = ++previewGeneration;
  previewTimer = setTimeout(async () => {
    const window = mainWindow; if (!window || window.isDestroyed()) return;
    try {
      const picture = await window.webContents.capturePage();
      if (generation !== previewGeneration || window !== mainWindow) return;
      const temporary = join(desktopRuntime, `desktop.pet.preview.${process.pid}.tmp`);
      writeFileSync(temporary, picture.toPNG(), { mode: 0o600 });
      renameSync(temporary, join(desktopRuntime, 'desktop.pet.preview.png'));
      writeStatus({ own_window_preview_saved: true });
    } catch { writeStatus({ own_window_preview_saved: false }); }
  }, 600);
}
function nativePetStatus(): Record<string, unknown> {
  const window = mainWindow && !mainWindow.isDestroyed?.() ? mainWindow : null;
  return { ...petSnapshot(), requested_window_backend: useXWayland ? 'x11' : 'native', transparent_window: true,
    roaming: roamSnapshot(),
    transparency_requested: pet.mode === 'pet', click_through: desktopWorld?.snapshot().clickThrough ?? false,
    always_on_top: window?.isAlwaysOnTop?.() ?? false,
    native_window_id: process.platform === 'linux' ? window?.getNativeWindowHandle?.().readUInt32LE(0) : undefined,
    requested_bounds: lastAppliedBounds, actual_bounds: window?.getBounds?.() || lastAppliedBounds };
}
function applyPresentation(): void {
  if (!mainWindow) return;
  desktopWorld?.setEnabled(pet.mode === 'pet' && !pet.chatOpen && desktopInputEnabled);
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  if (pet.mode === 'pet') {
    mainWindow.setMinimumSize?.(1, 1); mainWindow.setResizable?.(false);
    mainWindow.setBackgroundColor('#00000000'); mainWindow.setAlwaysOnTop?.(pet.pinned, 'floating');
    const area = workArea(petAnchor);
    if (!petAnchor || petAtCorner) petAnchor = cornerBounds(pet.corner, area);
    else {
      const { width, height } = petSizeForArea(area);
      petAnchor = clampBounds({ width, height, x: petAnchor.x + (petAnchor.width - width) / 2,
        y: petAnchor.y + petAnchor.height - height }, area);
    }
    const leftSpace = Math.max(0, petAnchor.x - area.x);
    const rightSpace = Math.max(0, area.x + area.width - petAnchor.x - petAnchor.width);
    // Keep the character planted where the user clicked. The panel opens on
    // whichever side has room, rather than clamping a right-anchored composite.
    pet.chatSide = leftSpace >= petChatSize.width ? 'left' : rightSpace >= petChatSize.width ? 'right'
      : leftSpace >= rightSpace ? 'left' : 'right';
    const extraWidth = pet.chatOpen ? Math.min(petChatSize.width, pet.chatSide === 'left' ? leftSpace : rightSpace) : 0;
    const width = petAnchor.width + extraWidth;
    const height = pet.chatOpen ? Math.max(petAnchor.height, Math.min(petChatSize.height, area.height)) : petAnchor.height;
    lastAppliedBounds = clampBounds({ width, height, x: petAnchor.x - (pet.chatSide === 'left' ? extraWidth : 0),
      y: petAnchor.y + petAnchor.height - height }, area);
    pet.characterOffset = { x: petAnchor.x - lastAppliedBounds.x, y: petAnchor.y - lastAppliedBounds.y };
  } else {
    mainWindow.setAlwaysOnTop?.(false); mainWindow.setBackgroundColor('#111827');
    const area = workArea(petAnchor);
    lastAppliedBounds = clampBounds(normalBounds || { x: area.x + (area.width - Math.min(1360, area.width)) / 2,
      y: area.y + (area.height - Math.min(860, area.height)) / 2, width: 1360, height: 860 }, area);
    mainWindow.setResizable?.(true);
    mainWindow.setMinimumSize?.(Math.min(900, area.width), Math.min(650, area.height));
  }
  mainWindow.setBounds?.(lastAppliedBounds);
  desktopWorld?.resetHitMap();
}
function changeMode(mode: Mode): Result<PetState> {
  stopRoam('presentation');
  if (pet.mode === 'window' && mode === 'pet') normalBounds = mainWindow?.getBounds?.() || normalBounds;
  pet.mode = mode; pet.chatOpen = false;
  applyPresentation(); return publishPet();
}
function setPetChat(open: boolean): Result<PetState> {
  if (open) stopRoam('interaction');
  if (pet.mode === 'pet') { pet.chatOpen = open; applyPresentation(); }
  return publishPet();
}
function snapPet(corner: PetCorner): Result<PetState> {
  stopRoam('interaction');
  petAtCorner = true; pet.corner = corner; petAnchor = cornerBounds(corner);
  applyPresentation(); return publishPet();
}
function isPetSize(value: unknown): value is PetSize {
  return typeof value === 'string' && Object.hasOwn(petSizeLabels, value);
}
function changePetSize(size: PetSize): Result<PetState> {
  if (pet.size === size) return { ok: true, data: petSnapshot() };
  if (!petSizePreference) return { ok: false, error_code: 'PET_SIZE_SAVE_FAILED' };
  try {
    const temporary = `${petSizePreference}.${process.pid}.tmp`;
    mkdirSync(dirname(petSizePreference), { recursive: true, mode: 0o700 });
    writeFileSync(temporary, `${JSON.stringify({ size })}\n`, { mode: 0o600 });
    renameSync(temporary, petSizePreference);
  } catch { return { ok: false, error_code: 'PET_SIZE_SAVE_FAILED' }; }
  stopRoam('presentation');
  pet.size = size;
  applyPresentation(); return publishPet();
}
function showPetMenu(): void {
  if (!mainWindow) return;
  stopRoam('interaction');
  desktopWorld?.holdInput('menu', true);
  Menu.buildFromTemplate([
    { label: pet.mode === 'pet' && pet.chatOpen ? '收起聊天面板' : '打开聊天面板', click: () => { if (pet.mode !== 'pet') changeMode('pet'); setPetChat(!pet.chatOpen); mainWindow?.show(); } },
    { label: pet.mode === 'pet' ? '切回普通窗口' : '切换为桌宠', click: () => changeMode(pet.mode === 'pet' ? 'window' : 'pet') },
    { type: 'separator' },
    { label: '放在角落', submenu: corners.map((corner, index) => ({ label: ['右下角', '左下角', '右上角', '左上角'][index], click: () => { if (pet.mode !== 'pet') changeMode('pet'); snapPet(corner); } })) },
    { label: '桌宠大小', submenu: (Object.keys(petSizeLabels) as PetSize[]).map(size => ({ label: petSizeLabels[size],
      type: 'radio', checked: pet.size === size, click: () => { changePetSize(size); } })) },
    { label: '桌宠置顶', type: 'checkbox', checked: pet.pinned, click: () => { pet.pinned = !pet.pinned; applyPresentation(); publishPet(); } },
    { type: 'separator' }, { label: '退出 Astra', click: () => app.quit() },
  ]).popup({ window: mainWindow, callback: () => desktopWorld?.holdInput('menu', false) });
}
const status: Record<string, unknown> = { pid: process.pid, started_at: new Date().toISOString(), renderer_loaded: false, react_mounted: false, ready: false, ready_to_show: false, live2d_first_frame: false, load_failure: null, closed: false };
function writeStatus(patch: Record<string, unknown> = {}): void {
  Object.assign(status, patch, { updated_at: new Date().toISOString(), pet: nativePetStatus() });
  status.ready = Boolean(status.renderer_loaded && status.react_mounted && status.ready_to_show && !status.load_failure && !status.closed);
  try {
    mkdirSync(desktopRuntime, { recursive: true, mode: 0o700 });
    const tmp = join(desktopRuntime, `desktop.status.${process.pid}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(status)}\n`, { mode: 0o600 });
    renameSync(tmp, join(desktopRuntime, 'desktop.status.json'));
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

function localMaterials() {
  const projectRoot = join(app.getPath('home'), 'Projects', 'astra-companion');
  const packagedIndex = join(projectRoot, 'output/astra-master-v2-20261114/material-library/catalog.json');
  let indexPath = materialIndexPath;
  try { if (statSync(packagedIndex).isFile()) indexPath = packagedIndex; } catch { /* User's existing catalog remains the fallback. */ }
  if (!indexPath) throw new Error('MATERIAL_NOT_READY');
  materialLibrary ??= import('./material-library').then(({ createMaterialLibrary }) => createMaterialLibrary({
    indexPath,
    roots: { drive: join(app.getPath('pictures'), 'Astra_Drive_恢复_20261111'),
      project: projectRoot, pictures: app.getPath('pictures') },
    reveal: (path) => shell.showItemInFolder(path),
    selectExportPath: async (suggestedName) => {
      if (!mainWindow || mainWindow.isDestroyed()) return undefined;
      const answer = await dialog.showSaveDialog(mainWindow, { title: '导出素材原文件', defaultPath: suggestedName });
      return answer.canceled ? undefined : answer.filePath;
    },
  })).catch((error: unknown) => { materialLibrary = undefined; throw error; });
  return materialLibrary;
}

async function materialResult<T>(operation: () => Promise<T>): Promise<Result<T>> {
  try { return { ok: true, data: await operation() }; }
  catch (error) {
    const code = error instanceof Error && /^(?:MATERIAL_[A-Z_]+|INVALID_PARAMS)$/.test(error.message)
      ? error.message : 'MATERIAL_NOT_AVAILABLE';
    return { ok: false, error_code: code };
  }
}

function setupIPC(): void {
  handle('astra:material-list', (query: MaterialLibraryQuery) => {
    if (!exactKeys(query, ['group', 'kind', 'query', 'archiveId', 'featured', 'duplicateOf', 'offset', 'limit'])) return { ok: false, error_code: 'INVALID_PARAMS' };
    return materialResult(async () => (await localMaterials()).list(query));
  });
  handle('astra:material-preview', (p) => {
    if (!exactKeys(p, ['id', 'thumbnail']) || !isId(p.id) || (p.thumbnail !== undefined && typeof p.thumbnail !== 'boolean')) {
      return { ok: false, error_code: 'INVALID_PARAMS' };
    }
    return materialResult(async () => (await localMaterials()).preview(p.id, p.thumbnail));
  });
  handle('astra:material-reveal', (id) => {
    if (!isId(id)) return { ok: false, error_code: 'INVALID_PARAMS' };
    return materialResult(async () => (await localMaterials()).reveal(id));
  });
  handle('astra:material-export', (id) => {
    if (!isId(id)) return { ok: false, error_code: 'INVALID_PARAMS' };
    return materialResult(async () => ({ saved: await (await localMaterials()).exportMember(id) }));
  });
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
    const mode = host.configured_approval_mode || host.approval_mode;
    const automatic = mode === 'session_auto' || mode === 'auto';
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
    scheduleOwnWindowPreview();
    return { ok: true };
  });
  handle('astra:original-dragon-frame', (p) => {
    if (!exactKeys(p, ['width', 'height']) || !Number.isInteger(p.width) || p.width < 1 || p.width > 16384
      || !Number.isInteger(p.height) || p.height < 1 || p.height > 16384) return { ok: false, error_code: 'INVALID_PARAMS' };
    writeStatus({ original_dragon_frame: { width: p.width, height: p.height, source: 'characters/white-dragon.png', at: new Date().toISOString() } });
    scheduleOwnWindowPreview();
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
  handle('astra:web-search', (params) => {
    if (!exactKeys(params, ['query', 'max_results'])) return { ok: false, error_code: 'INVALID_PARAMS' };
    const query = webSearchQuery(params.query);
    const limit = params.max_results;
    if (!query || (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 5))) {
      return { ok: false, error_code: 'INVALID_PARAMS' };
    }
    return action('web.search', { query, ...(limit === undefined ? {} : { max_results: limit }) });
  });
  handle('astra:open-web-source', async (raw) => {
    const url = publicWebUrl(raw);
    if (!url) return { ok: false, error_code: 'UNSAFE_WEB_SOURCE' };
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    try {
      if (!isIP(hostname)) {
        const addresses = await lookup(hostname, { all: true });
        if (!addresses.length || addresses.some(({ address, family }) => !publicIpAddress(address, family))) {
          return { ok: false, error_code: 'UNSAFE_WEB_SOURCE' };
        }
      }
      await shell.openExternal(url.href);
      return { ok: true };
    } catch {
      return { ok: false, error_code: 'WEB_SOURCE_OPEN_FAILED' };
    }
  });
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
  handle('astra:memory-reset-auto', async () => {
    const answer = await dialog.showMessageBox(mainWindow!, {
      type: 'question',
      title: '重置自动总结的对话风格与记忆',
      message: '清空已自动总结的对话风格和长期记忆？',
      detail: '清空后 Astra 会从后续对话重新学习你的风格和记忆，聊天记录不受影响。',
      buttons: ['取消', '确认重置'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (answer.response !== 1) return { ok: false, error_code: 'CANCELLED' };
    return action('memory.reset_auto', {});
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
    return changeMode(mode);
  });
  handle('astra:pet-state', (p) => {
    if (p !== undefined && !exactKeys(p, [])) return { ok: false, error_code: 'INVALID_PARAMS' };
    return { ok: true, data: petSnapshot() };
  });
  handle('astra:pet-chat', (open) => {
    if (typeof open !== 'boolean') return { ok: false, error_code: 'INVALID_PARAMS' };
    return setPetChat(open);
  });
  handle('astra:pet-move', (delta) => {
    if (!exactKeys(delta, ['dx','dy']) || !['dx','dy'].every((key) => typeof delta[key] === 'number' && Number.isFinite(delta[key]) && Math.abs(delta[key]) <= 2000)) return { ok: false, error_code: 'INVALID_PARAMS' };
    if (pet.mode !== 'pet') return { ok: false, error_code: 'NOT_PET_MODE' };
    stopRoam('interaction');
    petAtCorner = false;
    const anchor = petAnchor || cornerBounds(pet.corner);
    if (pet.chatOpen && lastAppliedBounds) {
      // Preserve the current character offset while dragging either chat side.
      const moved = clampBounds({ ...lastAppliedBounds, x: lastAppliedBounds.x + delta.dx, y: lastAppliedBounds.y + delta.dy });
      petAnchor = { ...anchor, x: moved.x + (pet.characterOffset?.x ?? 0), y: moved.y + (pet.characterOffset?.y ?? 0) };
      lastAppliedBounds = moved;
      mainWindow?.setBounds?.(moved);
      return publishPet();
    } else petAnchor = clampBounds({ ...anchor, x: anchor.x + delta.dx, y: anchor.y + delta.dy });
    applyPresentation(); return publishPet();
  });
  handle('astra:pet-roam-start', (p) => {
    if (p !== undefined && (!exactKeys(p, ['direction']) || (p.direction !== undefined && p.direction !== 'left' && p.direction !== 'right'))) return { ok: false, error_code: 'INVALID_PARAMS' };
    return startRoam(p?.direction);
  });
  handle('astra:pet-roam-stop', (p) => {
    if (p !== undefined && !exactKeys(p, [])) return { ok: false, error_code: 'INVALID_PARAMS' };
    return stopRoam();
  });
  handle('astra:pet-roam-state', (p) => {
    if (p !== undefined && !exactKeys(p, [])) return { ok: false, error_code: 'INVALID_PARAMS' };
    return { ok: true, data: roamSnapshot() };
  });
  handle('astra:desktop-world', (p) => {
    if (p !== undefined && !exactKeys(p, [])) return { ok: false, error_code: 'INVALID_PARAMS' };
    const state = desktopWorld?.snapshot();
    if (!state || !state.workArea) return { ok: false, error_code: 'DESKTOP_WORLD_UNAVAILABLE' };
    const coverage = state.capabilities.coverage;
    return { ok: true, data: { ...state,
      capabilities: { windows: !state.capabilities.available ? 'unavailable' : coverage === 'xwayland-only' ? 'xwayland-only' : 'full',
        passThrough: state.passThrough, reason: state.capabilities.reason },
      surfaces: state.surfaces.map(surface => ({ ...surface, kind: 'window' })),
    } };
  });
  handle('astra:pet-input-regions', (p) => {
    if (!desktopWorld) return { ok: false, error_code: 'DESKTOP_WORLD_UNAVAILABLE' };
    return desktopWorld.updateHitMap(p) ? { ok: true } : { ok: false, error_code: 'INVALID_INPUT_REGIONS' };
  });
  handle('astra:pet-input-enabled', (enabled) => {
    if (typeof enabled !== 'boolean') return { ok: false, error_code: 'INVALID_PARAMS' };
    desktopInputEnabled = enabled;
    desktopWorld?.setEnabled(enabled && pet.mode === 'pet' && !pet.chatOpen);
    return { ok: Boolean(desktopWorld), error_code: desktopWorld ? undefined : 'DESKTOP_WORLD_UNAVAILABLE' };
  });
  handle('astra:pet-move-to', (p) => {
    if (!exactKeys(p, ['x', 'y', 'durationMs', 'kind']) || !Number.isFinite(p.x) || !Number.isFinite(p.y)
      || Math.abs(p.x) > 100_000 || Math.abs(p.y) > 100_000 || !Number.isFinite(p.durationMs)
      || p.durationMs < 100 || p.durationMs > 30_000
      || (p.kind !== undefined && !['walk', 'retreat', 'restore', 'approach'].includes(p.kind))) return { ok: false, error_code: 'INVALID_PARAMS' };
    return movePetTo(p);
  });
  handle('astra:pet-snap', (corner) => {
    if (!corners.includes(corner)) return { ok: false, error_code: 'INVALID_PARAMS' };
    return snapPet(corner);
  });
  handle('astra:pet-size', (size) => {
    if (!isPetSize(size)) return { ok: false, error_code: 'INVALID_PARAMS' };
    return changePetSize(size);
  });
  handle('astra:pet-pin', (pinned) => {
    if (typeof pinned !== 'boolean') return { ok: false, error_code: 'INVALID_PARAMS' };
    stopRoam('presentation');
    pet.pinned = pinned; applyPresentation(); return publishPet();
  });
  handle('astra:pet-menu', (p) => {
    if (p !== undefined && !exactKeys(p, [])) return { ok: false, error_code: 'INVALID_PARAMS' };
    showPetMenu(); return { ok: true };
  });
  for (const name of ['minimize', 'maximize', 'close']) ipcMain.on(`astra:window-${name}`, (event) => {
    if (!trusted(event)) return;
    stopRoam('interaction');
    if (name === 'minimize') mainWindow?.minimize();
    if (name === 'maximize' && pet.mode === 'window') mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow?.maximize();
    if (name === 'close') mainWindow?.close();
  });
}
app.whenReady().then(() => {
  const userData = app.getPath?.('userData');
  if (userData) {
    petSizePreference = join(userData, 'pet-size.json');
    materialIndexPath = join(userData, 'material-library.json');
    try {
      const { size } = JSON.parse(readFileSync(petSizePreference, 'utf8'));
      if (isPetSize(size)) pet.size = size;
    } catch { /* Missing or invalid local preference uses the standard size. */ }
  }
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
  petAnchor = cornerBounds(pet.corner);
  mainWindow = new BrowserWindow({ ...petAnchor, title: previewState ? 'Astra · 动作预览' : 'Astra Companion · AC1', frame: false, transparent: true, hasShadow: false, resizable: false, show: false, backgroundColor: '#00000000', autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, allowRunningInsecureContent: false, spellcheck: false },
  });
  if (typeof mainWindow.setIgnoreMouseEvents === 'function' && typeof screen?.getCursorScreenPoint === 'function') {
    const ownWindow = mainWindow;
    void import('./desktop-world').then(({ createDesktopWorld }) => {
      if (mainWindow !== ownWindow || ownWindow.isDestroyed()) return;
      const scales = screen.getAllDisplays().map(display => display.scaleFactor);
      const uniformScale = scales.length && scales.every(value => value === scales[0]) ? scales[0] : 0;
      desktopWorld = createDesktopWorld({ window: ownWindow, screen,
        enabled: pet.mode === 'pet' && !pet.chatOpen && desktopInputEnabled,
        platform: process.platform, env: process.env,
        probeScript: join(__dirname, 'desktop-world-x11.py'),
        nativeToDipRect: process.platform === 'win32' && typeof screen.screenToDipRect === 'function'
          ? bounds => screen.screenToDipRect(null, bounds) : uniformScale > 0
            ? bounds => ({ x: bounds.x / uniformScale, y: bounds.y / uniformScale,
              width: bounds.width / uniformScale, height: bounds.height / uniformScale }) : undefined,
        getPetBounds: () => petAnchor || ownWindow.getBounds(),
      });
    }).catch(() => writeStatus({ desktop_world_error: 'DESKTOP_WORLD_INITIALIZATION_FAILED' }));
  }
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  if (!previewState && process.platform === 'linux' && typeof process.on === 'function') {
    process.on('SIGUSR2', () => {
      const window = mainWindow;
      if (!window || window.isDestroyed()) return;
      if (window.isMinimized()) window.restore();
      if (pet.mode === 'pet' && !pet.chatOpen) setPetChat(true);
      window.show();
      window.focus();
      writeStatus({ launcher_activated_at: new Date().toISOString() });
    });
    status.launcher_activation_signal = 'SIGUSR2';
  }
  writeStatus();
  setInterval(() => writeStatus(), 5000).unref();
  mainWindow.webContents.on('did-finish-load', () => { desktopWorld?.resetHitMap(); stopRoam('renderer'); writeStatus({ renderer_loaded: true }); });
  mainWindow.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => { if (isMainFrame) { stopRoam('renderer'); writeStatus({ load_failure: { code }, renderer_loaded: false }); } });
  mainWindow.webContents.on('render-process-gone', (_event, details) => { stopRoam('renderer'); writeStatus({ load_failure: { reason: details.reason }, ready_to_show: false }); });
  mainWindow.on('closed', () => { desktopWorld?.dispose(); desktopWorld = undefined; stopRoam('renderer'); microphoneAllowed = false; writeStatus({ closed: true, ready_to_show: false }); mainWindow = null; });
  mainWindow.on('minimize', () => stopRoam('interaction'));
  mainWindow.on('resize', () => { if (roam.moving) stopRoam('presentation'); });
  mainWindow.on('move', () => {
    const bounds = mainWindow?.getBounds?.();
    if (roam.moving && bounds && lastAppliedBounds && bounds.x === lastAppliedBounds.x && bounds.y === lastAppliedBounds.y) return;
    if (roam.moving) stopRoam('interaction');
    if (pet.mode === 'window' && bounds) normalBounds = bounds;
    if (pet.mode === 'pet' && bounds && petAnchor && lastAppliedBounds && (bounds.x !== lastAppliedBounds.x || bounds.y !== lastAppliedBounds.y)) {
      petAtCorner = false;
      petAnchor = clampBounds({ ...petAnchor, x: petAnchor.x + bounds.x - lastAppliedBounds.x, y: petAnchor.y + bounds.y - lastAppliedBounds.y });
      lastAppliedBounds = bounds;
    }
    writeStatus();
  });
  const displayChanged = () => {
    stopRoam('display');
    if (pet.mode === 'pet') { petAtCorner = true; petAnchor = cornerBounds(pet.corner); }
    applyPresentation(); publishPet();
  };
  screen?.on('display-removed', displayChanged); screen?.on('display-metrics-changed', displayChanged);
  mainWindow.once('ready-to-show', () => { applyPresentation(); writeStatus({ ready_to_show: true }); mainWindow?.show(); publishPet(); }); setupIPC();
  if (process.env.ELECTRON_RENDERER_URL) mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  else mainWindow.loadFile(rendererFile);
});
app.on('window-all-closed', () => app.quit());
