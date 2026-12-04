import type { PetCorner } from '../../../shared/astra';

export type DesktopLifePoint = Readonly<{ x: number; y: number }>;
export type DesktopLifeDocking = 'free' | 'screen-edge' | 'nearby-window';
export type DesktopLifePreferences = Readonly<{
  version: 1;
  docking: DesktopLifeDocking;
  edge: 'left' | 'right';
  workCorner: PetCorner;
  autoYield: boolean;
  followChat: boolean;
  transparentPassThrough: boolean;
  celebrateTasks: boolean;
  rememberedPosition: DesktopLifePoint | null;
}>;

export const desktopLifePreferenceKey = 'astra.desktop-life.v1';
const corners: readonly PetCorner[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
const dockings: readonly DesktopLifeDocking[] = ['free', 'screen-edge', 'nearby-window'];
const defaults: DesktopLifePreferences = Object.freeze({
  version: 1, docking: 'free', edge: 'right', workCorner: 'bottom-right', autoYield: true,
  followChat: true, transparentPassThrough: true, celebrateTasks: true, rememberedPosition: null,
});
type StoragePort = Pick<Storage, 'getItem' | 'setItem'>;
type PreferencePatch = Partial<Omit<DesktopLifePreferences, 'version'>>;

export function desktopLifePoint(value: unknown): DesktopLifePoint | null {
  if (!value || typeof value !== 'object') return null;
  const { x, y } = value as Record<string, unknown>;
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
    && Math.abs(x) <= 100000 && Math.abs(y) <= 100000 ? Object.freeze({ x, y }) : null;
}

function normalize(value: unknown, base: DesktopLifePreferences = defaults): DesktopLifePreferences {
  const data = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const bool = (key: keyof DesktopLifePreferences) => typeof data[key] === 'boolean' ? data[key] as boolean : base[key] as boolean;
  return Object.freeze({
    version: 1,
    docking: dockings.includes(data.docking as DesktopLifeDocking) ? data.docking as DesktopLifeDocking : base.docking,
    edge: data.edge === 'left' || data.edge === 'right' ? data.edge : base.edge,
    workCorner: corners.includes(data.workCorner as PetCorner) ? data.workCorner as PetCorner : base.workCorner,
    autoYield: bool('autoYield'), followChat: bool('followChat'), transparentPassThrough: bool('transparentPassThrough'),
    celebrateTasks: bool('celebrateTasks'),
    rememberedPosition: data.rememberedPosition === null ? null : desktopLifePoint(data.rememberedPosition) ?? base.rememberedPosition,
  });
}

/** Local presentation preferences only. It never writes voice or model settings. */
export class DesktopLifePreferenceStore {
  private value: DesktopLifePreferences = defaults;
  private listeners = new Set<() => void>();

  constructor(private readonly storage?: StoragePort) {
    try {
      const raw = storage?.getItem(desktopLifePreferenceKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.version === 1) this.value = normalize(parsed);
      }
    } catch { /* Storage is optional; retain the current in-memory preference. */ }
  }
  getSnapshot = (): DesktopLifePreferences => this.value;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  update = (patch: PreferencePatch): void => {
    const next = normalize(patch, this.value);
    if (JSON.stringify(next) === JSON.stringify(this.value)) return;
    this.value = next;
    try { this.storage?.setItem(desktopLifePreferenceKey, JSON.stringify(next)); } catch { /* Keep the active choice. */ }
    this.listeners.forEach(listener => listener());
  };
  remember = (point: DesktopLifePoint): void => {
    const valid = desktopLifePoint(point);
    if (valid) this.update({ rememberedPosition: valid });
  };
}

let storage: Storage | undefined;
try { storage = localStorage; } catch { /* Optional in web and isolated previews. */ }
export const desktopLifePreferences = new DesktopLifePreferenceStore(storage);
