import { sampleWhiteDragonStageTurn, whiteDragonStageTurnAction } from './white-dragon-stage-turn';
import { sampleWhiteDragonFlight, whiteDragonFlightAction } from './white-dragon-flight';
import { sampleWhiteDragonCelebration, settleWhiteDragonDance, whiteDragonCelebrationActions } from './white-dragon-celebration-motion';
import { loadWhiteDragonHeartPerformance } from './white-dragon-heart-art';
import { loadWhiteDragonPalmPerformance, whiteDragonPalmDuration } from './white-dragon-palm-performance';
import type { WhiteDragonShowAction, WhiteDragonShowFrame } from './white-dragon-show-types';

type Sampler = (seconds: number) => WhiteDragonShowFrame;
type Playback = { sample: Sampler; settle?(seconds: number): { duration: number; sample: Sampler } };
type Show = WhiteDragonShowAction & { load(): Promise<Playback> };
const turn = { ...whiteDragonStageTurnAction, load: async () => ({ sample: sampleWhiteDragonStageTurn }) };
const flight = { ...whiteDragonFlightAction, load: async () => ({ sample(seconds: number) {
  const { pose, phase, lift, x, wingStroke, farWingStroke, skirtDrift } = sampleWhiteDragonFlight(seconds);
  return { pose, phase, lift, x, flight: { wingStroke, farWingStroke, skirtDrift } };
} }) };
const palm = { id: 'palm-explain', label: '单手托掌', detail: '抬起前臂，翻掌示意，再顺势放下',
  duration: whiteDragonPalmDuration,
  load: () => loadWhiteDragonPalmPerformance(),
};
const heart = { ...whiteDragonCelebrationActions[0], load: loadWhiteDragonHeartPerformance };
const dance = { ...whiteDragonCelebrationActions[1], load: async () => ({
  sample: (seconds: number) => sampleWhiteDragonCelebration('dance', seconds),
  settle: settleWhiteDragonDance,
}) };

export const whiteDragonShows: readonly Show[] = [palm, heart, turn, dance, flight];

type Selection = { show: Show; playback: Playback };

/** Keeps one performance in control through its return to the neutral pose. */
export class WhiteDragonShowPlayer {
  private active?: Selection & { at: number; enteredAt: number; offset: number; rate: number; duration: number };
  private next?: Selection;
  private selection = 0;
  private loaded = new Map<string, Promise<Playback>>();

  async play(id: string): Promise<boolean> {
    const show = whiteDragonShows.find(action => action.id === id);
    if (!show) return false;
    const selection = ++this.selection;
    this.next = undefined;
    if (this.active?.show.id === id) return true;
    try {
      const pending = this.loaded.get(id) ?? show.load();
      this.loaded.set(id, pending);
      const playback = await pending;
      if (selection === this.selection) this.next = { show, playback };
      return true;
    } catch {
      this.loaded.delete(id);
      return false;
    }
  }

  stop(at: number): void {
    this.selection++;
    this.next = undefined;
    if (!this.active) return;
    const offset = this.elapsed(at);
    const release = this.active.playback.settle?.(offset);
    if (release) {
      this.active = { ...this.active, at, offset: 0, rate: 1, playback: { sample: release.sample }, duration: release.duration };
      return;
    }
    const rate = Math.max(1, Math.min(1.65, (this.active.duration - offset) / 1.2));
    this.active = { ...this.active, at, offset, rate };
  }

  clear(): void {
    this.selection++;
    this.active = this.next = undefined;
  }

  sample(at: number) {
    if (this.active && this.elapsed(at) >= this.active.duration) this.active = undefined;
    if (!this.active && this.next) {
      this.active = { ...this.next, at, enteredAt: at, offset: 0, rate: 1, duration: this.next.show.duration };
      this.next = undefined;
    }
    if (!this.active) return undefined;
    const { show, playback, enteredAt, duration } = this.active;
    const seconds = this.elapsed(at);
    const edge = Math.min(1, (at - enteredAt) / .20, (duration - seconds) / .24);
    return { id: show.id, seconds, blend: edge * edge * (3 - 2 * edge), frame: playback.sample(seconds) };
  }

  private elapsed(at: number): number {
    if (!this.active) return 0;
    return this.active.offset + Math.max(0, at - this.active.at) * this.active.rate;
  }
}
