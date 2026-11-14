import { sampleWhiteDragonStageTurn, settleWhiteDragonStageTurn, whiteDragonStageTurnAction } from './white-dragon-stage-turn';
import { sampleWhiteDragonFlight, settleWhiteDragonFlight, whiteDragonFlightAction } from './white-dragon-flight';
import { sampleWhiteDragonCelebration, settleWhiteDragonDance, whiteDragonCelebrationActions } from './white-dragon-celebration-motion';
import { loadWhiteDragonHeartPerformance } from './white-dragon-heart-art';
import { loadWhiteDragonPalmPerformance, whiteDragonPalmDuration } from './white-dragon-palm-performance';
import type { WhiteDragonShowAction, WhiteDragonShowFrame } from './white-dragon-show-types';

type Sampler = (seconds: number) => WhiteDragonShowFrame;
type Playback = {
  sample: Sampler;
  settle?(seconds: number): { duration: number; sample: Sampler };
  dispose?(): void;
};
type Show = WhiteDragonShowAction & { load(): Promise<Playback> };
function withBodySupport(sample: Sampler, settle: NonNullable<Playback['settle']>): Playback {
  return {
    sample: seconds => ({ ...sample(seconds), bodySupport: 1 }),
    settle(seconds) {
      const release = settle(seconds);
      return { duration: release.duration, sample: elapsed => ({ ...release.sample(elapsed), bodySupport: 1 }) };
    },
  };
}

const turn = { ...whiteDragonStageTurnAction, load: async () =>
  withBodySupport(sampleWhiteDragonStageTurn, settleWhiteDragonStageTurn) };
const flight = { ...whiteDragonFlightAction, load: async () => withBodySupport(seconds => {
  const { pose, phase, lift, x, wingStroke, farWingStroke, skirtDrift, airTuck } = sampleWhiteDragonFlight(seconds);
  return { pose, phase, lift, x, flight: { wingStroke, farWingStroke, skirtDrift, airTuck } };
}, settleWhiteDragonFlight) };
const palm = { id: 'palm-explain', label: '单手托掌', detail: '抬起前臂，翻掌示意，再顺势放下',
  duration: whiteDragonPalmDuration,
  load: () => loadWhiteDragonPalmPerformance(),
};
const heart = { ...whiteDragonCelebrationActions[0], load: loadWhiteDragonHeartPerformance };
const dance = { ...whiteDragonCelebrationActions[1], load: async () => withBodySupport(
  seconds => sampleWhiteDragonCelebration('dance', seconds), settleWhiteDragonDance,
) };

export const whiteDragonShows: readonly Show[] = [palm, heart, turn, dance, flight];

type Selection = { show: Show; playback: Playback };
type ReleaseMix = { weight: number; tangent: number; coast: number };
type Active = Selection & { at: number; duration: number; release?: ReleaseMix };

const entrySeconds = .20;
const exitSeconds = .24;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const smooth = (value: number) => value * value * (3 - 2 * value);

function showBlend(seconds: number, duration: number) {
  const entering = seconds / entrySeconds;
  const leaving = (duration - seconds) / exitSeconds;
  const edge = clamp(Math.min(entering, leaving), 0, 1);
  const velocity = 6 * edge * (1 - edge) * (entering < leaving ? 1 / entrySeconds : -1 / exitSeconds);
  return { weight: smooth(edge), velocity };
}

function releaseBlend(seconds: number, duration: number, release: ReleaseMix): number {
  const { weight, tangent, coast } = release;
  if (!coast) {
    const t = clamp(seconds / duration, 0, 1);
    return (1 - t) ** 2 * ((1 + 2 * t) * weight + t * tangent);
  }
  const t = clamp(seconds / coast, 0, 1);
  const settledWeight = weight + tangent * t * (1 - .5 * t);
  const handoff = clamp((seconds - duration + exitSeconds) / exitSeconds, 0, 1);
  // The clip already brings its joints back. Keep its support weight through
  // the authored landing or release, then hand over to the ambient motion.
  return settledWeight * (1 - smooth(handoff));
}

/** Keeps one performance in control while its current pose settles. */
export class WhiteDragonShowPlayer {
  private active?: Active;
  private next?: Selection;
  private selection = 0;
  private loaded = new Map<string, Promise<Playback>>();
  private disposed = false;

  constructor(private readonly prepare?: (playback: Playback) => void | Promise<void>) {}

  get playing(): boolean {
    return Boolean(this.active || this.next);
  }

  async play(id: string): Promise<boolean> {
    if (this.disposed) return false;
    const show = whiteDragonShows.find(action => action.id === id);
    if (!show) return false;
    const selection = ++this.selection;
    this.next = undefined;
    if (this.active?.show.id === id && !this.active.release) return true;
    const pending = this.loaded.get(id) ?? show.load();
    this.loaded.set(id, pending);
    let playback: Playback;
    try { playback = await pending; }
    catch {
      if (this.loaded.get(id) === pending) this.loaded.delete(id);
      return false;
    }
    if (this.disposed) return false;
    if (selection !== this.selection) return true;
    // Renderer preparation can be retried without leaking or reloading the
    // already decoded asset. Its lifetime still belongs to loaded/dispose.
    try { await this.prepare?.(playback); } catch { return false; }
    if (this.disposed) return false;
    if (selection !== this.selection) return true;
    this.next = { show, playback };
    return true;
  }

  stop(at: number): void {
    this.selection++;
    this.next = undefined;
    this.release(at);
  }

  clear(): void {
    this.selection++;
    this.active = this.next = undefined;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    for (const pending of this.loaded.values()) {
      // The bitmap loader may complete after this window has unmounted.
      void pending.then(playback => playback.dispose?.()).catch(() => {});
    }
    this.loaded.clear();
  }

  sample(at: number) {
    if (this.active && at - this.active.at >= this.active.duration) this.active = undefined;
    if (this.active && this.next) this.release(at);
    if (!this.active && this.next) {
      this.active = { ...this.next, at, duration: this.next.show.duration };
      this.next = undefined;
    }
    if (!this.active) return undefined;
    const { show, playback, at: start, duration, release } = this.active;
    const seconds = Math.max(0, at - start);
    const blend = release ? releaseBlend(seconds, duration, release) : showBlend(seconds, duration).weight;
    return { id: show.id, seconds, blend, frame: playback.sample(seconds) };
  }

  private release(at: number): void {
    const active = this.active;
    if (!active || active.release) return;
    const elapsed = Math.max(0, at - active.at);
    if (elapsed >= active.duration) {
      this.active = undefined;
      return;
    }
    const ending = active.playback.settle?.(elapsed);
    if (!ending) return;
    if (!(ending.duration > 0) || !Number.isFinite(ending.duration)) {
      this.active = undefined;
      return;
    }
    const { weight, velocity } = showBlend(elapsed, active.duration);
    // Carry the incoming blend velocity briefly, without undoing a late
    // handoff or pulling the pose away before the release clip has landed.
    const coast = Math.min(.11, Math.max(0, ending.duration - exitSeconds));
    const scale = coast ? 2 : 3;
    const tangent = clamp(velocity * (coast || ending.duration), -scale * weight, scale * (1 - weight));
    this.active = { ...active, at, duration: ending.duration, playback: { sample: ending.sample },
      release: { weight, tangent, coast } };
  }
}
