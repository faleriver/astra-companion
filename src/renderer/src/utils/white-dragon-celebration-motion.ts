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
  { id: 'dance', label: '月下小舞', detail: '原地换重心，舒展一拍，再轻轻欠身收尾', duration: 4.42 },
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

// B34–B36 supply the accent shapes. Stay on the registered footwear and
// use three different stresses: gather left, open right, then bow to finish.
const dance: readonly Mark[] = [
  [0, {}],
  [.18, { gazeX: -.32, gazeY: .07, hipShift: -.015, nearKnee: .015, farKnee: .04, headRoll: .035 }],
  [.45, { gazeX: -.48, gazeY: .01, hipShift: -.33, hipTurn: -.12, nearKnee: .07, farKnee: .21,
    spineFlex: .19, lean: -.13, turn: -.07, wing: -.10, tail: -.08, settle: -.17 }],
  [.81, { gazeX: -.35, gazeY: .18, hipShift: -.54, hipTurn: -.29, lean: -.45, turn: -.23,
    nearKnee: .075, farKnee: .32, nearAnkle: .025, farAnkle: .15, headRoll: .22, headPitch: -.08,
    headYaw: -.22, spineFlex: -.21, breath: .23, shrug: .12, upperArm: -.035, forearm: -.047, wrist: -.02,
    wing: .20, tail: .23, settle: .12 }],
  [1.04, { gazeX: -.17, gazeY: .22, hipShift: -.56, hipTurn: -.25, lean: -.51, turn: -.25,
    nearKnee: .07, farKnee: .27, headRoll: .30, headPitch: -.19, headYaw: -.21,
    spineFlex: -.32, breath: .34, wing: .18, tail: .28, settle: .09 }],
  [1.36, { gazeX: .38, gazeY: .05, hipShift: -.16, hipTurn: -.06, lean: -.22, turn: -.11,
    nearKnee: .13, farKnee: .18, nearAnkle: .065, farAnkle: .08, headRoll: .13, headPitch: .10,
    headYaw: -.075, spineFlex: .16, breath: -.12, upperArm: 0, forearm: .016, wrist: 0, wing: -.075, settle: -.23 }],
  [1.69, { gazeX: .52, hipShift: .30, hipTurn: .16, lean: .14, turn: .10,
    nearKnee: .23, farKnee: .11, nearAnkle: .12, farAnkle: .048, headRoll: -.08,
    headYaw: .18, spineFlex: .065, upperArm: .036, forearm: .043, wrist: .028, wing: .03, tail: -.08 }],
  [2.03, { gazeX: .36, gazeY: .22, hipShift: .55, hipTurn: .28, lean: .48, turn: .30,
    nearKnee: .35, farKnee: .07, nearAnkle: .16, farAnkle: .032, headRoll: -.25, headPitch: -.22, headYaw: .29,
    spineFlex: -.29, breath: .32, shrug: .07, upperArm: .052, forearm: .075, wrist: .035, wing: .30, tail: -.29, settle: .17 }],
  [2.27, { gazeX: .14, gazeY: .18, hipShift: .49, hipTurn: .25, lean: .52, turn: .29,
    nearKnee: .26, farKnee: .065, headRoll: -.30, headPitch: -.17, spineFlex: -.23, breath: .24, wing: .23, tail: -.31 }],
  [2.58, { gazeX: -.14, gazeY: -.14, hipShift: .12, hipTurn: .07, lean: .17, turn: .13,
    nearKnee: .15, farKnee: .14, nearAnkle: .087, farAnkle: .07, headRoll: -.12, headYaw: .06,
    headPitch: .07, spineFlex: .13, breath: -.17, upperArm: .019, forearm: .033, wrist: .013, wing: .035, tail: -.17 }],
  [2.88, { gazeX: -.25, gazeY: -.25, hipShift: -.33, hipTurn: -.14, lean: -.11, turn: -.12,
    nearKnee: .10, farKnee: .22, nearAnkle: .045, farAnkle: .125, headPitch: .16, headRoll: .04,
    headYaw: -.12, spineFlex: .28, wing: -.11, tail: .06, settle: .06 }],
  [3.21, { gazeX: -.09, gazeY: -.43, hipShift: -.37, hipTurn: -.18, lean: -.21, turn: -.22,
    nearKnee: .105, farKnee: .28, nearAnkle: .04, farAnkle: .16, headPitch: .39, headRoll: .16,
    headYaw: -.13, leftBlink: .35, rightBlink: .32, spineFlex: .54, blush: .23,
    upperArm: -.029, forearm: -.032, wrist: -.015, wing: -.19, tail: .20, settle: .21 }],
  [3.52, { gazeY: -.14, hipShift: -.28, hipTurn: -.12, lean: -.15, turn: -.13, nearKnee: .07, farKnee: .20,
    headPitch: .16, headRoll: .10, leftBlink: .05, rightBlink: .04, spineFlex: .28,
    wing: -.12, tail: .16, breath: .12, settle: -.08 }],
  [3.96, { gazeX: .045, gazeY: .12, hipShift: -.06, hipTurn: -.015, lean: .01, turn: -.01, nearKnee: .015, farKnee: .03,
    nearAnkle: .01, farAnkle: .012, headPitch: -.06, headYaw: 0, headRoll: .02,
    spineFlex: .015, breath: .10, blush: .06, upperArm: 0, forearm: 0, wrist: 0, wing: .03, tail: -.06, settle: .08 }],
  [whiteDragonCelebrationActions[1].duration, {}],
];

function makeTracks(marks: readonly Mark[], sparse = false): ReadonlyMap<Channel, readonly Key[]> {
  const channels = new Set<Channel>();
  for (const [, pose] of marks) {
    for (const key of Object.keys(pose) as Channel[]) channels.add(key);
  }
  return new Map(Array.from(channels, key => {
    const authored = sparse ? marks.filter(([, pose], index) => index === 0 || index === marks.length - 1 || key in pose) : marks;
    return [key, authored.map(([seconds, pose]) => [seconds, pose[key] ?? 0] as const)];
  }));
}

const heartTracks = makeTracks(heart);
const danceTracks = makeTracks(dance, true);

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
  if (seconds < .55) return 'anticipation';
  if (seconds < 1.22) return 'left-support';
  if (seconds < 1.77) return 'transfer';
  if (seconds < 2.45) return 'right-support';
  if (seconds < 3.58) return 'return-accent';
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
