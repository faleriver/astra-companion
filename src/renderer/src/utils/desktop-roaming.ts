import type { AstraAPI, PetRoamState } from '../../../shared/astra';

type RoamingAPI = Pick<AstraAPI, 'startPetRoam' | 'stopPetRoam' | 'petRoamState' | 'onPetRoamChanged'>;
export type DesktopRoamingSnapshot = { enabled: boolean; movement: PetRoamState | null; receivedAt: number };
const preferenceKey = 'astra.desktop-roaming.v1';

/** Presentation only. No screen capture, global input, model calls or tools. */
export class DesktopRoamingController {
  private snapshot: DesktopRoamingSnapshot;
  private listeners = new Set<() => void>();
  private api: RoamingAPI | null = null;
  private allowed = false;
  private starting = false;
  private stopping = false;
  private revision = 0;
  private lastRun = -1;
  private finishedRun = -1;

  constructor(private readonly storage?: Pick<Storage, 'getItem' | 'setItem'>,
    private readonly now: () => number = () => performance.now()) {
    let enabled = true;
    try { enabled = storage?.getItem(preferenceKey) !== 'off'; } catch { /* Optional storage. */ }
    this.snapshot = { enabled, movement: null, receivedAt: 0 };
  }
  getSnapshot = (): DesktopRoamingSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private publish(patch: Partial<DesktopRoamingSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach(listener => listener());
  }
  setEnabled = (enabled: boolean): void => {
    if (typeof enabled !== 'boolean' || enabled === this.snapshot.enabled) return;
    this.publish({ enabled });
    try { this.storage?.setItem(preferenceKey, enabled ? 'on' : 'off'); } catch { /* Active choice still works. */ }
    if (!enabled) this.stop();
  };
  setAllowed(allowed: boolean): void {
    this.allowed = allowed;
    if (!allowed && (this.starting || this.snapshot.movement?.moving)) this.stop();
  }
  private receive(state: PetRoamState): void {
    if (!state || !Number.isSafeInteger(state.runId) || state.runId < this.lastRun) return;
    if (state.moving && state.runId <= this.finishedRun) return;
    this.lastRun = state.runId;
    if (!state.moving) this.finishedRun = state.runId;
    if (state.moving && (!this.allowed || !this.snapshot.enabled)) { this.stop(true); return; }
    // A start notification and its invoke result describe the same run. Keep
    // the first clock, rather than visibly restarting the first step.
    if (state.moving && this.snapshot.movement?.moving && state.runId === this.snapshot.movement.runId) return;
    this.publish({ movement: { ...state }, receivedAt: this.now() });
  }
  connect(api: RoamingAPI): () => void {
    this.api = api;
    this.lastRun = -1;
    this.finishedRun = -1;
    let live = true;
    let notified = false;
    const unsubscribe = api.onPetRoamChanged(state => { notified = true; if (live) this.receive(state); });
    void api.petRoamState().then(result => {
      if (live && !notified && result.ok && result.data) this.receive(result.data);
    }).catch(() => {});
    return () => {
      live = false;
      unsubscribe();
      this.stop();
      this.api = null;
      this.allowed = false;
    };
  }
  /** True means a walk was accepted for dispatch, not that the native move has completed. */
  start = (): boolean => {
    const api = this.api;
    if (!api || !this.allowed || !this.snapshot.enabled || this.starting || this.stopping || this.snapshot.movement?.moving) return false;
    this.starting = true;
    const revision = ++this.revision;
    void api.startPetRoam({}).then(result => {
      if (revision !== this.revision || api !== this.api) return;
      if (result.ok && result.data) this.receive(result.data);
    }).catch(() => {}).finally(() => { if (revision === this.revision) this.starting = false; });
    return true;
  };
  stop = (force = false): void => {
    const api = this.api;
    const needed = force || this.starting || this.snapshot.movement?.moving;
    this.revision++;
    this.starting = false;
    if (this.snapshot.movement?.moving) {
      this.finishedRun = Math.max(this.finishedRun, this.snapshot.movement.runId);
      this.publish({ movement: { ...this.snapshot.movement, moving: false }, receivedAt: this.now() });
    }
    if (!api || !needed || this.stopping) return;
    this.stopping = true;
    void api.stopPetRoam().then(result => {
      if (api === this.api && result.ok && result.data) this.receive(result.data);
    }).catch(() => {}).finally(() => { this.stopping = false; });
  };
}

let storage: Storage | undefined;
try { storage = localStorage; } catch { /* Optional in isolated previews. */ }
export const desktopRoaming = new DesktopRoamingController(storage);
