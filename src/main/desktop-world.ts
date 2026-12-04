import { execFile } from 'node:child_process';

export interface WorldPoint { x: number; y: number }
export interface WorldRect extends WorldPoint { width: number; height: number }
export interface DesktopHitMap {
  sequence: number;
  viewport: { width: number; height: number };
  mask?: { width: number; height: number; data: number[] | Uint8Array; bounds: WorldRect };
  rects: WorldRect[];
  dragging?: boolean;
}
export interface DesktopSurface extends WorldRect {
  id: string; stack: number; mapped: boolean; minimized: boolean; fullscreen: boolean;
  kind: 'normal' | 'dialog' | 'dock' | 'desktop' | 'other';
  onCurrentDesktop?: boolean;
}
export interface SurfaceProbe {
  available: boolean;
  backend: 'x11' | 'xwayland' | 'unsupported';
  coverage: 'all-x11' | 'xwayland-only' | 'none';
  reason?: string;
  windows: DesktopSurface[];
}
interface WindowPort {
  isDestroyed(): boolean;
  getBounds(): WorldRect;
  getContentBounds?(): WorldRect;
  getNativeWindowHandle?(): Buffer;
  setIgnoreMouseEvents(ignore: boolean, options?: { forward: boolean }): void;
}
interface ScreenPort {
  getCursorScreenPoint(): WorldPoint;
  getAllDisplays?(): { scaleFactor: number }[];
  getDisplayMatching?(bounds: WorldRect): { workArea: WorldRect };
  getPrimaryDisplay?(): { workArea: WorldRect };
}
export interface DesktopWorldOptions {
  window: WindowPort;
  screen: ScreenPort;
  enabled?: boolean;
  platform?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  autoStart?: boolean;
  pointerIntervalMs?: number;
  hitMapTtlMs?: number;
  probeIntervalMs?: number;
  /** Explicit packaged path; absence reports unavailable instead of guessing. */
  probeScript?: string;
  probeWindows?: () => Promise<SurfaceProbe>;
  /** Native X11 physical pixels -> Electron DIP. Required for scaled displays. */
  nativeToDipRect?: (bounds: WorldRect) => WorldRect;
  getPetBounds?: () => WorldRect;
  /**
   * Whether getCursorScreenPoint() keeps tracking the pointer over other
   * applications. Under XWayland it only updates while the pointer is over one
   * of our X11 surfaces, so once input is ignored the position freezes and the
   * window can never become clickable again. Default true (real X11, Windows).
   */
  globalPointer?: boolean;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export function validWorldRect(value: unknown): value is WorldRect {
  if (!value || typeof value !== 'object') return false;
  const rect = value as WorldRect;
  return finite(rect.x) && finite(rect.y) && finite(rect.width) && finite(rect.height)
    && Math.abs(rect.x) <= 1_000_000 && Math.abs(rect.y) <= 1_000_000
    && rect.width > 0 && rect.height > 0 && rect.width <= 100_000 && rect.height <= 100_000;
}
export function containsWorldPoint(rect: WorldRect, point: WorldPoint): boolean {
  return point.x >= rect.x && point.y >= rect.y && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
}
export function intersectWorldRects(a: WorldRect, b: WorldRect): WorldRect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}
/** Strictly bounded IPC input; retained data is copied so it cannot mutate later. */
export function validateDesktopHitMap(value: unknown): DesktopHitMap | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as DesktopHitMap;
  if (!Number.isSafeInteger(input.sequence) || input.sequence < 0 || !input.viewport
    || !finite(input.viewport.width) || !finite(input.viewport.height)
    || input.viewport.width < 1 || input.viewport.height < 1
    || input.viewport.width > 16_384 || input.viewport.height > 16_384
    || !Array.isArray(input.rects) || input.rects.length > 32
    || !input.rects.every(validWorldRect)
    || (input.dragging !== undefined && typeof input.dragging !== 'boolean')) return null;
  const viewport = { width: input.viewport.width, height: input.viewport.height };
  const result: DesktopHitMap = { sequence: input.sequence, viewport,
    rects: input.rects.map(({ x, y, width, height }) => ({ x, y, width, height })), dragging: input.dragging === true };
  if (input.mask) {
    const mask = input.mask;
    if (!Number.isInteger(mask.width) || !Number.isInteger(mask.height) || mask.width < 1 || mask.height < 1
      || mask.width > 256 || mask.height > 256 || mask.width * mask.height > 32_768
      || !validWorldRect(mask.bounds) || (!Array.isArray(mask.data) && !(mask.data instanceof Uint8Array))
      || mask.data.length !== mask.width * mask.height) return null;
    for (const byte of mask.data) if (!Number.isInteger(byte) || byte < 0 || byte > 255) return null;
    result.mask = { width: mask.width, height: mask.height, data: Uint8Array.from(mask.data), bounds: { ...mask.bounds } };
  }
  return result;
}
export function hitTestDesktopMap(map: DesktopHitMap, point: WorldPoint, threshold = 24): boolean {
  if (map.rects.some(rect => containsWorldPoint(rect, point))) return true;
  const mask = map.mask;
  if (!mask || !containsWorldPoint(mask.bounds, point)) return false;
  const x = Math.floor((point.x - mask.bounds.x) / mask.bounds.width * mask.width);
  const y = Math.floor((point.y - mask.bounds.y) / mask.bounds.height * mask.height);
  return mask.data[y * mask.width + x] >= threshold;
}
export function normalizeNativeWindowId(id: unknown): string | null {
  try {
    if (typeof id !== 'number' && typeof id !== 'string' && typeof id !== 'bigint') return null;
    if (typeof id === 'number' && (!Number.isSafeInteger(id) || id <= 0)) return null;
    if (typeof id === 'string' && !/^(?:0x[0-9a-f]+|\d+)$/i.test(id)) return null;
    const number = BigInt(id);
    return number > 0n ? number.toString() : null;
  } catch { return null; }
}
/** Only usable mapped application windows, in bottom-to-top stacking order. */
export function filterDesktopSurfaces(value: unknown, ownWindowIds: unknown[] = []): DesktopSurface[] {
  if (!Array.isArray(value)) return [];
  const own = new Set(ownWindowIds.map(normalizeNativeWindowId).filter(Boolean));
  const windows = new Map<string, DesktopSurface>();
  for (const item of value.slice(0, 512)) {
    if (!validWorldRect(item)) continue;
    const window = item as DesktopSurface, id = normalizeNativeWindowId(window.id);
    if (!id || own.has(id) || !finite(window.stack) || window.mapped !== true || window.minimized || window.onCurrentDesktop === false
      || (window.kind !== 'normal' && window.kind !== 'dialog')) continue;
    const entry: DesktopSurface = { id, x: window.x, y: window.y, width: window.width, height: window.height,
      stack: window.stack, mapped: true, minimized: false, fullscreen: window.fullscreen === true,
      kind: window.kind, onCurrentDesktop: true };
    if (!windows.has(id) || windows.get(id)!.stack < entry.stack) windows.set(id, entry);
  }
  return [...windows.values()].sort((a, b) => a.stack - b.stack);
}
export interface DesktopLedge { windowId: string; x: number; y: number; width: number; stack: number }
/** Exposed top edges only: higher windows remove hidden portions of a ledge. */
export function desktopWindowLedges(windows: DesktopSurface[], workArea: WorldRect, minimumWidth = 64): DesktopLedge[] {
  const result: DesktopLedge[] = [];
  for (const window of windows) {
    if (window.fullscreen || window.y <= workArea.y + 8 || window.y >= workArea.y + workArea.height - 24) continue;
    let intervals = [[Math.max(window.x, workArea.x), Math.min(window.x + window.width, workArea.x + workArea.width)]];
    for (const front of windows) {
      if (front.stack <= window.stack || front.y > window.y || front.y + front.height <= window.y) continue;
      intervals = intervals.flatMap(([left, right]) => {
        if (front.x >= right || front.x + front.width <= left) return [[left, right]];
        return [[left, Math.min(right, front.x)], [Math.max(left, front.x + front.width), right]].filter(([a, b]) => b > a);
      });
    }
    for (const [left, right] of intervals) if (right - left >= minimumWidth) result.push({ windowId: window.id,
      x: left, y: window.y, width: right - left, stack: window.stack });
  }
  return result;
}
/** Partial overlap hints; full-screen/full-body covers must never hide the pet. */
export function desktopWindowOcclusions(character: WorldRect, windows: DesktopSurface[], characterStack = -Infinity): WorldRect[] {
  return windows.filter(window => !window.fullscreen && window.stack > characterStack).flatMap(window => {
    const overlap = intersectWorldRects(character, window);
    if (!overlap || overlap.width * overlap.height >= character.width * character.height * .8) return [];
    // Keep the upper fifth visible even when several separate windows overlap.
    const visibleHead = { ...character, y: character.y + character.height * .2, height: character.height * .8 };
    const safe = intersectWorldRects(overlap, visibleHead);
    return safe ? [safe] : [];
  });
}

export function probeX11DesktopWindows(script: string | undefined, platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): Promise<SurfaceProbe> {
  const wayland = env.XDG_SESSION_TYPE === 'wayland' || Boolean(env.WAYLAND_DISPLAY);
  const unavailable = (reason: string): SurfaceProbe => ({ available: false, backend: 'unsupported', coverage: 'none', reason, windows: [] });
  if (platform !== 'linux') return Promise.resolve(unavailable('WINDOW_GEOMETRY_UNSUPPORTED_PLATFORM'));
  if (!env.DISPLAY) return Promise.resolve(unavailable(wayland ? 'WAYLAND_WINDOW_GEOMETRY_UNAVAILABLE' : 'X11_DISPLAY_UNAVAILABLE'));
  if (!script) return Promise.resolve(unavailable('X11_PROBE_NOT_CONFIGURED'));
  return new Promise(resolve => {
    execFile('python3', [script], { timeout: 1800, maxBuffer: 192 * 1024, env, windowsHide: true }, (error, stdout) => {
      if (error) { resolve(unavailable('X11_PROBE_FAILED')); return; }
      try {
        const value = JSON.parse(stdout);
        if (value.available !== true || !Array.isArray(value.windows)) {
          resolve(unavailable(typeof value.reason === 'string' ? value.reason.slice(0, 100) : 'X11_PROBE_UNAVAILABLE')); return;
        }
        resolve({ available: true, backend: wayland ? 'xwayland' : 'x11', coverage: wayland ? 'xwayland-only' : 'all-x11',
          ...(wayland ? { reason: 'NATIVE_WAYLAND_WINDOWS_NOT_EXPOSED' } : {}), windows: value.windows.slice(0, 512) });
      } catch { resolve(unavailable('X11_PROBE_INVALID_RESULT')); }
    });
  });
}

export function supportsGlobalPointerPolling(
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (platform !== 'linux') return true;
  if (env.XDG_SESSION_TYPE === 'wayland' || Boolean(env.WAYLAND_DISPLAY)) return false;
  return Boolean(env.DISPLAY);
}

export function createDesktopWorld(options: DesktopWorldOptions) {
  const now = options.now || Date.now;
  const ttl = Math.min(10_000, Math.max(500, options.hitMapTtlMs ?? 3000));
  let enabled = options.enabled ?? true, disposed = false, ignored: boolean | null = null;
  const globalPointer = options.globalPointer ?? supportsGlobalPointerPolling(options.platform, options.env);
  let map: DesktopHitMap | null = null, receivedAt = 0, rejectedMaps = 0, inputReason = 'initializing';
  let dragUntil = 0;
  const holds = new Map<string, number>();
  let probing = false, probeGeneration = 0, surfacesAt = 0;
  let probe: SurfaceProbe = { available: false, backend: 'unsupported', coverage: 'none', reason: 'NOT_PROBED', windows: [] };
  let lastPetBounds: WorldRect = { x: 0, y: 0, width: 1, height: 1 };
  let pointerTimer: ReturnType<typeof setInterval> | undefined, probeTimer: ReturnType<typeof setInterval> | undefined;
  const ownWindowId = () => {
    try { const handle = options.window.getNativeWindowHandle?.(); return handle && handle.length >= 4 ? String(handle.readUInt32LE(0)) : null; }
    catch { return null; }
  };
  const applyIgnore = (value: boolean) => {
    if (ignored === value || options.window.isDestroyed()) return;
    try { options.window.setIgnoreMouseEvents(value, { forward: true }); ignored = value; } catch { ignored = null; }
  };
  const poll = () => {
    if (disposed) return;
    if (options.window.isDestroyed()) { dispose(); return; }
    const time = now();
    for (const [key, expires] of holds) if (time >= expires) holds.delete(key);
    // Without a global pointer, ignoring input would freeze the cursor reading
    // and strand the window click-through. Keep ordinary input instead.
    if (!globalPointer) { inputReason = 'pointer-untracked'; applyIgnore(false); return; }
    if (!enabled || holds.size || time < dragUntil) {
      inputReason = !enabled ? 'disabled' : holds.size ? 'held' : 'dragging'; applyIgnore(false); return;
    }
    let bounds: WorldRect, cursor: WorldPoint;
    try {
      bounds = options.window.getContentBounds?.() || options.window.getBounds();
      cursor = options.screen.getCursorScreenPoint();
      if (!validWorldRect(bounds) || !finite(cursor.x) || !finite(cursor.y)) throw new Error('INVALID_CURSOR_GEOMETRY');
    } catch { inputReason = 'cursor-unavailable'; applyIgnore(false); return; }
    if (!containsWorldPoint(bounds, cursor)) { inputReason = 'outside'; applyIgnore(true); return; }
    if (!map || time < receivedAt || time - receivedAt > ttl
      || Math.abs(map.viewport.width - bounds.width) > 2 || Math.abs(map.viewport.height - bounds.height) > 2) {
      inputReason = !map ? 'waiting-for-map' : 'stale-map'; applyIgnore(false); return;
    }
    const point = { x: (cursor.x - bounds.x) * map.viewport.width / bounds.width,
      y: (cursor.y - bounds.y) * map.viewport.height / bounds.height };
    const hit = hitTestDesktopMap(map, point);
    inputReason = hit ? 'paint-or-control' : 'transparent'; applyIgnore(!hit);
  };
  const refreshSurfaces = async () => {
    if (disposed || probing) return;
    probing = true;
    const generation = ++probeGeneration;
    try {
      const result = await (options.probeWindows?.() ?? probeX11DesktopWindows(options.probeScript, options.platform, options.env));
      if (disposed || generation !== probeGeneration) return;
      const own = ownWindowId();
      let windows = filterDesktopSurfaces(result.windows, own ? [own] : []);
      const displays = options.screen.getAllDisplays?.() ?? [];
      const scaleKnown = options.nativeToDipRect || (displays.length > 0 && displays.every(display => display.scaleFactor === 1));
      if (windows.length && !scaleKnown) {
        probe = { ...result, available: false, reason: 'NATIVE_TO_DIP_MAPPING_UNAVAILABLE', windows: [] };
      } else {
        let failedConversions = 0;
        if (options.nativeToDipRect) windows = windows.flatMap(window => {
          try { const bounds = options.nativeToDipRect!({ x: window.x, y: window.y, width: window.width, height: window.height });
            if (validWorldRect(bounds)) return [{ ...window, ...bounds }];
          } catch { /* Electron does not expose every screen conversion on every backend. */ }
          failedConversions++; return [];
        });
        probe = failedConversions && !windows.length
          ? { ...result, available: false, reason: 'NATIVE_TO_DIP_MAPPING_FAILED', windows: [] }
          : { ...result, windows };
      }
      surfacesAt = now();
    } catch { if (!disposed) probe = { available: false, backend: 'unsupported', coverage: 'none', reason: 'PROBE_ERROR', windows: [] }; }
    finally { probing = false; }
  };
  const snapshot = () => {
    try {
      if (!options.window.isDestroyed()) {
        const bounds = options.getPetBounds?.() || options.window.getBounds();
        if (validWorldRect(bounds)) lastPetBounds = { ...bounds };
      }
    } catch { /* The window may close before the final status snapshot. */ }
    const petBounds = lastPetBounds;
    const workArea = options.screen.getDisplayMatching?.(petBounds)?.workArea || options.screen.getPrimaryDisplay?.()?.workArea || null;
    const windows = probe.available && now() >= surfacesAt && now() - surfacesAt <= 6000 ? probe.windows.map(window => ({ ...window })) : [];
    const capabilities = { available: probe.available, backend: probe.backend, coverage: probe.coverage, reason: probe.reason };
    return { petBounds: { ...petBounds }, workArea: workArea && { ...workArea }, capabilities,
    surfaces: windows.map(window => ({ id: window.id, bounds: { x: window.x, y: window.y, width: window.width, height: window.height },
      kind: window.kind, stackIndex: window.stack, fullscreen: window.fullscreen })), enabled, clickThrough: ignored === true, inputReason,
    passThrough: globalPointer,
    hitMapSequence: map?.sequence ?? null, hitMapAgeMs: map ? Math.max(0, now() - receivedAt) : null, rejectedMaps,
    capability: capabilities,
    surfacesAgeMs: surfacesAt ? Math.max(0, now() - surfacesAt) : null,
    windows };
  };
  function dispose() {
    if (disposed) return;
    disposed = true; probeGeneration++;
    if (pointerTimer) clearInterval(pointerTimer);
    if (probeTimer) clearInterval(probeTimer);
    holds.clear(); applyIgnore(false);
  }
  if (options.autoStart !== false) {
    if (globalPointer) {
      pointerTimer = setInterval(poll, Math.min(80, Math.max(40, options.pointerIntervalMs ?? 60)));
      pointerTimer.unref?.();
    }
    probeTimer = setInterval(() => { void refreshSurfaces(); }, Math.min(10_000, Math.max(800, options.probeIntervalMs ?? 2000)));
    probeTimer.unref?.();
    poll(); void refreshSurfaces();
  }
  return {
    updateHitMap(payload: unknown): boolean {
      if (disposed) return false;
      const next = validateDesktopHitMap(payload);
      if (!next || (map && next.sequence <= map.sequence)) { rejectedMaps++; return false; }
      map = next; receivedAt = now(); dragUntil = next.dragging ? now() + 2500 : 0; poll(); return true;
    },
    setEnabled(value: boolean) { enabled = value; poll(); },
    /** Main-owned menus/drags; renewable lease prevents an abandoned lock. */
    holdInput(reason: string, held: boolean, durationMs = 30_000) {
      if (held) holds.set(reason.slice(0, 80), now() + Math.min(120_000, Math.max(100, durationMs)));
      else holds.delete(reason.slice(0, 80));
      poll();
    },
    /** On renderer navigation, permit a new sequence and immediately restore input. */
    resetHitMap() { map = null; receivedAt = 0; dragUntil = 0; poll(); },
    poll, refreshSurfaces, snapshot, dispose,
  };
}
