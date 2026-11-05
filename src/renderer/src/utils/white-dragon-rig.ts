import type { CharacterPose } from '@cubismsdksamples/companionmotion';

type Point = readonly [number, number];
type Feature = readonly [x: number, y: number, halfWidth: number, halfHeight: number];

export const dragonArtworkCrop = { left: 0, top: 21, width: 903, height: 1379 } as const;

/** Coordinates normalized to the cropped original screenshot, from its top left. */
export const dragonLandmarks = {
  head: [.4505, .104, .2057, .171] as Feature,
  neck: [.4846, .177] as Point,
  leftEye: [.4341, .132, .020, .0068] as Feature,
  rightEye: [.4961, .1197, .021, .0068] as Feature,
  eyeSlopes: [-.15, -.18] as Point,
  leftCheek: [.437, .1425, .018, .0078] as Feature,
  rightCheek: [.501, .1318, .018, .0078] as Feature,
  mouth: [.4696, .1504, .010, .0051] as Feature,
  hips: [.458, .379] as Point,
  leftArm: { shoulder: [.396, .220] as Point, elbow: [.333, .329] as Point, cuff: [.323, .271] as Point, hand: [.382, .218] as Point },
  rightArm: { shoulder: [.565, .224] as Point, elbow: [.636, .359] as Point, cuff: [.708, .419] as Point, hand: [.800, .466] as Point },
  leftWing: { pivot: [.280, .316] as Point, outerX: .055, top: .301, bottom: .537, sleeveClearance: .103 },
  rightWing: { pivot: [.678, .307] as Point, outerX: .933, top: .296, bottom: .538, sleeveClearance: .158 },
  tail: { innerX: .691, outerX: .919, rootY: .474, endY: .821 },
  tailCurl: { outerX: .020, innerX: .158, rootY: .767, endY: .897 },
};

export interface DragonLayout {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DragonAlphaMask {
  width: number;
  height: number;
  alpha: Uint8Array;
}

export interface DragonMesh {
  uv: Float32Array;
  positions: Float32Array;
  indices: Uint16Array;
  headWeights: Float32Array;
  leftWingWeights: Float32Array;
  rightWingWeights: Float32Array;
  tailWeights: Float32Array;
  tailCurlWeights: Float32Array;
  leftArmWeights: Float32Array;
  rightArmWeights: Float32Array;
  rightHandWeights: Float32Array;
  hairWeights: Float32Array;
  skirtWeights: Float32Array;
}

const gestureDuration = {
  peek: 2.45, flutter: 2.1, nestle: 2.95, wave: 3.22, bow: 3.3, stretch: 3.54, sway: 3.38,
  delight: 3.90, proud: 3.80, bashful: 4.10, listen: 4.20,
  comfort: 4.30, ponder: 4.60, surprise: 3.10, lookaround: 4.75,
} as const;
export type DragonAccentGesture = keyof typeof gestureDuration;
export type DragonEmotion = 'warm' | 'shy' | 'happy' | 'proud' | 'curious' | 'concerned' | 'focused';

export interface DragonEffectCue {
  gesture?: DragonAccentGesture;
  emotion?: DragonEmotion;
  choreography?: 'turn' | 'walk' | 'armsfold';
}

export interface DragonEffect extends Pick<CharacterPose, 'angleX' | 'angleY' | 'angleZ' | 'eyeX' | 'eyeY'> {
  wingLift: number;
  tailSway: number;
  leftLid: number;
  rightLid: number;
  blush: number;
  bodyLean: number;
  hipShift: number;
  bodyDip: number;
  leftArm: number;
  rightArm: number;
  rightWrist: number;
  clothSway: number;
}

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const ease = (value: number) => {
  const unit = clamp(value);
  return unit * unit * (3 - 2 * unit);
};

interface DragonKeyframe {
  time: number;
  pose?: Partial<DragonEffect>;
}

// A monotone Hermite curve carries movement through consecutive keyframes.
// Reversals and action boundaries come to rest, with no value overshoot; a
// trailing sleeve need not pause every time the wrist changes direction.
function actionVelocity(frames: readonly DragonKeyframe[], index: number, key: keyof DragonEffect): number {
  if (index === 0 || index === frames.length - 1) return 0;
  const before = frames[index - 1];
  const current = frames[index];
  const after = frames[index + 1];
  const beforeTime = current.time - before.time;
  const afterTime = after.time - current.time;
  const previous = ((current.pose?.[key] ?? 0) - (before.pose?.[key] ?? 0)) / beforeTime;
  const next = ((after.pose?.[key] ?? 0) - (current.pose?.[key] ?? 0)) / afterTime;
  if (previous * next <= 0) return 0;
  const previousWeight = 2 * afterTime + beforeTime;
  const nextWeight = afterTime + 2 * beforeTime;
  return (previousWeight + nextWeight) / (previousWeight / previous + nextWeight / next);
}

// The source is a single image, so all motions stay within its visible pose.
// Shift the weight before moving the arms, then let cloth and tail follow.
const bodyGestures: Partial<Record<DragonAccentGesture, readonly DragonKeyframe[]>> = {
  wave: [
    { time: 0 },
    { time: .32, pose: { hipShift: -.25, bodyDip: .12, bodyLean: -.18, angleZ: 1.1 } },
    { time: .89, pose: { hipShift: -.44, bodyLean: .40, rightArm: 1, rightWrist: -.45, angleX: 2, angleZ: -2.4, wingLift: .25, clothSway: -.27 } },
    { time: 1.19, pose: { hipShift: -.47, bodyLean: .38, rightArm: .95, rightWrist: .82, angleX: 2.3, angleZ: -2.4, wingLift: .21, tailSway: .36, clothSway: -.43 } },
    { time: 1.49, pose: { hipShift: -.48, bodyLean: .38, rightArm: .92, rightWrist: -.49, angleX: 2.2, angleZ: -2.1, wingLift: .19, tailSway: .42, clothSway: -.36 } },
    { time: 1.79, pose: { hipShift: -.42, bodyLean: .35, rightArm: .90, rightWrist: .53, angleX: 2, angleZ: -2, wingLift: .16, tailSway: .38, clothSway: -.31 } },
    { time: 2.43, pose: { hipShift: -.18, bodyDip: .17, bodyLean: .11, rightArm: .13, rightWrist: -.12, angleZ: -.35, wingLift: -.14, tailSway: -.14, clothSway: .26 } },
    { time: gestureDuration.wave },
  ],
  bow: [
    { time: 0 },
    { time: .33, pose: { hipShift: .19, bodyDip: -.18, bodyLean: -.24, angleY: -.55, leftArm: .21, rightArm: .15 } },
    { time: 1.05, pose: { hipShift: -.31, bodyDip: .83, bodyLean: .32, angleY: 4.7, angleZ: 1.55, leftArm: -.42, rightArm: -.42, rightWrist: -.31, wingLift: -.56, leftLid: .54, rightLid: .54, clothSway: -.27 } },
    { time: 1.61, pose: { hipShift: -.33, bodyDip: .79, bodyLean: .32, angleY: 4.1, angleZ: 1.8, leftArm: -.39, rightArm: -.39, rightWrist: -.27, wingLift: -.52, leftLid: .44, rightLid: .44, tailSway: -.31, clothSway: -.37 } },
    { time: 2.44, pose: { hipShift: .12, bodyDip: -.09, bodyLean: -.12, angleY: -.48, wingLift: .16, tailSway: .19, clothSway: .28 } },
    { time: gestureDuration.bow },
  ],
  stretch: [
    { time: 0 },
    { time: .50, pose: { hipShift: .12, bodyDip: .24, bodyLean: .25, angleY: 1.8, leftArm: -.33, rightArm: -.24, rightWrist: -.2, wingLift: -.51, clothSway: .16 } },
    { time: 1.36, pose: { hipShift: .27, bodyDip: -.48, bodyLean: -.40, angleY: -3.1, angleZ: -1.35, leftArm: .85, rightArm: .72, rightWrist: .42, wingLift: .85, tailSway: .38, clothSway: .42, leftLid: .20, rightLid: .20 } },
    { time: 1.93, pose: { hipShift: .31, bodyDip: -.38, bodyLean: -.36, angleY: -2.4, angleZ: -.99, leftArm: .74, rightArm: .64, rightWrist: .35, wingLift: .69, tailSway: .51, clothSway: .52, leftLid: .13, rightLid: .13 } },
    { time: 2.73, pose: { hipShift: -.08, bodyDip: .12, bodyLean: .12, angleY: .83, leftArm: -.12, rightArm: -.10, wingLift: -.23, tailSway: -.31, clothSway: -.29 } },
    { time: gestureDuration.stretch },
  ],
  sway: [
    { time: 0 },
    { time: .64, pose: { hipShift: -.83, bodyDip: .21, bodyLean: .82, angleX: -1.1, angleZ: -1.6, leftArm: -.28, rightArm: .23, wingLift: -.18, tailSway: .17, clothSway: -.25 } },
    { time: 1.27, pose: { hipShift: -.34, bodyDip: .11, bodyLean: .31, angleX: -.48, angleZ: -.62, leftArm: -.13, rightArm: .11, wingLift: .13, tailSway: .51, clothSway: -.61 } },
    { time: 1.93, pose: { hipShift: .79, bodyDip: .15, bodyLean: -.75, angleX: 1.1, angleZ: 1.55, leftArm: .34, rightArm: -.22, rightWrist: .20, wingLift: .26, tailSway: -.18, clothSway: .19 } },
    { time: 2.47, pose: { hipShift: .40, bodyDip: .06, bodyLean: -.31, angleX: .51, angleZ: .62, leftArm: .13, rightArm: -.09, wingLift: .02, tailSway: -.49, clothSway: .63 } },
    { time: gestureDuration.sway },
  ],
  delight: [
    { time: 0 },
    { time: .30, pose: { bodyDip: .15, hipShift: -.10, wingLift: -.18, leftArm: -.12, rightArm: -.10, angleY: .65 } },
    { time: .85, pose: { bodyDip: -.34, hipShift: .12, bodyLean: -.16, angleY: -1.2, angleZ: -1.2, leftArm: .42, rightArm: .38, rightWrist: .16, wingLift: .66, leftLid: .23, rightLid: .23, blush: .25 } },
    { time: 1.28, pose: { bodyDip: .12, hipShift: .06, angleZ: -.55, leftArm: .16, rightArm: .16, wingLift: .12, tailSway: .56, clothSway: .38, leftLid: .14, rightLid: .14, blush: .25 } },
    { time: 1.83, pose: { bodyDip: -.22, hipShift: -.16, bodyLean: .19, angleY: -.75, angleZ: 1.35, leftArm: .27, rightArm: .34, rightWrist: -.12, wingLift: .46, tailSway: .18, clothSway: .12, leftLid: .18, rightLid: .18, blush: .25 } },
    { time: 2.35, pose: { bodyDip: .07, hipShift: -.07, bodyLean: .06, angleZ: .65, wingLift: -.10, tailSway: -.38, clothSway: -.33, blush: .17 } },
    { time: 3.05, pose: { bodyDip: -.015, wingLift: .06, tailSway: .10, clothSway: .12, blush: .05 } },
    { time: gestureDuration.delight },
  ],
  proud: [
    { time: 0 },
    { time: .38, pose: { bodyDip: .06, hipShift: -.13, bodyLean: .10, angleZ: .40, wingLift: -.12 } },
    { time: 1.16, pose: { bodyDip: -.15, hipShift: .38, bodyLean: -.38, angleX: -.50, angleY: -2.5, angleZ: -1.25, eyeY: .12, rightArm: .22, rightWrist: .10, leftArm: .12, wingLift: .40, leftLid: .10, rightLid: .10 } },
    { time: 1.87, pose: { bodyDip: -.13, hipShift: .35, bodyLean: -.33, angleX: .55, angleY: -2.0, angleZ: -.85, eyeX: .12, eyeY: .08, rightArm: .18, rightWrist: .06, leftArm: .09, wingLift: .30, tailSway: .36, clothSway: .26, leftLid: .13, rightLid: .13, blush: .13 } },
    { time: 2.68, pose: { bodyDip: .025, hipShift: .08, bodyLean: -.05, angleY: .35, angleZ: .20, wingLift: -.06, tailSway: -.14, clothSway: -.17, blush: .05 } },
    { time: gestureDuration.proud },
  ],
  bashful: [
    { time: 0 },
    { time: .40, pose: { eyeX: -.20, eyeY: -.09, angleX: -.35, angleZ: .60, blush: .18 } },
    { time: 1.15, pose: { bodyDip: .24, hipShift: -.29, bodyLean: .31, angleX: -1.9, angleY: 1.45, angleZ: 3.1, eyeX: -.24, eyeY: -.16, leftArm: -.13, rightArm: -.20, rightWrist: -.12, wingLift: -.42, leftLid: .29, rightLid: .29, blush: .70 } },
    { time: 1.85, pose: { bodyDip: .21, hipShift: -.28, bodyLean: .29, angleX: -1.25, angleY: 1.05, angleZ: 2.75, eyeX: .12, eyeY: -.07, leftArm: -.10, rightArm: -.17, wingLift: -.35, tailSway: -.48, clothSway: -.24, leftLid: .20, rightLid: .20, blush: .70 } },
    { time: 2.58, pose: { bodyDip: .11, hipShift: -.12, bodyLean: .13, angleX: .35, angleY: .35, angleZ: 1.35, eyeX: .09, rightArm: -.06, wingLift: -.12, tailSway: -.20, clothSway: -.10, leftLid: .12, rightLid: .12, blush: .42 } },
    { time: 3.30, pose: { hipShift: .025, angleZ: .35, wingLift: .08, tailSway: .12, clothSway: .10, blush: .17 } },
    { time: gestureDuration.bashful },
  ],
  listen: [
    { time: 0 },
    { time: .45, pose: { eyeX: .10, angleZ: -.75, hipShift: .08, bodyLean: -.09 } },
    { time: 1.08, pose: { bodyDip: .13, hipShift: .23, bodyLean: -.27, angleX: .50, angleY: .75, angleZ: -2.2, eyeY: .12, wingLift: -.16, rightArm: -.09, leftLid: .06, rightLid: .06 } },
    { time: 1.65, pose: { bodyDip: .20, hipShift: .22, bodyLean: -.23, angleX: .40, angleY: 2.55, angleZ: -1.5, eyeY: .08, wingLift: -.22, tailSway: .16, clothSway: .17, leftLid: .18, rightLid: .18 } },
    { time: 2.25, pose: { bodyDip: .09, hipShift: .19, bodyLean: -.21, angleX: .35, angleY: -.45, angleZ: -1.7, eyeY: .12, wingLift: -.13, tailSway: .12, clothSway: .10, leftLid: .05, rightLid: .05 } },
    { time: 3.05, pose: { bodyDip: .04, hipShift: .07, bodyLean: -.06, angleY: .55, angleZ: -.65, wingLift: .05, tailSway: -.07, clothSway: -.09 } },
    { time: gestureDuration.listen },
  ],
  comfort: [
    { time: 0 },
    { time: .52, pose: { bodyLean: .10, hipShift: -.11, angleZ: .90, wingLift: -.12, rightArm: .10, rightWrist: .09, blush: .09 } },
    { time: 1.30, pose: { bodyDip: .075, bodyLean: .20, hipShift: -.18, angleY: 2.15, angleZ: 1.75, eyeY: -.05, rightArm: .52, rightWrist: .22, leftArm: -.08, wingLift: -.27, leftLid: .21, rightLid: .21, blush: .18 } },
    { time: 2.05, pose: { bodyDip: .02, bodyLean: .18, hipShift: -.17, angleY: -.55, angleZ: 1.40, eyeY: .09, rightArm: .45, rightWrist: .14, leftArm: -.06, wingLift: -.20, tailSway: -.25, clothSway: -.20, leftLid: .12, rightLid: .12, blush: .18 } },
    { time: 2.80, pose: { bodyDip: .05, bodyLean: .10, hipShift: -.10, angleY: .65, angleZ: .80, rightArm: .20, rightWrist: .06, wingLift: -.07, tailSway: -.12, clothSway: -.09, leftLid: .07, rightLid: .07, blush: .10 } },
    { time: 3.42, pose: { hipShift: .02, wingLift: .04, tailSway: .07, clothSway: .06, blush: .03 } },
    { time: gestureDuration.comfort },
  ],
  ponder: [
    { time: 0 },
    { time: .42, pose: { eyeX: -.23, eyeY: .20, angleY: -.30, leftLid: .07, rightLid: .07 } },
    { time: 1.18, pose: { bodyDip: -.05, hipShift: -.15, bodyLean: -.20, angleX: -2.3, angleY: -1.65, angleZ: 2.25, eyeX: -.26, eyeY: .21, leftArm: .12, rightArm: -.10, wingLift: -.15, leftLid: .18, rightLid: .18 } },
    { time: 2.10, pose: { bodyDip: -.03, hipShift: -.14, bodyLean: -.18, angleX: -1.65, angleY: -.85, angleZ: 1.75, eyeX: -.08, eyeY: .12, leftArm: .10, rightArm: -.07, wingLift: -.12, tailSway: .24, clothSway: .17, leftLid: .13, rightLid: .13 } },
    { time: 2.85, pose: { bodyDip: .06, hipShift: .06, bodyLean: -.04, angleX: .55, angleY: 1.15, angleZ: -.45, eyeX: .10, rightArm: .16, rightWrist: .12, wingLift: .20, tailSway: .07, clothSway: .03, leftLid: .06, rightLid: .06 } },
    { time: 3.55, pose: { hipShift: -.03, angleY: -.25, wingLift: .05, tailSway: -.11, clothSway: -.10 } },
    { time: gestureDuration.ponder },
  ],
  surprise: [
    { time: 0 },
    { time: .18, pose: { bodyDip: .035, wingLift: -.06, eyeY: .07 } },
    { time: .54, pose: { bodyDip: -.24, bodyLean: -.12, hipShift: .07, angleX: .35, angleY: -1.65, angleZ: -1.0, eyeY: .16, leftArm: .23, rightArm: .29, rightWrist: .13, wingLift: .65 } },
    { time: .96, pose: { bodyDip: -.17, bodyLean: -.09, hipShift: .07, angleY: -.85, angleZ: -.65, leftArm: .17, rightArm: .22, rightWrist: .08, wingLift: .46, tailSway: .35, clothSway: .20 } },
    { time: 1.57, pose: { bodyDip: .10, bodyLean: .06, hipShift: -.04, angleY: 1.15, angleZ: .55, leftArm: -.05, rightArm: -.04, wingLift: -.14, tailSway: .19, clothSway: .09, leftLid: .20, rightLid: .20 } },
    { time: 2.23, pose: { bodyDip: -.015, angleY: -.20, wingLift: .04, tailSway: -.12, clothSway: -.10 } },
    { time: gestureDuration.surprise },
  ],
  lookaround: [
    { time: 0 },
    { time: .34, pose: { eyeX: -.28, angleX: -.45, wingLift: -.06 } },
    { time: 1.05, pose: { hipShift: -.25, bodyLean: -.16, bodyDip: .04, angleX: -2.75, angleZ: -1.35, eyeX: -.24, rightArm: .08, wingLift: -.12, tailSway: .18, clothSway: .15 } },
    { time: 1.70, pose: { hipShift: -.18, bodyLean: -.12, angleX: -1.65, angleZ: -.75, eyeX: .26, wingLift: -.04, tailSway: .12, clothSway: .10 } },
    { time: 2.52, pose: { hipShift: .25, bodyLean: .16, bodyDip: .04, angleX: 2.75, angleZ: 1.35, eyeX: .24, leftArm: .10, rightArm: -.07, wingLift: .13, tailSway: -.15, clothSway: -.16 } },
    { time: 3.12, pose: { hipShift: .18, bodyLean: .12, angleX: 1.65, angleZ: .75, eyeX: -.08, wingLift: .06, tailSway: -.20, clothSway: -.11 } },
    { time: 3.82, pose: { hipShift: -.025, angleX: -.35, wingLift: -.03, tailSway: .08, clothSway: .08 } },
    { time: gestureDuration.lookaround },
  ],
};

const emotionPoses: Record<DragonEmotion, Partial<DragonEffect>> = {
  warm: { angleZ: .75, bodyLean: -.10, hipShift: .08, rightWrist: .035, clothSway: .025, leftLid: .10, rightLid: .10, blush: .42 },
  shy: { angleX: -.8, angleY: -1.45, angleZ: 1.7, eyeY: -.1, bodyLean: .12, hipShift: -.09, rightWrist: -.035, clothSway: -.025, leftLid: .24, rightLid: .24, blush: .74 },
  happy: { angleY: .65, wingLift: .18, leftLid: .15, rightLid: .15, blush: .46 },
  proud: { angleX: -.35, angleY: -1.2, angleZ: -.75, eyeY: .06, bodyDip: -.045, bodyLean: -.12, hipShift: .09, rightArm: .07, wingLift: .26, leftLid: .08, rightLid: .08, blush: .16 },
  curious: { angleY: .7, angleZ: 1.85, eyeX: .09, eyeY: .09, leftLid: .045, rightLid: .045, blush: .08 },
  concerned: { angleY: -.65, angleZ: -1.25, leftLid: .18, rightLid: .18 },
  focused: { angleX: .45, angleY: .4, eyeY: .09, leftLid: .07, rightLid: .07 },
};

export function isDragonEffectCue(cue: DragonEffectCue): boolean {
  if (!cue || (!cue.gesture && !cue.emotion && !cue.choreography)) return false;
  return (cue.gesture === undefined || Object.prototype.hasOwnProperty.call(gestureDuration, cue.gesture))
    && (cue.emotion === undefined || Object.prototype.hasOwnProperty.call(emotionPoses, cue.emotion))
    && (cue.choreography === undefined || ['turn', 'walk', 'armsfold'].includes(cue.choreography));
}

/** A short additive pose and face accent. Actual audio remains the only mouth input. */
export function sampleDragonEffect(cue: DragonEffectCue, age: number, intensity: number): DragonEffect | null {
  if (!isDragonEffectCue(cue) || !Number.isFinite(age) || age < 0 || !Number.isFinite(intensity) || intensity <= 0) return null;
  const gestureEnd = cue.gesture ? gestureDuration[cue.gesture] : 0;
  const emotionEnd = cue.emotion ? Math.max(2.6, gestureEnd) : 0;
  if (age >= Math.max(gestureEnd, emotionEnd)) return null;

  const pose: DragonEffect = {
    angleX: 0, angleY: 0, angleZ: 0, eyeX: 0, eyeY: 0,
    wingLift: 0, tailSway: 0, leftLid: 0, rightLid: 0, blush: 0,
    bodyLean: 0, hipShift: 0, bodyDip: 0, leftArm: 0, rightArm: 0, rightWrist: 0, clothSway: 0,
  };
  const weight = clamp(intensity);
  if (cue.emotion) {
    const emotion = emotionPoses[cue.emotion];
    const blend = ease(age / .3) * ease((emotionEnd - age) / .64) * weight;
    for (const key of Object.keys(emotion) as (keyof DragonEffect)[]) {
      pose[key] = (emotion[key] ?? 0) * blend;
    }
  }
  const frames = cue.gesture && bodyGestures[cue.gesture];
  if (frames && age < gestureEnd) {
    const next = frames.findIndex(frame => frame.time > age);
    const start = frames[next - 1];
    const end = frames[next];
    const span = end.time - start.time;
    const phase = clamp((age - start.time) / span);
    const squared = phase * phase;
    const cubed = squared * phase;
    for (const key of Object.keys(pose) as (keyof DragonEffect)[]) {
      const from = start.pose?.[key] ?? 0;
      const to = end.pose?.[key] ?? 0;
      const departing = actionVelocity(frames, next - 1, key) * span;
      const arriving = actionVelocity(frames, next, key) * span;
      pose[key] += ((2 * cubed - 3 * squared + 1) * from
        + (cubed - 2 * squared + phase) * departing
        + (-2 * cubed + 3 * squared) * to
        + (cubed - squared) * arriving) * weight;
    }
  }
  const gesture = ease(age / .38) * ease((gestureEnd - age) / .68) * weight;
  switch (cue.gesture) {
    case 'peek':
      pose.angleX += 2.0 * gesture;
      pose.angleY += 2.45 * gesture;
      pose.angleZ -= 2.25 * gesture;
      pose.eyeX += .13 * gesture;
      pose.eyeY += .09 * gesture;
      pose.wingLift += .24 * gesture;
      pose.tailSway += .25 * Math.sin(age * 4.6) * gesture;
      pose.bodyLean -= .15 * gesture;
      pose.hipShift += .14 * gesture;
      pose.rightArm += .12 * gesture;
      pose.leftLid += .86 * ease((age - .48) / .13) * ease((.94 - age) / .22) * weight;
      break;
    case 'flutter':
      pose.angleY += 1.05 * gesture;
      pose.wingLift += .65 * Math.sin(age * 9.4) * gesture;
      pose.tailSway += .52 * Math.sin(age * 5.6 + .4) * gesture;
      pose.bodyDip -= .16 * gesture;
      pose.leftArm += .13 * gesture;
      pose.rightArm += .11 * gesture;
      break;
    case 'nestle':
      pose.angleY -= 1.85 * gesture;
      pose.angleZ += 2.55 * gesture;
      pose.eyeY -= .11 * gesture;
      pose.wingLift -= .44 * gesture;
      pose.tailSway -= .31 * gesture;
      pose.bodyLean += .18 * gesture;
      pose.bodyDip += .18 * gesture;
      pose.hipShift -= .11 * gesture;
      pose.rightArm -= .16 * gesture;
      pose.leftLid += .11 * gesture;
      pose.rightLid += .11 * gesture;
      break;
  }
  pose.leftLid = clamp(pose.leftLid);
  pose.rightLid = clamp(pose.rightLid);
  return pose;
}

export function fitDragon(viewWidth: number, viewHeight: number, imageWidth: number, imageHeight: number, desktop: boolean): DragonLayout | null {
  if (![viewWidth, viewHeight, imageWidth, imageHeight].every(value => Number.isFinite(value) && value > 0)) return null;
  const bottom = desktop ? Math.min(52, viewHeight * .16) : 6;
  // Reserve space above the horns when the torso rises at the stretch peak.
  const scale = Math.min(viewWidth * .92 / imageWidth, (viewHeight - bottom - 8) / (imageHeight * 1.035));
  if (!(scale > 0)) return null;
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return { left: (viewWidth - width) / 2, top: viewHeight - bottom - height, width, height };
}

const imageAspect = dragonArtworkCrop.width / dragonArtworkCrop.height;

function segmentWeight(x: number, y: number, from: Point, to: Point, radius: number): number {
  const dx = to[0] - from[0];
  const dy = (to[1] - from[1]) / imageAspect;
  const px = x - from[0];
  const py = (y - from[1]) / imageAspect;
  const along = clamp((px * dx + py * dy) / (dx * dx + dy * dy));
  const distance = Math.hypot(px - dx * along, py - dy * along);
  return ease((radius - distance) / (radius * .70));
}

export function createDragonMesh(columns = 26, rows = 38): DragonMesh {
  const count = (columns + 1) * (rows + 1);
  const uv = new Float32Array(count * 2);
  const positions = new Float32Array(count * 2);
  const indices = new Uint16Array(columns * rows * 6);
  const headWeights = new Float32Array(count);
  const leftWingWeights = new Float32Array(count);
  const rightWingWeights = new Float32Array(count);
  const tailWeights = new Float32Array(count);
  const tailCurlWeights = new Float32Array(count);
  const leftArmWeights = new Float32Array(count);
  const rightArmWeights = new Float32Array(count);
  const rightHandWeights = new Float32Array(count);
  const hairWeights = new Float32Array(count);
  const skirtWeights = new Float32Array(count);
  const { head, hips, leftArm, rightArm, leftWing, rightWing, tail, tailCurl } = dragonLandmarks;
  const wingWeight = (x: number, y: number, wing: typeof leftWing) => {
    // The wing overlaps cloth near its root. Its free edge separates from the
    // sleeves and the right hand farther down, so shift the falloff outward.
    const side = Math.sign(wing.outerX - wing.pivot[0]);
    const inner = wing.pivot[0] + side * wing.sleeveClearance * ease((y - .324) / .15);
    const across = ease((x - inner) / (wing.outerX - inner));
    const along = ease((y - wing.top + .035) / .055) * ease((wing.bottom + .055 - y) / .09);
    return across * along;
  };
  const armWeight = (x: number, y: number, arm: typeof leftArm, radius: number) => Math.max(
    segmentWeight(x, y, arm.shoulder, arm.elbow, radius),
    segmentWeight(x, y, arm.elbow, arm.cuff, radius),
    segmentWeight(x, y, arm.cuff, arm.hand, radius),
  );
  let triangle = 0;
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      const index = row * (columns + 1) + column;
      const x = column / columns;
      const y = row / rows;
      uv[index * 2] = x;
      uv[index * 2 + 1] = y;
      // Keep the eyes, mouth and nose on the same rigid head patch. A radial
      // weight across the face made a glance stretch one eye more than the other.
      // Feather only into the outer hair/neck, where the source can flex safely.
      const headRadius = Math.hypot((x - head[0]) / head[2], (y - head[1]) / head[3]);
      headWeights[index] = ease((1 - headRadius) / .62);
      leftWingWeights[index] = wingWeight(x, y, leftWing);
      rightWingWeights[index] = wingWeight(x, y, rightWing);
      tailWeights[index] = ease((x - tail.innerX) / (tail.outerX - tail.innerX))
        * ease((y - tail.rootY) / .15) * ease((tail.endY + .07 - y) / .1);
      tailCurlWeights[index] = ease((tailCurl.innerX - x) / (tailCurl.innerX - tailCurl.outerX))
        * ease((y - tailCurl.rootY) / .064) * ease((tailCurl.endY - y) / .035);
      leftArmWeights[index] = armWeight(x, y, leftArm, .155) * ease((.420 - x) / .075)
        * ease((y - .173) / .049);
      // A broad sleeve falloff distributes the larger arm arc instead of
      // pinching the artwork between the fingertips and the wing membrane.
      rightArmWeights[index] = armWeight(x, y, rightArm, .300) * ease((x - .515) / .093)
        * ease((y - .171) / .056);
      rightHandWeights[index] = segmentWeight(x, y, rightArm.cuff, rightArm.hand, .260)
        * ease((x - rightArm.cuff[0] + .020) / .105);
      hairWeights[index] = Math.max(
        segmentWeight(x, y, [.352, .174], [.219, .322], .105),
        segmentWeight(x, y, [.569, .169], [.686, .306], .116),
      ) * ease((y - .173) / .136);
      skirtWeights[index] = ease((y - .418) / .22) * (1 - .76 * ease((y - .91) / .093))
        * ease((Math.abs(x - hips[0]) - .055) / .185) * (1 - .76 * Math.max(tailWeights[index], tailCurlWeights[index]));
      if (row === rows || column === columns) continue;
      const below = index + columns + 1;
      indices.set([index, index + 1, below, index + 1, below + 1, below], triangle);
      triangle += 6;
    }
  }
  positions.set(uv);
  return {
    uv, positions, indices, headWeights, leftWingWeights, rightWingWeights, tailWeights, tailCurlWeights,
    leftArmWeights, rightArmWeights, rightHandWeights, hairWeights, skirtWeights,
  };
}

/** The coordinates used to draw the texture also drive its hit test. */
export function poseDragon(mesh: DragonMesh, pose: CharacterPose, elapsed: number, intensity: number, effect: DragonEffect | null = null): void {
  const {
    uv, positions, headWeights, leftWingWeights, rightWingWeights, tailWeights, tailCurlWeights,
    leftArmWeights, rightArmWeights, rightHandWeights, hairWeights, skirtWeights,
  } = mesh;
  const { neck, hips, leftArm, rightArm, leftWing, rightWing } = dragonLandmarks;
  const headX = clamp(pose.angleX + (effect?.angleX ?? 0), -9.5, 9.5);
  const headY = clamp(pose.angleY + (effect?.angleY ?? 0), -8.5, 8.5);
  const headTilt = clamp(pose.angleZ + (effect?.angleZ ?? 0), -7.2, 7.2) * .014;
  const headCos = Math.cos(headTilt) - 1;
  const headSin = Math.sin(headTilt);
  const wingAccent = effect?.wingLift ?? 0;
  // Let the authored wing response lead during an arm action. Reducing the
  // unrelated idle flap prevents the adjacent sleeve and membrane from tugging
  // in opposite directions at the strongest bow or wave.
  const wingIdle = intensity * (1 - .50 * clamp(Math.abs(effect?.leftArm ?? 0) + Math.abs(effect?.rightArm ?? 0)));
  const leftLift = clamp((.72 * Math.sin(elapsed * 1.58) + .28 * Math.sin(elapsed * .79 + .45)) * wingIdle + wingAccent, -1.45, 1.45);
  const rightLift = clamp((.74 * Math.sin(elapsed * 1.58 + .48) + .26 * Math.sin(elapsed * .79 + .92)) * wingIdle + wingAccent, -1.45, 1.45);
  const tailPhase = elapsed * 1.13;
  const tailAccent = effect?.tailSway ?? 0;
  const bodyDrift = pose.bodyX * .0024;
  const rise = pose.breath * .008;
  // These are action amplitudes only: idle breathing and appendage motion retain
  // their quieter scale. The hips carry the body; shoulders and wrists follow.
  const lean = (effect?.bodyLean ?? 0) * .160;
  const hipShift = (effect?.hipShift ?? 0) * .075;
  const dip = (effect?.bodyDip ?? 0) * .070;
  const cloth = (effect?.clothSway ?? 0) * .061;
  const leftAngle = (effect?.leftArm ?? 0) * .240;
  const rightAngle = (effect?.rightArm ?? 0) * -.200;
  // The hand shares pixels with its sleeve. Keep the wrist supple rather than
  // asking a single front-view painting to simulate a large joint rotation.
  const wristAngle = (effect?.rightWrist ?? 0) * -.185;
  const leanCos = Math.cos(lean * imageAspect) - 1;
  const leanSin = Math.sin(lean * imageAspect);
  const leftCos = Math.cos(leftAngle) - 1;
  const rightCos = Math.cos(rightAngle) - 1;
  const wristCos = Math.cos(wristAngle) - 1;
  const leftSin = Math.sin(leftAngle);
  const rightSin = Math.sin(rightAngle);
  const wristSin = Math.sin(wristAngle);
  for (let index = 0; index < uv.length / 2; index++) {
    const x = uv[index * 2];
    const y = uv[index * 2 + 1];
    const head = headWeights[index];
    const left = leftWingWeights[index] * leftLift;
    const right = rightWingWeights[index] * rightLift;
    const tail = tailWeights[index];
    const curl = tailCurlWeights[index];
    const tailBend = tail > 0 ? tail * (Math.sin(tailPhase - y * 6.4) * intensity + tailAccent) : 0;
    const curlBend = curl > 0 ? curl * (Math.sin(tailPhase + 2.2 - y * 6.4) * intensity + tailAccent * .74) : 0;
    // Move the hips and shoulders together, tapering through the legs toward
    // the grounded shoes. The cloth and the loose hair trail independently.
    const supported = ease((.954 - y) / (.954 - hips[1]));
    const bodyX = supported * (hipShift + (x - hips[0]) * leanCos - (y - hips[1]) * leanSin / imageAspect);
    const bodyY = supported * (dip + (x - hips[0]) * leanSin * imageAspect + (y - hips[1]) * leanCos);
    const hair = hairWeights[index] * (cloth * .58 - lean * .14);
    const skirt = skirtWeights[index] * cloth;
    const leftArmWeight = leftArmWeights[index];
    const rightArmWeight = rightArmWeights[index];
    const handWeight = rightHandWeights[index];
    const leftDX = x - leftArm.shoulder[0];
    const leftDY = (y - leftArm.shoulder[1]) / imageAspect;
    const rightDX = x - rightArm.shoulder[0];
    const rightDY = (y - rightArm.shoulder[1]) / imageAspect;
    const handDX = x - rightArm.cuff[0];
    const handDY = (y - rightArm.cuff[1]) / imageAspect;
    const armX = leftArmWeight * (leftCos * leftDX - leftSin * leftDY)
      + rightArmWeight * (rightCos * rightDX - rightSin * rightDY)
      + handWeight * (wristCos * handDX - wristSin * handDY);
    const armY = (leftArmWeight * (leftSin * leftDX + leftCos * leftDY)
      + rightArmWeight * (rightSin * rightDX + rightCos * rightDY)
      + handWeight * (wristSin * handDX + wristCos * handDY)) * imageAspect;
    positions[index * 2] = x + bodyDrift + bodyX + armX + hair + skirt
      + head * (headX * .0022 + (x - neck[0]) * headCos - (y - neck[1]) * headSin / imageAspect)
      + left * -.018 + right * .018 + tailBend * .024 + curlBend * .015;
    positions[index * 2 + 1] = y - (1 - y) * rise + bodyY + armY + .17 * hair + (x - hips[0]) * skirt * .65
      + head * (headY * .0021 + (x - neck[0]) * headSin * imageAspect + (y - neck[1]) * headCos)
      + left * (x - leftWing.pivot[0]) * .094
      - right * (x - rightWing.pivot[0]) * .094 + tailBend * .006 + curlBend * .005;
  }
}

export function dragonBlink(elapsed: number): number {
  const time = elapsed % 13.7;
  for (const start of [4.1, 8.8, 12.65]) {
    const age = time - start;
    if (age >= 0 && age < .087) return ease(age / .087);
    if (age >= .087 && age < .132) return 1;
    if (age >= .132 && age < .287) return 1 - ease((age - .132) / .155);
  }
  return 0;
}

export function dragonMouth(rms: number): number {
  return Number.isFinite(rms) ? clamp((rms - .009) * 5.3) : 0;
}

export function hitDragon(mesh: DragonMesh, mask: DragonAlphaMask, x: number, y: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const { uv, positions, indices } = mesh;
  for (let start = 0; start < indices.length; start += 3) {
    const a = indices[start] * 2;
    const b = indices[start + 1] * 2;
    const c = indices[start + 2] * 2;
    const dx1 = positions[b] - positions[a];
    const dy1 = positions[b + 1] - positions[a + 1];
    const dx2 = positions[c] - positions[a];
    const dy2 = positions[c + 1] - positions[a + 1];
    const det = dx1 * dy2 - dy1 * dx2;
    if (Math.abs(det) < 1e-9) continue;
    const px = x - positions[a];
    const py = y - positions[a + 1];
    const s = (px * dy2 - py * dx2) / det;
    const t = (dx1 * py - dy1 * px) / det;
    if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
    const u = uv[a] + s * (uv[b] - uv[a]) + t * (uv[c] - uv[a]);
    const v = uv[a + 1] + s * (uv[b + 1] - uv[a + 1]) + t * (uv[c + 1] - uv[a + 1]);
    const column = clamp(Math.floor(u * mask.width), 0, mask.width - 1);
    const row = clamp(Math.floor(v * mask.height), 0, mask.height - 1);
    if (mask.alpha[row * mask.width + column] > 32) return true;
  }
  return false;
}
