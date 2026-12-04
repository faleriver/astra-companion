import { useEffect, useRef, useState } from 'react';
import { desktopLifePreferences, desktopLifePoint, type DesktopLifePoint,
  type DesktopLifePreferences } from '../../utils/desktop-life-preferences';
import type { DragonEffectCue } from '../../utils/white-dragon-rig';

export type DesktopLifeRect = Readonly<{ x: number; y: number; width: number; height: number }>;
export type DesktopLifeWorld = Readonly<{
  petBounds: DesktopLifeRect;
  workArea: DesktopLifeRect;
  capabilities: { windows: 'xwayland-only' | 'unavailable' | 'full'; passThrough: boolean };
  surfaces: readonly { id: string; bounds: DesktopLifeRect; kind: 'window'; stackIndex: number }[];
}>;
export type DesktopLifeMove = DesktopLifePoint & {
  durationMs: number; kind: 'walk' | 'retreat' | 'restore' | 'approach';
};
type NativeResult<T = unknown> = { ok: boolean; data?: T; error_code?: string };
export interface DesktopLifeAPI {
  desktopWorldState?: () => Promise<NativeResult<DesktopLifeWorld>>;
  movePetTo?: (move: DesktopLifeMove) => Promise<NativeResult>;
  setPetInputEnabled?: (enabled: boolean) => Promise<NativeResult>;
}
export type DesktopLifeStatus = Readonly<{
  available: boolean; world: DesktopLifeWorld | null; focus: string;
  notice: string; error: string; suspendRoaming: boolean;
}>;
export type DesktopLifeTodo = Readonly<{ id: string; status: string; title: string }>;
const distance = (a: DesktopLifePoint, b: DesktopLifePoint) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const validRect = (rect: DesktopLifeRect | undefined): rect is DesktopLifeRect => !!rect
  && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0;
const safePoint = (point: DesktopLifePoint, world: DesktopLifeWorld): DesktopLifePoint => ({
  x: clamp(point.x, world.workArea.x, world.workArea.x + Math.max(0, world.workArea.width - world.petBounds.width)),
  y: clamp(point.y, world.workArea.y, world.workArea.y + Math.max(0, world.workArea.height - world.petBounds.height)),
});

/** Tracks observed transitions only. Historical completions are never replayed. */
export class DesktopLifeTodoTracker {
  private previous = new Map<string, string>();
  receive(rows: readonly unknown[]): DesktopLifeTodo[] {
    const next = new Map<string, string>(), completed: DesktopLifeTodo[] = [];
    for (const value of rows) {
      if (!value || typeof value !== 'object') continue;
      const row = value as Record<string, unknown>;
      if (typeof row.id !== 'string' || !row.id || row.id.length > 256 || typeof row.status !== 'string') continue;
      if (next.has(row.id)) continue;
      next.set(row.id, row.status);
      if (this.previous.get(row.id) === 'pending' && (row.status === 'completed' || row.status === 'done')) {
        completed.push({ id: row.id, status: row.status,
          title: typeof row.title === 'string' ? row.title.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 80) : '' });
      }
    }
    this.previous = next;
    return completed;
  }
}

/** Geometry decisions are independent of React, voice, screen contents and inference. */
export class DesktopLifePlanner {
  private workOrigin: DesktopLifePoint | null = null;
  private startup = true;
  private lastRequest = '';
  private movingUntil = 0;
  resetMoveIntent(): void { this.lastRequest = ''; this.movingUntil = 0; }
  private move(point: DesktopLifePoint, kind: DesktopLifeMove['kind'], world: DesktopLifeWorld, now: number): DesktopLifeMove | undefined {
    const target = safePoint(point, world), key = `${kind}:${Math.round(target.x)}:${Math.round(target.y)}`;
    if (key === this.lastRequest || distance(world.petBounds, target) < 6 && now >= this.movingUntil) return;
    const durationMs = clamp(Math.round(distance(world.petBounds, target) / 170 * 1000), 900, 4200);
    this.lastRequest = key;
    this.movingUntil = now + durationMs + 600;
    return { ...target, durationMs, kind };
  }
  restore(point: DesktopLifePoint, world: DesktopLifeWorld, now: number): DesktopLifeMove | undefined {
    this.lastRequest = '';
    return this.move(point, 'restore', world, now);
  }
  tick(input: { world: DesktopLifeWorld; preferences: DesktopLifePreferences; focus: string; chatOpen: boolean; now: number }): {
    move?: DesktopLifeMove; remember?: DesktopLifePoint;
  } {
    const { world, preferences, focus, chatOpen, now } = input;
    if (!validRect(world.petBounds) || !validRect(world.workArea)) return {};
    // The native chat layout already keeps the character beside its own panel.
    // Never drag an expanded conversation toward a screen or external window edge.
    if (chatOpen) return {};
    const working = focus === 'work' && preferences.autoYield;
    if (working) {
      let remember: DesktopLifePoint | undefined;
      if (!this.workOrigin) {
        this.workOrigin = this.startup && preferences.rememberedPosition ? preferences.rememberedPosition
          : { x: world.petBounds.x, y: world.petBounds.y };
        remember = this.workOrigin;
      }
      this.startup = false;
      const { workArea: area, petBounds: pet } = world;
      const right = preferences.workCorner.endsWith('right'), bottom = preferences.workCorner.startsWith('bottom');
      return { remember, move: this.move({
        x: right ? area.x + area.width - pet.width - 12 : area.x + 12,
        y: bottom ? area.y + area.height - pet.height - 12 : area.y + 12,
      }, 'retreat', world, now) };
    }
    if (this.workOrigin) {
      const point = this.workOrigin;
      this.workOrigin = null;
      this.startup = false;
      return { move: this.move(point, 'restore', world, now), remember: point };
    }
    if (this.startup) {
      this.startup = false;
      if (preferences.rememberedPosition && preferences.docking === 'free') {
        const move = this.move(preferences.rememberedPosition, 'restore', world, now);
        if (move) return { move };
      }
    }
    if (now < this.movingUntil) return {};
    if (preferences.docking === 'screen-edge') {
      return { move: this.move({ x: preferences.edge === 'left' ? world.workArea.x + 6
        : world.workArea.x + world.workArea.width - world.petBounds.width - 6,
      y: world.petBounds.y }, 'approach', world, now) };
    }
    if (preferences.docking === 'nearby-window' && world.capabilities.windows !== 'unavailable') {
      const candidates: { point: DesktopLifePoint; score: number }[] = [];
      for (const surface of world.surfaces) {
        if (surface.kind !== 'window' || !validRect(surface.bounds)) continue;
        const rect = surface.bounds;
        if (rect.x + rect.width <= world.workArea.x || rect.x >= world.workArea.x + world.workArea.width
          || rect.y + rect.height <= world.workArea.y || rect.y >= world.workArea.y + world.workArea.height) continue;
        for (const x of [rect.x + rect.width + 10, rect.x - world.petBounds.width - 10]) {
          if (x < world.workArea.x || x + world.petBounds.width > world.workArea.x + world.workArea.width) continue;
          const point = safePoint({ x, y: rect.y + rect.height - world.petBounds.height }, world);
          candidates.push({ point, score: distance(world.petBounds, point) });
        }
      }
      candidates.sort((a, b) => a.score - b.score);
      return candidates[0] ? { move: this.move(candidates[0].point, 'approach', world, now) } : {};
    }
    if (preferences.docking === 'free' && (!preferences.rememberedPosition || distance(preferences.rememberedPosition, world.petBounds) >= 2)) {
      return { remember: { x: world.petBounds.x, y: world.petBounds.y } };
    }
    return {};
  }
}

export type DesktopLifeOptions = {
  active: boolean; chatOpen: boolean; focus?: string; todos?: readonly unknown[]; api?: DesktopLifeAPI | null;
  canMove?: () => boolean;
  onCue?: (cue: DragonEffectCue) => void; onNotice?: (message: string) => void;
};
export const desktopLifeCommandEvent = 'astra-desktop-life-command';
export const desktopLifeStatusEvent = 'astra-desktop-life-status';

export function useDesktopLife(options: DesktopLifeOptions): DesktopLifeStatus {
  const current = useRef(options); current.current = options;
  const planner = useRef(new DesktopLifePlanner());
  const todos = useRef(new DesktopLifeTodoTracker());
  const focus = useRef(options.focus ?? 'off');
  if (options.focus !== undefined) focus.current = options.focus;
  const world = useRef<DesktopLifeWorld | null>(null);
  const [status, setStatus] = useState<DesktopLifeStatus>({ available: false, world: null,
    focus: focus.current, notice: '', error: '', suspendRoaming: false });
  const taskReceiver = useRef<(rows: readonly unknown[]) => void>(() => {});
  useEffect(() => { if (options.todos) taskReceiver.current(options.todos); }, [options.todos]);

  useEffect(() => {
    const api = options.api ?? (typeof window !== 'undefined' ? window.astra as unknown as DesktopLifeAPI : null);
    if (!options.active || !api) return;
    planner.current = new DesktopLifePlanner();
    todos.current = new DesktopLifeTodoTracker();
    let live = true, reading = false, rerun = false, noticeTimer = 0;
    let notice = '', error = '', lastInputPreference: boolean | undefined;
    const publish = () => {
      if (!live) return;
      const preferences = desktopLifePreferences.getSnapshot();
      const next: DesktopLifeStatus = { available: Boolean(api.desktopWorldState && api.movePetTo), world: world.current,
        focus: focus.current, notice, error, suspendRoaming: current.current.chatOpen
          || focus.current === 'work' && preferences.autoYield || preferences.docking !== 'free' };
      setStatus(next);
      window.dispatchEvent(new CustomEvent(desktopLifeStatusEvent, { detail: next }));
    };
    const announce = (message: string) => {
      notice = message;
      current.current.onNotice?.(message);
      clearTimeout(noticeTimer);
      noticeTimer = window.setTimeout(() => { notice = ''; publish(); }, 7000);
      publish();
    };
    taskReceiver.current = rows => {
      const completed = todos.current.receive(rows);
      if (!desktopLifePreferences.getSnapshot().celebrateTasks || !completed.length || document.visibilityState !== 'visible') return;
      current.current.onCue?.({ gesture: 'bow', emotion: 'warm' });
      announce(completed.length === 1 ? `又完成一件事，辛苦啦。${completed[0].title ? `「${completed[0].title}」已完成。` : ''}`
        : `${completed.length} 件待办已完成，辛苦啦。`);
    };
    if (current.current.todos) taskReceiver.current(current.current.todos);
    const readWorld = async () => {
      if (!live || document.visibilityState !== 'visible' || !api.desktopWorldState) return;
      if (reading) { rerun = true; return; }
      reading = true;
      try {
        const result = await api.desktopWorldState();
        if (!live) return;
        if (!result.ok || !result.data || !validRect(result.data.petBounds) || !validRect(result.data.workArea)) {
          error = '暂时无法读取桌面位置'; publish(); return;
        }
        world.current = result.data;
        error = '';
        const preferences = desktopLifePreferences.getSnapshot();
        if (api.setPetInputEnabled && result.data.capabilities.passThrough && lastInputPreference !== preferences.transparentPassThrough) {
          const inputPreference = preferences.transparentPassThrough;
          lastInputPreference = inputPreference;
          void api.setPetInputEnabled(inputPreference).then(result => {
            if (live && !result.ok) { error = '透明穿透设置暂未生效'; publish(); }
          }).catch(() => { if (live) { error = '透明穿透设置暂未生效'; publish(); } });
        }
        const action = current.current.canMove?.() === false ? {} : planner.current.tick({ world: result.data, preferences,
          focus: focus.current, chatOpen: current.current.chatOpen, now: performance.now() });
        if (action.remember) desktopLifePreferences.remember(action.remember);
        if (action.move && api.movePetTo && current.current.canMove?.() !== false) {
          void api.movePetTo(action.move).then(result => {
            if (live && !result.ok) { error = '这次移动未能完成，可稍后重试'; publish(); }
          }).catch(() => { if (live) { error = '这次移动未能完成，可稍后重试'; publish(); } });
        }
        publish();
      } catch { if (live) { error = '桌面连接暂不可用'; publish(); } }
      finally { reading = false; if (live && rerun) { rerun = false; void readWorld(); } }
    };
    const receiveCore = (event: Event) => {
      const data = (event as CustomEvent).detail;
      if (!data || typeof data !== 'object') return;
      if (data.focus === 'work' || data.focus === 'rest' || data.focus === 'off') focus.current = data.focus;
      if (Array.isArray(data.todos)) taskReceiver.current(data.todos);
      void readWorld();
    };
    const receiveFocus = (event: Event) => {
      const value = (event as CustomEvent).detail;
      if (value === 'work' || value === 'rest' || value === 'off') { focus.current = value; void readWorld(); }
    };
    const command = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.command === 'preview') {
        const cue: DragonEffectCue | null = detail.scene === 'stretch' ? { gesture: 'stretch', emotion: 'warm' }
          : detail.scene === 'look-around' ? { gesture: 'lookaround', emotion: 'curious' }
            : detail.scene === 'quiet' ? { gesture: 'listen', emotion: 'warm' } : null;
        if (cue) current.current.onCue?.(cue);
      } else if (detail?.command === 'remember' && api.desktopWorldState) {
        void api.desktopWorldState().then(result => {
          if (!live || !result.ok || !result.data || !validRect(result.data.petBounds)) return;
          world.current = result.data;
          desktopLifePreferences.remember(result.data.petBounds); announce('记住这里啦。');
        }).catch(() => { if (live) announce('暂时没能记住位置，请稍后重试。'); });
      } else if (detail?.command === 'restore' && world.current && api.movePetTo) {
        const point = desktopLifePoint(desktopLifePreferences.getSnapshot().rememberedPosition);
        if (point && current.current.canMove?.() !== false) {
          const move = planner.current.restore(point, world.current, performance.now());
          if (move) void api.movePetTo(move).then(result => {
            if (live && !result.ok) { error = '这次移动未能完成，可稍后重试'; publish(); }
          }).catch(() => { if (live) { error = '这次移动未能完成，可稍后重试'; publish(); } });
        }
      } else if (detail?.command === 'dock') { planner.current.resetMoveIntent(); void readWorld(); }
    };
    const unsubscribe = desktopLifePreferences.subscribe(() => { publish(); void readWorld(); });
    window.addEventListener('astra-core-state', receiveCore);
    window.addEventListener('astra-focus', receiveFocus);
    window.addEventListener(desktopLifeCommandEvent, command);
    document.addEventListener('visibilitychange', readWorld);
    const timer = window.setInterval(readWorld, 1500);
    void readWorld(); publish();
    return () => {
      live = false; clearInterval(timer); clearTimeout(noticeTimer);
      unsubscribe(); taskReceiver.current = rows => { todos.current.receive(rows); };
      window.removeEventListener('astra-core-state', receiveCore);
      window.removeEventListener('astra-focus', receiveFocus);
      window.removeEventListener(desktopLifeCommandEvent, command);
      document.removeEventListener('visibilitychange', readWorld);
    };
  }, [options.active, options.api]);
  useEffect(() => {
    if (!options.active || !options.chatOpen || !desktopLifePreferences.getSnapshot().followChat) return;
    current.current.onCue?.({ gesture: 'listen', emotion: 'warm' });
  }, [options.active, options.chatOpen]);
  return status;
}
