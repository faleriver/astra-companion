import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import type { WhiteDragonShowArt } from './white-dragon-show-types';

type Pose = Readonly<Partial<WhiteDragonPerformancePose>>;
type Mark = readonly [seconds: number, pose: Pose];
type Channel = keyof WhiteDragonPerformancePose;
type Key = readonly [seconds: number, value: number];
export type WhiteDragonCelebration = 'heart' | 'dance';
export type WhiteDragonHeartArt = (seconds: number) => WhiteDragonShowArt | undefined;

export const whiteDragonCelebrationActions = [
  { id: 'heart', label: '双手比心', detail: '抬起双手，在身前合成心形，再分别回到原位', duration: 3.65 },
  { id: 'dance', label: '月下小舞', detail: '交替移重，顺着节拍侧身舒展，再站稳', duration: 5.60 },
] as const;

const heart: readonly Mark[] = [
  [0, {}],
  [.20, { gazeY: -.10, headPitch: .04 }],
  [.68, { gazeY: -.24, headPitch: .16, headRoll: -.16, blush: .19, breath: .11 }],
  [1.23, { gazeX: .04, gazeY: -.17, headPitch: .18, headRoll: -.18, blush: .43, breath: .19 }],
  [1.58, { gazeX: .08, gazeY: .12, headPitch: .07, headRoll: -.13, blush: .63, breath: .12 }],
  [1.95, { gazeX: .08, gazeY: .16, headPitch: .01, headRoll: -.10, blush: .63, breath: .07 }],
  [2.12, { gazeY: .11, headPitch: .03, headRoll: -.07, leftBlink: .36, rightBlink: .38, blush: .55 }],
  [2.29, { gazeY: .03, headPitch: .06, headRoll: -.05, blush: .48 }],
  [2.82, { gazeY: -.09, headPitch: .07, blush: .27, settle: -.07 }],
  [3.32, { gazeY: .08, blush: .09, settle: .04 }],
  [3.65, {}],
];

// B34–B36 give the order of the accents. The dress and planted shoes are
// sampled from Figure 2. Transfer the load first, then let the head and
// chest follow. The final accent is an exhale, with no bounce at rest.
const dance: readonly Mark[] = [
  [0, {}],
  [.29, { gazeX: -.24, gazeY: .12, hipShift: -.14, nearKnee: .05, farKnee: .12, spineFlex: .14 }],
  [.63, { gazeX: -.46, hipShift: -.46, hipTurn: -.14, lean: -.27, turn: -.13,
    farKnee: .27, farAnkle: .14, nearKnee: .11, nearAnkle: .03, headRoll: -.12, wing: -.10, tail: .10 }],
  [1.05, { gazeX: -.38, gazeY: .25, hipShift: -.56, hipTurn: -.31, lean: -.64, turn: -.22,
    farKnee: .32, farAnkle: .16, nearKnee: .10, nearAnkle: .03, headRoll: .37, headPitch: -.31,
    headYaw: -.32, spineFlex: -.39, breath: .38, wing: .19, tail: .31 }],
  [1.35, { gazeX: -.18, gazeY: .21, hipShift: -.43, hipTurn: -.20, lean: -.49, turn: -.19,
    farKnee: .24, farAnkle: .14, nearKnee: .12, headRoll: .25, headPitch: -.20, headYaw: -.21,
    spineFlex: -.27, breath: .24, wing: .15, tail: .31 }],
  [1.69, { gazeX: .39, hipShift: .11, hipTurn: .10, lean: -.07, farKnee: .12, nearKnee: .16,
    nearAnkle: .10, headRoll: .04, headPitch: .11, spineFlex: .20, wing: -.09, tail: .06, settle: -.19 }],
  [2.10, { gazeX: .49, gazeY: .13, hipShift: .57, hipTurn: .30, lean: .54, turn: .22,
    nearKnee: .34, nearAnkle: .15, farKnee: .10, farAnkle: .03, headRoll: -.24, headPitch: -.14,
    headYaw: .32, spineFlex: -.22, breath: .27, wing: .15, tail: -.30 }],
  [2.44, { gazeX: .26, gazeY: .24, hipShift: .49, hipTurn: .32, lean: .66, turn: .28,
    nearKnee: .29, nearAnkle: .11, farKnee: .09, headRoll: -.36, headPitch: -.23, headYaw: .38,
    spineFlex: -.37, breath: .33, wing: .26, tail: -.33, settle: .13 }],
  [2.78, { gazeX: -.10, hipShift: .19, hipTurn: .14, lean: .29, turn: .12, nearKnee: .20, farKnee: .12,
    headRoll: -.20, headYaw: .15, headPitch: .05, spineFlex: .12, wing: .06, tail: -.20 }],
  [3.05, { gazeX: -.28, gazeY: .10, hipShift: -.16, hipTurn: -.10, lean: -.03, farKnee: .22, nearKnee: .13,
    farAnkle: .10, headPitch: .15, leftBlink: .30, rightBlink: .35, spineFlex: .29, wing: -.12, settle: -.24 }],
  [3.48, { gazeX: -.14, gazeY: .24, hipShift: -.46, hipTurn: -.21, lean: -.46, turn: -.15,
    farKnee: .24, farAnkle: .13, nearKnee: .08, headRoll: .27, headPitch: -.21, headYaw: -.18,
    blush: .29, spineFlex: -.33, breath: .33, shrug: .27, wing: .26, tail: .33, settle: .23 }],
  [3.79, { gazeX: .06, gazeY: .16, hipShift: -.23, hipTurn: -.12, lean: -.28, turn: -.06,
    nearKnee: .09, farKnee: .16, farAnkle: .07, headRoll: .20, headPitch: -.10, blush: .22,
    spineFlex: -.18, breath: .22, shrug: .11, wing: .21, tail: .32 }],
  [4.17, { gazeY: -.13, hipShift: .15, hipTurn: .06, lean: .10, nearKnee: .14, farKnee: .08,
    nearAnkle: .05, headPitch: .26, headRoll: -.10, blush: .20, spineFlex: .25, wing: -.10, tail: .10 }],
  [4.58, { gazeY: -.08, hipShift: .27, hipTurn: .11, lean: .19, nearKnee: .14, farKnee: .07,
    nearAnkle: .04, headPitch: .17, headRoll: -.08, blush: .14, spineFlex: .29, tail: -.11, settle: -.12 }],
  [5.03, { gazeY: .09, hipShift: .09, lean: .05, nearKnee: .03, headPitch: -.06, blush: .06,
    breath: .10, wing: .06, tail: -.05, settle: .09 }],
  [5.60, {}],
];

function makeTracks(marks: readonly Mark[]): ReadonlyMap<Channel, readonly Key[]> {
  const channels = new Set<Channel>();
  for (const [, pose] of marks) {
    for (const key of Object.keys(pose) as Channel[]) channels.add(key);
  }
  return new Map(Array.from(channels, key => [key, marks.map(([seconds, pose]) => [seconds, pose[key] ?? 0] as const)]));
}

const heartTracks = makeTracks(heart);
const danceTracks = makeTracks(dance);

function tangent(before: Key | undefined, key: Key, after: Key | undefined): number {
  if (!before || !after) return 0;
  const earlySpan = key[0] - before[0], lateSpan = after[0] - key[0];
  const earlySlope = (key[1] - before[1]) / earlySpan, lateSlope = (after[1] - key[1]) / lateSpan;
  if (earlySlope * lateSlope <= 0) return 0;
  const earlyWeight = 2 * lateSpan + earlySpan, lateWeight = lateSpan + 2 * earlySpan;
  return (earlyWeight + lateWeight) / (earlyWeight / earlySlope + lateWeight / lateSlope);
}

function interpolate(tracks: ReadonlyMap<Channel, readonly Key[]>, seconds: number): Pose {
  const pose: Partial<WhiteDragonPerformancePose> = {};
  for (const [channel, keys] of tracks) {
    const next = keys.findIndex(([time]) => time > seconds);
    if (next < 1) continue;
    const from = keys[next - 1], to = keys[next];
    const span = to[0] - from[0], t = (seconds - from[0]) / span;
    const outgoing = tangent(keys[next - 2], from, to);
    const incoming = tangent(from, to, keys[next + 1]);
    pose[channel] = from[1] + (to[1] - from[1]) * t * t * (3 - 2 * t)
      + t * (1 - t) * span * ((1 - t) * outgoing - t * incoming);
  }
  return pose;
}

function heartPhase(seconds: number): string {
  if (seconds < .18) return 'anticipation';
  if (seconds < 1.18) return 'approach';
  if (seconds < 1.58) return 'join';
  if (seconds < 2.10) return 'contact';
  return 'release';
}

function dancePhase(seconds: number): string {
  if (seconds < .60) return 'anticipation';
  if (seconds < 1.49) return 'left-support';
  if (seconds < 1.90) return 'transfer';
  if (seconds < 2.73) return 'right-support';
  if (seconds < 3.96) return 'return-accent';
  return 'settle';
}

export function sampleWhiteDragonCelebration(id: WhiteDragonCelebration, seconds: number, heartArt?: WhiteDragonHeartArt): {
  pose: Pose; phase: string; art?: WhiteDragonShowArt;
} {
  const descriptor = whiteDragonCelebrationActions.find(action => action.id === id);
  if (!descriptor || !Number.isFinite(seconds) || seconds <= 0 || seconds >= descriptor.duration) {
    return { pose: {}, phase: 'rest' };
  }
  if (id === 'heart') {
    return { pose: interpolate(heartTracks, seconds), phase: heartPhase(seconds), art: heartArt?.(seconds) };
  }
  return { pose: interpolate(danceTracks, seconds), phase: dancePhase(seconds) };
}

export function settleWhiteDragonDance(seconds: number) {
  const { pose: from, phase } = sampleWhiteDragonCelebration('dance', seconds);
  const earlier = sampleWhiteDragonCelebration('dance', seconds - .005).pose;
  const later = sampleWhiteDragonCelebration('dance', seconds + .005).pose;
  const duration = phase === 'rest' ? 0 : .64 + .24 * Math.abs(from.hipShift ?? 0);
  return {
    duration,
    sample(elapsed: number) {
      if (elapsed <= 0) return { pose: from, phase: 'settle' };
      if (elapsed >= duration) return { pose: {}, phase: 'rest' };
      const t = elapsed / duration;
      const pose: Partial<WhiteDragonPerformancePose> = {};
      for (const channel of Object.keys(from) as Channel[]) {
        const value = from[channel] ?? 0;
        const velocity = ((later[channel] ?? 0) - (earlier[channel] ?? 0)) / .01;
        const drift = Math.max(-.15, Math.min(.15, velocity * duration));
        pose[channel] = (1 - t) ** 2 * ((1 + 2 * t) * value + t * drift);
      }
      return { pose, phase: 'settle' };
    },
  };
}
