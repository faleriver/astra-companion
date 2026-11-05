import type { CharacterMotionProfile } from '@cubismsdksamples/companionmotion';
import type { DragonEffectCue } from './white-dragon-rig';

const cues = [
  { gesture: 'peek', emotion: 'curious', weight: 3 },
  { gesture: 'flutter', emotion: 'happy', weight: 1 },
  { gesture: 'nestle', emotion: 'shy', weight: 1 },
  { gesture: 'wave', emotion: 'warm', weight: 2 },
  { gesture: 'bow', emotion: 'warm', weight: 1 },
  { gesture: 'stretch', weight: 5 },
  { gesture: 'sway', emotion: 'happy', weight: 2 },
  { gesture: 'lookaround', emotion: 'curious', weight: 6 },
  { gesture: 'ponder', emotion: 'focused', weight: 4 },
  { gesture: 'delight', emotion: 'happy', weight: 1 },
  { choreography: 'turn', weight: 2 },
  { choreography: 'walk', weight: 2 },
  { choreography: 'armsfold', emotion: 'proud', weight: 1 },
] as const satisfies readonly (DragonEffectCue & { weight: number })[];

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
      this.deadline = now + 18000 + this.random() * 12000;
      return null;
    }
    this.lastTick = now;
    if (now < this.deadline) return null;
    const choices = cues.map((_, index) => index).filter(index => index !== this.previous);
    // Quiet self-directed scenes are common; an exuberant greeting is rare.
    let choice = Math.max(0, Math.min(.999999, this.random()))
      * choices.reduce((total, index) => total + cues[index].weight, 0);
    this.previous = choices.find(index => (choice -= cues[index].weight) < 0)!;
    this.deadline = now + 32000 + this.random() * 24000;
    const { weight: _weight, ...cue } = cues[this.previous];
    return cue;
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
