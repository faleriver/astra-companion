import type { WhiteDragonShowAction, WhiteDragonShowFrame } from './white-dragon-show-types';
import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';

export const whiteDragonStageTurnAction = {
  id: 'stage-turn', label: '侧身回望', detail: '目光领着肩腰回望，停一拍再转回原姿', duration: 3.38,
} as const satisfies WhiteDragonShowAction;

const phases = [
  { at: 0, phase: 'ready', shift: 0, hips: 0, chest: 0, yaw: 0, gaze: 0, knee: 0, depth: 0, tail: 0, blink: 0 },
  { at: .21, phase: 'look', shift: .02, hips: .01, chest: .01, yaw: .08, gaze: .53, knee: .01, depth: 0, tail: 0, blink: .02 },
  { at: .57, phase: 'load', shift: .34, hips: .12, chest: .16, yaw: .31, gaze: .67, knee: .09, depth: .08, tail: -.035, blink: 0 },
  { at: 1.08, phase: 'turn', shift: .55, hips: .35, chest: .65, yaw: .57, gaze: .45, knee: .20, depth: .46, tail: -.18, blink: 0 },
  { at: 1.38, phase: 'look-back', shift: .53, hips: .40, chest: .72, yaw: .46, gaze: .18, knee: .19, depth: .55, tail: -.25, blink: 0 },
  { at: 1.80, phase: 'hold', shift: .49, hips: .38, chest: .68, yaw: .35, gaze: .05, knee: .16, depth: .51, tail: -.19, blink: .03 },
  { at: 2.19, phase: 'return', shift: .41, hips: .31, chest: .46, yaw: .14, gaze: -.04, knee: .12, depth: .34, tail: -.04, blink: .53 },
  { at: 2.63, phase: 'release', shift: .19, hips: .11, chest: .13, yaw: .03, gaze: .04, knee: .06, depth: .08, tail: .13, blink: .035 },
  { at: 3.02, phase: 'settle', shift: .025, hips: .012, chest: .02, yaw: .013, gaze: .016, knee: .015, depth: 0, tail: .045, blink: 0 },
  { at: whiteDragonStageTurnAction.duration, phase: 'settled', shift: 0, hips: 0, chest: 0, yaw: 0, gaze: 0, knee: 0, depth: 0, tail: 0, blink: 0 },
] as const;

/** The feet keep their original contact points while the gaze, pelvis and chest lead in turn. */
export function sampleWhiteDragonStageTurn(seconds: number): WhiteDragonShowFrame {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds >= whiteDragonStageTurnAction.duration) {
    return { phase: seconds >= whiteDragonStageTurnAction.duration ? 'settled' : 'ready' };
  }
  const right = phases.findIndex(key => key.at > seconds);
  const from = phases[right - 1], to = phases[right];
  const t = (seconds - from.at) / (to.at - from.at);
  const mix = (key: 'shift' | 'hips' | 'chest' | 'yaw' | 'gaze' | 'knee' | 'depth' | 'tail' | 'blink') => {
    const previous = phases[right - 2] ?? from, next = phases[right + 1] ?? to;
    const span = to.at - from.at;
    const slope = (a: typeof from, b: typeof from, c: typeof from) => {
      if (a === b || b === c) return 0;
      const before = (b[key] - a[key]) / (b.at - a.at), after = (c[key] - b[key]) / (c.at - b.at);
      return before * after <= 0 ? 0 : 2 * before * after / (before + after);
    };
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * from[key] + (t3 - 2 * t2 + t) * span * slope(previous, from, to)
      + (-2 * t3 + 3 * t2) * to[key] + (t3 - t2) * span * slope(from, to, next);
  };
  const shift = mix('shift'), chest = mix('chest'), knee = mix('knee');
  return { phase: from.phase, turnDepth: mix('depth'), pose: {
    hipShift: shift, hipTurn: mix('hips'), nearKnee: knee, farKnee: knee * .40,
    nearAnkle: knee * .43, farAnkle: knee * .22,
    turn: chest, lean: .16 * chest + .10 * shift, spineFlex: .075 * shift, headYaw: mix('yaw'),
    headRoll: -.15 * chest, headPitch: .17 * knee, gazeX: mix('gaze'),
    leftBlink: mix('blink'), rightBlink: mix('blink'), tail: mix('tail'), settle: .16 * chest,
  } };
}

export function settleWhiteDragonStageTurn(seconds: number) {
  const from = sampleWhiteDragonStageTurn(seconds);
  const pose = from.pose;
  if (!pose) return { duration: 0, sample: () => from };
  const duration = .61 + .30 * (from.turnDepth ?? 0);
  const previous = sampleWhiteDragonStageTurn(seconds - .005).pose;
  const next = sampleWhiteDragonStageTurn(seconds + .005).pose;
  const channels = Object.keys(pose) as (keyof WhiteDragonPerformancePose)[];
  return { duration, sample(elapsed: number): WhiteDragonShowFrame {
    if (elapsed <= 0) return from;
    if (elapsed >= duration) return { phase: 'settled' };
    const t = elapsed / duration, release = (1 - t) ** 2;
    const settled: Partial<WhiteDragonPerformancePose> = {};
    for (const channel of channels) {
      const velocity = ((next?.[channel] ?? 0) - (previous?.[channel] ?? 0)) / .01;
      const drift = Math.max(-.12, Math.min(.12, velocity * duration));
      const value = release * ((1 + 2 * t) * (pose[channel] ?? 0) + t * drift);
      settled[channel] = channel === 'leftBlink' || channel === 'rightBlink' ? Math.max(0, value) : value;
    }
    return { phase: 'return', pose: settled, turnDepth: (from.turnDepth ?? 0) * release * (1 + 2 * t) };
  } };
}
