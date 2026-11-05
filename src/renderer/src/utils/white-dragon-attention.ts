import type { CharacterMotionProfile } from '@cubismsdksamples/companionmotion';
import type { DragonEffectCue } from './white-dragon-rig';

const cues = [
  { gesture: 'peek', emotion: 'curious' },
  { gesture: 'flutter', emotion: 'happy' },
  { gesture: 'nestle', emotion: 'shy' },
  { gesture: 'wave', emotion: 'warm' },
  { gesture: 'bow', emotion: 'warm' },
  { gesture: 'stretch' },
  { gesture: 'sway', emotion: 'happy' },
] as const satisfies readonly DragonEffectCue[];

export function canWhiteDragonNudge(profile: CharacterMotionProfile, context: {
  enabled: boolean;
  visible: boolean;
  busy: boolean;
  pendingApproval: boolean;
}): boolean {
  return context.enabled && context.visible && !context.busy && !context.pendingApproval
    && profile.desktopIdleEligible === true && profile.mode === 'natural'
    && profile.focus !== 'work' && !profile.reducedMotion && profile.activity === 'idle';
}

/** Cooldown starts after a continuous quiet interval. No missed cue is replayed. */
export class WhiteDragonAttentionClock {
  private lastTick: number | null = null;
  private deadline: number | null = null;
  private previous = -1;

  constructor(private readonly random: () => number = Math.random) {}

  reset(): void {
    this.lastTick = null;
    this.deadline = null;
  }

  tick(now: number, allowed: boolean): DragonEffectCue | null {
    if (!allowed) {
      this.reset();
      return null;
    }
    if (this.lastTick === null || this.deadline === null || now - this.lastTick > 5000 || now < this.lastTick) {
      this.lastTick = now;
      this.deadline = now + 35000 + this.random() * 17000;
      return null;
    }
    this.lastTick = now;
    if (now < this.deadline) return null;
    const choices = cues.map((_, index) => index).filter(index => index !== this.previous);
    this.previous = choices[Math.floor(this.random() * choices.length)];
    this.deadline = now + 68000 + this.random() * 55000;
    return cues[this.previous];
  }
}

const key = 'astra.white-dragon-attention.v1';
let enabled = true;
try { enabled = localStorage.getItem(key) !== 'off'; } catch { /* Storage is optional. */ }
const listeners = new Set<() => void>();
const previews = new Set<(cue: DragonEffectCue) => void>();

export const whiteDragonAttention = {
  getSnapshot: () => enabled,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  setEnabled(next: boolean): void {
    if (typeof next !== 'boolean' || next === enabled) return;
    enabled = next;
    try { localStorage.setItem(key, enabled ? 'on' : 'off'); } catch { /* Keep the in-memory choice. */ }
    listeners.forEach(listener => listener());
  },
  subscribePreview(listener: (cue: DragonEffectCue) => void) {
    previews.add(listener);
    return () => { previews.delete(listener); };
  },
  preview(cue: DragonEffectCue = { gesture: 'wave', emotion: 'warm' }): void {
    previews.forEach(listener => listener(cue));
  },
};
