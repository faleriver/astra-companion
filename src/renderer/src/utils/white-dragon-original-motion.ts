import type { CharacterActivity } from '@cubismsdksamples/companionmotion';

export interface WhiteDragonOriginalPose {
  /** Translation in CSS pixels at the reference 360 × 520 viewport. */
  offsetX: number;
  offsetY: number;
  /** Whole-image clockwise rotation in radians. */
  rotation: number;
  eyeX: number;
  eyeY: number;
  leftBlink: number;
  rightBlink: number;
  blush: number;
}

export const neutralWhiteDragonOriginalPose: Readonly<WhiteDragonOriginalPose> = Object.freeze({
  offsetX: 0, offsetY: 0, rotation: 0, eyeX: 0, eyeY: 0, leftBlink: 0, rightBlink: 0, blush: 0,
});

type Beat = readonly [seconds: number, pose: Readonly<Partial<WhiteDragonOriginalPose>>];
type Gesture = { label: string; detail: string; beats: readonly Beat[] };
const radians = (degrees: number) => degrees * Math.PI / 180;

// Each clip owns only gaze, eyelids, cheek tint and a rigid image transform.
// Hold points make the anticipation and release readable at desktop scale.
const gestures = {
  greet: {
    label: '轻轻致意',
    detail: '先看过来，轻轻欠身，再缓缓站稳',
    beats: [
      [0, {}],
      [.38, { offsetX: -1, eyeX: .31, eyeY: .10 }],
      [.77, { offsetY: 3.8, rotation: radians(.9), eyeX: .20, leftBlink: .42, rightBlink: .42 }],
      [1, { offsetY: 3.8, rotation: radians(.9), eyeX: .20, leftBlink: .28, rightBlink: .28 }],
      [1.45, { offsetY: .4, blush: .16 }],
      [2.25, {}],
    ],
  },
  nod: {
    label: '轻点回应',
    detail: '短促地沉一下，再抬回原姿',
    beats: [
      [0, {}],
      [.25, { offsetY: 4.2, rotation: radians(.55), eyeY: -.28, leftBlink: .48, rightBlink: .46 }],
      [.36, { offsetY: 4, rotation: radians(.55), eyeY: -.19, leftBlink: .31, rightBlink: .31 }],
      [.66, { offsetY: -.8, eyeY: .14 }],
      [1.24, {}],
    ],
  },
  curious: {
    label: '好奇探看',
    detail: '目光先偏过去，整幅原画轻轻侧倾',
    beats: [
      [0, {}],
      [.29, { eyeX: .55, eyeY: .13 }],
      [.79, { offsetX: 2.4, offsetY: .9, rotation: radians(2.1), eyeX: .65, eyeY: .18, leftBlink: .06 }],
      [1.4, { offsetX: 2.2, offsetY: .9, rotation: radians(2.0), eyeX: .62, eyeY: .16, leftBlink: .08 }],
      [2.46, {}],
    ],
  },
  'look-around': {
    label: '左右看看',
    detail: '视线向左停一下，再移向右边',
    beats: [
      [0, {}],
      [.49, { offsetX: -2.5, rotation: radians(-.56), eyeX: -.83, eyeY: .06 }],
      [.88, { offsetX: -2.7, rotation: radians(-.61), eyeX: -.82, eyeY: .06 }],
      [1.56, { offsetX: 2.7, rotation: radians(.63), eyeX: .82, eyeY: .06 }],
      [1.99, { offsetX: 2.6, rotation: radians(.59), eyeX: .78, eyeY: .06 }],
      [2.82, {}],
    ],
  },
  wink: {
    label: '俏皮眨眼',
    detail: '单眼轻眨，另一只眼保持睁开',
    beats: [
      [0, {}],
      [.19, { eyeX: .19, rotation: radians(-.43) }],
      [.33, { eyeX: .19, leftBlink: .06, rightBlink: .98, blush: .16, rotation: radians(-.62) }],
      [.41, { eyeX: .19, leftBlink: .06, rightBlink: .98, blush: .19, rotation: radians(-.62) }],
      [.60, { eyeX: .10, blush: .20, rotation: radians(-.41) }],
      [1.10, {}],
    ],
  },
  shy: {
    label: '有点害羞',
    detail: '视线垂向一侧，微微脸红，再悄悄看回来',
    beats: [
      [0, {}],
      [.42, { eyeX: -.38, eyeY: -.32, blush: .22, leftBlink: .09, rightBlink: .12 }],
      [1.02, { offsetX: -2.4, offsetY: 1.7, rotation: radians(-1.50), eyeX: -.62, eyeY: -.57, leftBlink: .24, rightBlink: .26, blush: .82 }],
      [1.64, { offsetX: -2.3, offsetY: 1.6, rotation: radians(-1.43), eyeX: -.58, eyeY: -.52, leftBlink: .20, rightBlink: .21, blush: .78 }],
      [2.30, { offsetX: -.9, rotation: radians(-.55), eyeX: .25, eyeY: -.07, leftBlink: .12, rightBlink: .10, blush: .43 }],
      [3.25, {}],
    ],
  },
  delight: {
    label: '开心雀跃',
    detail: '轻快地上浮两下，眼睛跟着弯一弯',
    beats: [
      [0, {}],
      [.20, { offsetY: .7, eyeY: -.12, blush: .20 }],
      [.43, { offsetY: -4.8, rotation: radians(.68), eyeY: .20, leftBlink: .36, rightBlink: .36, blush: .43 }],
      [.66, { offsetY: .8, eyeY: .04, blush: .37 }],
      [.91, { offsetY: -3.6, rotation: radians(-.57), eyeY: .16, leftBlink: .30, rightBlink: .30, blush: .40 }],
      [1.18, { offsetY: .4, blush: .28 }],
      [1.92, {}],
    ],
  },
  proud: {
    label: '小小得意',
    detail: '目光上扬，半眯着眼得意片刻',
    beats: [
      [0, {}],
      [.64, { offsetX: 1.4, offsetY: -2.6, rotation: radians(-.94), eyeX: .36, eyeY: .47, leftBlink: .26, rightBlink: .31, blush: .13 }],
      [1.57, { offsetX: 1.3, offsetY: -2.4, rotation: radians(-.9), eyeX: .30, eyeY: .44, leftBlink: .29, rightBlink: .33, blush: .12 }],
      [2.57, {}],
    ],
  },
  listen: {
    label: '认真倾听',
    detail: '保持注视，轻轻侧倾，短眨一下',
    beats: [
      [0, {}],
      [.65, { offsetX: 1.2, rotation: radians(.79), eyeX: .27, eyeY: .09 }],
      [1.29, { offsetX: 1.2, rotation: radians(.79), eyeX: .27, eyeY: .09 }],
      [1.41, { offsetX: 1.2, rotation: radians(.79), eyeX: .27, eyeY: .09, leftBlink: .82, rightBlink: .82 }],
      [1.59, { offsetX: 1.2, rotation: radians(.79), eyeX: .27, eyeY: .09 }],
      [2.76, {}],
    ],
  },
  ponder: {
    label: '若有所思',
    detail: '先望向上方，停一会儿再收回目光',
    beats: [
      [0, {}],
      [.43, { eyeX: -.49, eyeY: .43, leftBlink: .08, rightBlink: .08 }],
      [1.03, { offsetX: -1.4, rotation: radians(-.68), eyeX: -.69, eyeY: .60, leftBlink: .21, rightBlink: .23 }],
      [1.98, { offsetX: -1.2, rotation: radians(-.59), eyeX: -.54, eyeY: .53, leftBlink: .19, rightBlink: .22 }],
      [2.53, { eyeX: .21, eyeY: .12 }],
      [3.28, {}],
    ],
  },
  warm: {
    label: '温柔看你',
    detail: '留住站姿，眼神放柔，脸颊带一点暖色',
    beats: [
      [0, {}],
      [.51, { eyeX: .09, eyeY: -.09, leftBlink: .21, rightBlink: .22, blush: .37 }],
      [1.34, { eyeX: .07, eyeY: -.05, leftBlink: .25, rightBlink: .26, blush: .45 }],
      [2.32, {}],
    ],
  },
  surprised: {
    label: '有点惊讶',
    detail: '快速仰起视线，轻退一下就恢复',
    beats: [
      [0, {}],
      [.23, { offsetX: -2.4, offsetY: -4.9, rotation: radians(-1.81), eyeX: -.12, eyeY: .72 }],
      [.38, { offsetX: -1.7, offsetY: -3.3, rotation: radians(-1.48), eyeX: -.08, eyeY: .54 }],
      [.64, { offsetX: -.5, offsetY: -.4, eyeY: .19, leftBlink: .51, rightBlink: .53 }],
      [1.40, {}],
    ],
  },
} as const satisfies Record<string, Gesture>;

export type WhiteDragonOriginalAction = keyof typeof gestures;

export const whiteDragonOriginalActions: readonly {
  id: WhiteDragonOriginalAction;
  label: string;
  detail: string;
  duration: number;
}[] = (Object.keys(gestures) as WhiteDragonOriginalAction[]).map(id => {
  const { label, detail, beats } = gestures[id];
  return { id, label, detail, duration: beats[beats.length - 1][0] };
});

const channels = Object.keys(neutralWhiteDragonOriginalPose) as (keyof WhiteDragonOriginalPose)[];

/** Sample an authored clip with bounded interpolation and no accumulated state. */
export function sampleWhiteDragonOriginalAction(id: WhiteDragonOriginalAction, seconds: number, intensity = 1): Readonly<WhiteDragonOriginalPose> {
  if (!Object.prototype.hasOwnProperty.call(gestures, id) || !Number.isFinite(seconds) || seconds <= 0
    || !Number.isFinite(intensity) || intensity <= 0) {
    return neutralWhiteDragonOriginalPose;
  }
  const beats: readonly Beat[] = gestures[id].beats;
  const right = beats.findIndex(([time]) => time > seconds);
  if (right < 0) return neutralWhiteDragonOriginalPose;
  const [fromTime, from] = beats[right - 1];
  const [toTime, to] = beats[right];
  const t = (seconds - fromTime) / (toTime - fromTime);
  const eased = t * t * (3 - 2 * t);
  const weight = Math.min(1, intensity);
  const pose = { ...neutralWhiteDragonOriginalPose };
  for (const channel of channels) {
    const start = from[channel] ?? 0;
    const end = to[channel] ?? 0;
    pose[channel] = (start + (end - start) * eased) * weight;
  }
  return pose;
}

const activityAction: Readonly<Record<CharacterActivity, WhiteDragonOriginalAction | null>> = {
  idle: null,
  listening: 'listen',
  thinking: 'ponder',
  speaking: 'warm',
};

/** Activity comes from the UI phase only. Spoken mouth animation owns its own signal. */
export function whiteDragonOriginalActionForActivity(activity: CharacterActivity): WhiteDragonOriginalAction | null {
  return activityAction[activity];
}
