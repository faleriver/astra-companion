import type { WhiteDragonShowAction, WhiteDragonShowFrame } from './white-dragon-show-types';

export const whiteDragonStageTurnAction = {
  id: 'stage-turn', label: '侧身回望', detail: '先移重、侧身回望，再回到原来的站姿', duration: 4.2,
} as const satisfies WhiteDragonShowAction;

const phases = [
  { at: 0, phase: 'ready', shift: 0, hips: 0, chest: 0, yaw: 0, gaze: 0, knee: 0, depth: 0, tail: 0, blink: 0 },
  { at: .26, phase: 'look', shift: .04, hips: -.03, chest: -.04, yaw: .17, gaze: .66, knee: .03, depth: 0, tail: 0, blink: .08 },
  { at: .68, phase: 'load', shift: .48, hips: .15, chest: .12, yaw: .49, gaze: .68, knee: .13, depth: .11, tail: -.05, blink: 0 },
  { at: 1.27, phase: 'turn', shift: .56, hips: .43, chest: .77, yaw: .85, gaze: .51, knee: .24, depth: .87, tail: -.23, blink: 0 },
  { at: 1.78, phase: 'look-back', shift: .55, hips: .42, chest: .83, yaw: -.13, gaze: -.24, knee: .23, depth: 1, tail: -.29, blink: 0 },
  { at: 2.38, phase: 'hold', shift: .54, hips: .39, chest: .79, yaw: -.19, gaze: -.22, knee: .21, depth: .94, tail: -.18, blink: .03 },
  { at: 2.89, phase: 'return', shift: .42, hips: .28, chest: .47, yaw: -.39, gaze: -.39, knee: .15, depth: .50, tail: .12, blink: .29 },
  { at: 3.34, phase: 'release', shift: .15, hips: .08, chest: .08, yaw: -.10, gaze: .05, knee: .05, depth: .09, tail: .19, blink: 0 },
  { at: 3.75, phase: 'settle', shift: .02, hips: .01, chest: -.05, yaw: .04, gaze: .03, knee: .01, depth: 0, tail: -.06, blink: 0 },
  { at: 4.2, phase: 'settled', shift: 0, hips: 0, chest: 0, yaw: 0, gaze: 0, knee: 0, depth: 0, tail: 0, blink: 0 },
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
    turn: chest, lean: .23 * chest, spineFlex: .09 * shift, headYaw: mix('yaw'),
    headRoll: -.21 * chest, headPitch: .18 * knee, gazeX: mix('gaze'),
    leftBlink: mix('blink'), rightBlink: mix('blink'), tail: mix('tail'), settle: .16 * chest,
  } };
}
