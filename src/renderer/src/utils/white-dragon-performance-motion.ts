import { whiteDragonLocalPerformancePoses } from './white-dragon-local-performance-poses';
import type { WhiteDragonOriginalAction } from './white-dragon-original-motion';
import { whiteDragonPerformanceBeats, whiteDragonPerformanceChannels } from './white-dragon-performance-beats';

export { whiteDragonPerformanceBeats, whiteDragonPerformanceChannels } from './white-dragon-performance-beats';

export type WhiteDragonPerformanceAction = WhiteDragonOriginalAction;

export const neutralWhiteDragonPerformancePose = Object.freeze({
  lean: 0, turn: 0, spineFlex: 0, headPitch: 0, headRoll: 0, headYaw: 0, gazeX: 0, gazeY: 0,
  // Transitional inputs for callers that have not switched to the authored axes.
  bow: 0, headTilt: 0, headTurn: 0,
  leftBlink: 0, rightBlink: 0, blush: 0, breath: 0, shrug: 0, settle: 0,
  upperArm: 0, forearm: 0, wrist: 0, wing: 0, tail: 0,
  hipShift: 0, hipTurn: 0, nearKnee: 0, farKnee: 0, nearAnkle: 0, farAnkle: 0,
});

export type WhiteDragonPerformancePose = Record<keyof typeof neutralWhiteDragonPerformancePose, number>;
export type WhiteDragonPerformanceEdits = readonly {
  seconds: number;
  offsets: Readonly<Partial<WhiteDragonPerformancePose>>;
}[];

type Channel = keyof WhiteDragonPerformancePose;
type Key = readonly [seconds: number, value: number];
type Gesture = {
  label: string;
  detail: string;
  duration: number;
  tracks: Readonly<Partial<Record<Channel, readonly Key[]>>>;
};

// Gaze leads most turns. The head, torso and secondary cues arrive on their own tracks.
// Positive spine flex is forward and down. Head pitch lowers the chin, yaw points
// screen-right and roll is clockwise. Positive gazeY looks up.
// Positive hip shift loads the far support leg. Knee and ankle values express flexion.
const gestures = {
  greet: {
    label: '侧身欠礼',
    detail: '抬眼时先把重心交给支撑腿，再松膝欠身，起身后重新对上目光',
    duration: 2.98,
    tracks: {
      gazeX: [[.23, .43], [.53, .36], [1.06, .16], [1.48, .20], [2.17, .40], [2.56, .12]],
      gazeY: [[.22, .13], [.62, -.13], [1.03, -.70], [1.36, -.70], [2.08, .14], [2.59, .08]],
      headYaw: [[.16, 0], [.43, .29], [.92, .46], [1.39, .43], [2.24, .04]],
      headRoll: [[.22, 0], [.42, -.07], [.95, .32], [1.35, .32], [2.18, -.07]],
      // Load the far foot before flexing the free knee and chest. Keep that
      // support through the first part of the rise, then release the stance.
      hipShift: [[.06, 0], [.20, .11], [.44, .38], [.68, .56], [.94, .58], [1.72, .58],
        [1.96, .46], [2.22, .24], [2.49, .06], [2.80, 0]],
      hipTurn: [[.18, 0], [.43, .08], [.76, .22], [1.08, .30], [1.63, .30],
        [1.87, .22], [2.16, .09], [2.47, .02], [2.75, 0]],
      nearKnee: [[.33, 0], [.56, .12], [.81, .32], [1.10, .47], [1.55, .47],
        [1.80, .34], [2.06, .16], [2.35, .03], [2.65, 0]],
      farKnee: [[.22, 0], [.49, .05], [.81, .13], [1.13, .19], [1.61, .19],
        [1.90, .12], [2.17, .05], [2.43, .02], [2.70, 0]],
      nearAnkle: [[.40, 0], [.70, .10], [1.10, .20], [1.57, .20],
        [1.84, .15], [2.14, .07], [2.49, .014], [2.81, 0]],
      farAnkle: [[.29, 0], [.55, .04], [.89, .08], [1.19, .11], [1.67, .11],
        [1.98, .07], [2.32, .025], [2.56, .008], [2.82, 0]],
      lean: [[.32, 0], [.57, .10], [1.07, .56], [1.39, .56], [1.71, .31], [2.12, .045], [2.46, 0]],
      turn: [[.45, 0], [.67, .18], [1.08, .48], [1.41, .48], [2.10, .10], [2.42, 0]],
      spineFlex: [[.45, 0], [.65, .20], [1.10, 1], [1.40, 1], [1.68, .69], [1.95, .29], [2.19, .02], [2.43, 0]],
      headPitch: [[.31, 0], [.55, .08], [1.02, .66], [1.37, .63], [1.73, .25], [2.12, -.08]],
      leftBlink: [[.70, .12], [1.07, .72], [1.36, .66], [1.91, .08]],
      rightBlink: [[.68, .09], [1.10, .68], [1.37, .64], [1.94, .07]],
      breath: [[.40, .33], [1.18, -.45], [1.47, -.42], [2.17, .23], [2.55, -.07]],
      shrug: [[.44, .08], [1.14, -.25], [1.38, -.25], [2.12, .08]],
      blush: [[1.32, .09], [2.17, .23], [2.66, .08]],
      settle: [[1.05, .20], [1.37, .03], [2.13, -.31], [2.38, .16], [2.69, -.05]],
      // This shallow bow retains the original hand/forearm pose under the
      // common body transform. A separate blended elbow counter-gesture
      // pinched the visible sleeve edge; the authored palm-up is separate.
      wing: [[.83, -.11], [1.41, -.22], [2.22, .05]],
      tail: [[.83, -.08], [1.49, -.18], [2.23, .13], [2.66, -.04]],
    },
  },
  nod: {
    label: '点头回应',
    detail: '目光先垂一下，短短点头，再抬眼回应',
    duration: 1.38,
    tracks: {
      gazeY: [[.13, -.17], [.31, -.40], [.51, .23], [.81, .09]],
      gazeX: [[.21, .11], [.64, .08]],
      headPitch: [[.13, -.09], [.33, .83], [.41, .75], [.65, -.15], [.81, .07]],
      headRoll: [[.37, .08], [.65, -.06]],
      leftBlink: [[.21, .05], [.34, .49], [.53, .04]],
      rightBlink: [[.20, .04], [.35, .43], [.54, .04]],
    },
  },
  curious: {
    label: '好奇探看',
    detail: '眼睛先追到一边，歪头凑近，停下来仔细看',
    duration: 2.78,
    tracks: {
      gazeX: [[.23, .74], [.58, .87], [1.04, .77], [1.58, .77], [2.13, .23]],
      gazeY: [[.25, .19], [.82, .24], [1.37, .08], [1.71, .08], [2.21, -.06]],
      headYaw: [[.30, .08], [.88, .52], [1.56, .49], [2.38, -.04]],
      headRoll: [[.36, .08], [.92, .69], [1.54, .69], [2.39, -.06]],
      hipShift: [[.32, .05], [.80, .20], [1.60, .20], [2.36, .04]],
      hipTurn: [[.41, .03], [1.04, .14], [1.58, .14], [2.36, .02]],
      nearKnee: [[.52, .04], [1.09, .15], [1.62, .15], [2.39, .02]],
      farKnee: [[.54, .03], [1.15, .09], [1.66, .09], [2.43, .02]],
      nearAnkle: [[.68, .02], [1.18, .09], [1.72, .09]],
      farAnkle: [[.71, .02], [1.24, .05], [1.76, .05]],
      lean: [[.47, .08], [1.02, .47], [1.60, .46], [2.46, .04]],
      turn: [[.52, .06], [1.08, .34], [1.62, .34], [2.38, .03]],
      spineFlex: [[.86, .10], [1.39, .16], [1.67, .15]],
      headPitch: [[.65, .08], [1.18, .26], [1.70, .26], [2.36, -.05]],
      leftBlink: [[1.25, 0], [1.39, .32], [1.56, 0]],
      rightBlink: [[1.26, 0], [1.40, .25], [1.57, 0]],
      breath: [[.73, .35], [1.20, .11], [1.90, -.22]],
      shrug: [[.88, .21], [1.54, .14]],
      settle: [[1.00, .20], [1.44, -.06], [2.35, -.19], [2.60, .08]],
      tail: [[.72, .07], [1.29, .29], [1.68, .29], [2.38, -.06]],
    },
  },
  'look-around': {
    label: '环顾两边',
    detail: '先向左看清楚，眨眼换向，右边停一下再回中',
    duration: 3.28,
    tracks: {
      gazeX: [[.23, -.93], [.85, -.90], [1.06, -.66], [1.35, .91], [2.16, .88], [2.50, .23]],
      gazeY: [[.22, .13], [.83, .10], [1.26, -.11], [1.60, .16], [2.15, .16]],
      headYaw: [[.25, -.08], [.64, -.69], [1.04, -.69], [1.74, .69], [2.23, .69], [2.84, .06]],
      headRoll: [[.65, -.23], [1.01, -.23], [1.68, .24], [2.22, .24]],
      turn: [[.42, -.08], [.81, -.35], [1.12, -.35], [1.94, .36], [2.33, .33]],
      lean: [[.82, -.27], [1.11, -.27], [1.99, .27], [2.31, .27]],
      leftBlink: [[1.02, 0], [1.17, .88], [1.30, 0]],
      rightBlink: [[1.03, 0], [1.18, .89], [1.31, 0]],
      breath: [[.55, .20], [1.21, -.17], [1.85, .21], [2.53, -.14]],
      settle: [[.78, -.16], [1.18, .06], [1.90, .17], [2.30, -.05], [2.91, -.12]],
    },
  },
  wink: {
    label: '俏皮眨眼',
    detail: '目光留在你身上，一只眼迅速眨一下，再放松歪头',
    duration: 1.28,
    tracks: {
      gazeX: [[.18, .24], [.55, .22], [.86, .08]],
      gazeY: [[.25, .12], [.48, .15]],
      headRoll: [[.17, -.12], [.39, -.39], [.51, -.39], [.90, .04]],
      headYaw: [[.22, .18], [.56, .18]],
      lean: [[.41, -.16], [.71, -.09]],
      rightBlink: [[.23, 0], [.34, 1], [.42, 1], [.61, 0]],
      leftBlink: [[.23, 0], [.36, .07], [.57, 0]],
      blush: [[.40, .21], [.66, .28], [1.01, .07]],
      shrug: [[.39, .24], [.70, .02]],
      settle: [[.43, .22], [.66, -.12], [.94, .05]],
      tail: [[.42, .09], [.66, .31], [.91, .11]],
    },
  },
  shy: {
    label: '低眼害羞',
    detail: '先躲开视线，肩膀轻收，脸颊发红后偷偷抬眼',
    duration: 3.42,
    tracks: {
      gazeX: [[.23, -.48], [.80, -.72], [1.58, -.72], [2.24, .31], [2.72, .10]],
      gazeY: [[.24, -.31], [.83, -.66], [1.59, -.63], [2.23, -.12], [2.65, .08]],
      headRoll: [[.44, -.16], [1.14, -.51], [1.67, -.51], [2.55, -.12]],
      headYaw: [[.45, -.12], [1.11, -.44], [1.73, -.44], [2.47, .12]],
      hipShift: [[.34, -.05], [1.04, -.25], [1.83, -.25], [2.59, -.06]],
      hipTurn: [[.47, -.04], [1.25, -.17], [1.91, -.17], [2.69, -.03]],
      nearKnee: [[.57, .03], [1.28, .11], [1.93, .11], [2.66, .02]],
      farKnee: [[.52, .06], [1.20, .22], [1.84, .22], [2.63, .04]],
      nearAnkle: [[.64, .02], [1.36, .06], [1.96, .06]],
      farAnkle: [[.61, .04], [1.26, .13], [1.90, .13], [2.70, .03]],
      lean: [[.48, -.09], [1.23, -.38], [1.78, -.38], [2.65, -.06]],
      turn: [[.61, -.10], [1.30, -.27], [1.76, -.27]],
      spineFlex: [[.48, .06], [1.15, .28], [1.74, .27], [2.62, -.03]],
      headPitch: [[.34, .05], [1.03, .63], [1.70, .60], [2.23, .05], [2.58, -.12]],
      leftBlink: [[.52, .11], [.97, .31], [1.76, .21], [1.96, .76], [2.15, .09]],
      rightBlink: [[.52, .09], [.99, .28], [1.76, .22], [1.98, .72], [2.19, .08]],
      blush: [[.40, .11], [1.16, .91], [1.70, .91], [2.36, .60], [3.00, .17]],
      breath: [[.58, -.19], [1.37, -.37], [2.24, .14], [2.91, .04]],
      shrug: [[.53, .16], [1.25, .58], [1.79, .58], [2.72, .07]],
      settle: [[1.18, -.18], [1.64, -.03], [2.31, .14], [2.75, -.06]],
      wing: [[.69, -.10], [1.32, -.32], [1.84, -.32], [2.58, -.05]],
      tail: [[.79, -.05], [1.48, -.24], [1.92, -.24], [2.66, .08]],
    },
  },
  delight: {
    label: '开心雀跃',
    detail: '先轻快舒展，再带着笑眼歪一下头，翼尾缓缓收住',
    duration: 2.18,
    tracks: {
      gazeX: [[.34, .18], [.53, .28], [.84, .25], [1.17, .17], [1.58, .08]],
      gazeY: [[.18, -.19], [.42, .30], [.66, .06], [.96, .19], [1.34, .10]],
      hipShift: [[.17, .08], [.43, .22], [.69, .11], [1.00, -.13], [1.43, -.03]],
      hipTurn: [[.20, .03], [.48, .12], [1.04, -.08], [1.49, -.02]],
      nearKnee: [[.20, .18], [.44, .04], [.69, .15], [.98, .04], [1.26, .08], [1.53, .02]],
      farKnee: [[.23, .23], [.49, .06], [.71, .21], [1.04, .05], [1.30, .10], [1.59, .02]],
      nearAnkle: [[.25, .09], [.49, .03], [.72, .07], [1.01, .02], [1.29, .04]],
      farAnkle: [[.27, .13], [.53, .04], [.75, .12], [1.06, .03], [1.34, .06]],
      spineFlex: [[.18, .27], [.46, -.39], [.67, .18], [.94, -.29], [1.20, .09]],
      headPitch: [[.25, .15], [.52, -.27], [.74, .13], [1.02, -.22], [1.32, .06]],
      headRoll: [[.46, .34], [.65, .17], [.97, -.40], [1.22, -.34], [1.67, -.06]],
      lean: [[.19, -.11], [.47, .22], [.71, .09], [1.00, -.20], [1.39, .04]],
      turn: [[.47, .17], [1.01, -.12], [1.45, .05]],
      leftBlink: [[.24, .05], [.43, .40], [.66, .15], [1.03, .09], [1.44, .07]],
      rightBlink: [[.24, .06], [.45, .36], [.68, .14], [1.04, .10], [1.46, .06]],
      blush: [[.24, .20], [.52, .58], [1.03, .53], [1.62, .26]],
      breath: [[.18, -.36], [.46, .62], [.67, -.20], [.96, .27], [1.29, -.14], [1.64, .04]],
      shrug: [[.18, .12], [.44, .63], [.66, -.13], [.96, .19], [1.32, -.06]],
      settle: [[.18, -.30], [.46, .55], [.68, -.35], [.97, .44], [1.24, -.23], [1.55, .11]],
      wing: [[.22, -.11], [.60, .46], [.75, .42], [1.06, .27], [1.57, .09]],
      tail: [[.27, .09], [.71, .77], [.96, .69], [1.27, .39], [1.73, .13]],
    },
  },
  proud: {
    label: '抬下巴得意',
    detail: '稍稍挺胸抬下巴，半眯着眼看你，停住再松开',
    duration: 2.86,
    tracks: {
      gazeX: [[.27, .25], [.77, .42], [1.60, .42], [2.19, .07]],
      gazeY: [[.33, .20], [.82, .39], [1.58, .39], [2.24, .10]],
      headYaw: [[.45, .12], [.91, .39], [1.65, .38]],
      headRoll: [[.44, -.07], [.96, -.33], [1.66, -.33], [2.50, .04]],
      hipShift: [[.25, .06], [.78, .29], [1.76, .29], [2.35, .06]],
      hipTurn: [[.37, .04], [.92, .20], [1.75, .20], [2.40, .04]],
      nearKnee: [[.46, .04], [1.02, .16], [1.74, .16], [2.42, .03]],
      farKnee: [[.50, .03], [1.06, .07], [1.80, .07]],
      nearAnkle: [[.55, .03], [1.08, .09], [1.82, .09]],
      farAnkle: [[.60, .02], [1.12, .04], [1.88, .04]],
      lean: [[.44, .08], [1.01, .30], [1.74, .30]],
      turn: [[.64, .10], [1.03, .32], [1.72, .32]],
      spineFlex: [[.40, -.08], [1.00, -.46], [1.74, -.46], [2.44, .05]],
      headPitch: [[.47, -.10], [.96, -.69], [1.71, -.65], [2.38, -.08]],
      leftBlink: [[.47, .08], [.99, .28], [1.75, .32], [2.12, .13]],
      rightBlink: [[.47, .07], [.98, .34], [1.75, .37], [2.12, .16]],
      breath: [[.31, .14], [.97, .65], [1.68, .52], [2.25, -.24]],
      shrug: [[.63, -.08], [1.10, -.29], [1.79, -.27]],
      blush: [[.79, .15], [1.74, .20]],
      settle: [[.98, .16], [1.60, .02], [2.34, -.12], [2.58, .05]],
      wing: [[.66, .08], [1.28, .31], [1.75, .29], [2.38, -.06]],
      tail: [[.81, .11], [1.42, .34], [1.88, .34], [2.47, .05]],
    },
  },
  listen: {
    label: '专注倾听',
    detail: '侧过头保持注视，眨一下眼，最后轻点头表示听见了',
    duration: 3.04,
    tracks: {
      gazeX: [[.20, .27], [.72, .32], [2.23, .32], [2.72, .10]],
      gazeY: [[.29, .07], [1.83, .07], [2.26, -.13], [2.63, .06]],
      headRoll: [[.39, .10], [.86, .43], [2.03, .43], [2.50, .27]],
      hipShift: [[.32, .03], [.85, .14], [2.28, .14], [2.70, .04]],
      hipTurn: [[.48, .02], [1.02, .07], [2.30, .07]],
      nearKnee: [[.52, .03], [1.09, .09], [2.32, .09]],
      farKnee: [[.54, .02], [1.12, .05], [2.38, .05]],
      nearAnkle: [[.69, .02], [1.20, .05], [2.43, .05]],
      farAnkle: [[.70, .02], [1.23, .03], [2.48, .03]],
      headYaw: [[.42, .08], [.90, .24], [2.14, .24]],
      lean: [[.47, .05], [.98, .27], [2.26, .27]],
      spineFlex: [[.85, .08], [1.98, .08], [2.38, .06]],
      headPitch: [[1.97, -.04], [2.28, .43], [2.57, -.08]],
      leftBlink: [[1.27, 0], [1.40, .87], [1.57, 0]],
      rightBlink: [[1.28, 0], [1.41, .86], [1.59, 0]],
      breath: [[.62, .20], [1.26, -.13], [1.98, .15], [2.51, -.15]],
      shrug: [[.85, -.13], [2.18, -.13]],
      settle: [[.87, .11], [1.22, .02], [2.30, .12], [2.60, -.07]],
    },
  },
  ponder: {
    label: '抬眼想一想',
    detail: '先望向斜上方，停一会儿，想到了再把目光落回来',
    duration: 3.36,
    tracks: {
      gazeX: [[.24, -.59], [.70, -.82], [1.43, -.82], [1.69, -.48], [2.21, -.48], [2.57, .23]],
      gazeY: [[.27, .34], [.75, .66], [1.43, .66], [1.76, .54], [2.18, .54], [2.58, -.04]],
      headRoll: [[.44, .12], [1.00, .34], [2.16, .33], [2.82, -.06]],
      headYaw: [[.46, -.11], [1.01, -.46], [2.15, -.46], [2.79, .12]],
      lean: [[.60, -.07], [1.12, -.24], [2.16, -.24]],
      turn: [[.72, -.06], [1.18, -.24], [2.15, -.24]],
      spineFlex: [[.73, -.05], [1.17, -.14], [2.17, -.13], [2.75, .08]],
      headPitch: [[.61, -.07], [1.06, -.48], [2.17, -.43], [2.70, .12]],
      leftBlink: [[.60, .12], [1.17, .23], [2.22, .21], [2.40, .69], [2.59, .03]],
      rightBlink: [[.60, .10], [1.19, .21], [2.22, .19], [2.41, .73], [2.61, .02]],
      breath: [[.60, .32], [1.46, .19], [2.09, -.17], [2.74, .12]],
      shrug: [[.82, .18], [2.09, .13], [2.74, -.05]],
      settle: [[1.04, -.11], [1.60, .02], [2.75, .21], [3.05, -.07]],
    },
  },
  warm: {
    label: '温柔看你',
    detail: '松肩轻轻靠近，慢眨一次，保持一会儿柔和的目光',
    duration: 2.74,
    tracks: {
      gazeX: [[.31, .18], [.80, .16], [2.15, .16]],
      gazeY: [[.35, .08], [.90, -.10], [1.71, -.10], [2.10, .02]],
      lean: [[.45, .05], [1.05, .19], [1.91, .19]],
      headRoll: [[.51, -.09], [1.10, -.22], [1.89, -.22]],
      headYaw: [[.67, .10], [1.85, .10]],
      spineFlex: [[.65, .06], [1.22, .12], [1.86, .10]],
      headPitch: [[.65, .05], [1.17, .27], [1.91, .22]],
      leftBlink: [[.53, .10], [.81, .18], [1.01, .69], [1.32, .18], [1.95, .16]],
      rightBlink: [[.54, .10], [.84, .18], [1.03, .67], [1.35, .18], [1.98, .16]],
      blush: [[.51, .12], [1.25, .49], [1.93, .47], [2.44, .15]],
      breath: [[.60, .25], [1.32, .04], [1.83, -.34], [2.37, .06]],
      shrug: [[.52, -.12], [1.24, -.35], [1.84, -.35]],
      settle: [[1.23, .09], [1.84, -.06], [2.30, .03]],
      tail: [[.84, .07], [1.43, .18], [1.95, .18], [2.51, .04]],
    },
  },
  surprised: {
    label: '突然一愣',
    detail: '抬眼的一瞬缩肩后退，短暂停住，眨一下才回神',
    duration: 1.72,
    tracks: {
      gazeX: [[.11, -.12], [.28, -.19], [.60, -.13], [1.02, .09]],
      gazeY: [[.12, .61], [.24, .85], [.49, .73], [.73, .19], [1.08, .06]],
      headRoll: [[.16, -.26], [.29, -.43], [.51, -.37], [.95, .07]],
      headYaw: [[.16, -.07], [.29, -.29], [.51, -.23]],
      lean: [[.11, -.08], [.31, -.47], [.54, -.45], [.99, .08], [1.24, -.02]],
      turn: [[.18, -.09], [.35, -.29], [.54, -.26]],
      spineFlex: [[.13, -.12], [.31, -.52], [.54, -.49], [.96, .17], [1.26, -.06]],
      headPitch: [[.14, -.12], [.29, -.66], [.56, -.53], [.92, .14], [1.18, -.05]],
      leftBlink: [[.56, 0], [.73, .83], [.89, .03]],
      rightBlink: [[.57, 0], [.74, .84], [.91, .03]],
      breath: [[.12, .17], [.31, .71], [.52, .69], [.93, -.37], [1.22, .10]],
      shrug: [[.13, .17], [.29, .77], [.53, .73], [.97, -.09], [1.26, .05]],
      settle: [[.32, -.53], [.50, -.09], [.81, .29], [1.12, -.15], [1.40, .05]],
      wing: [[.17, .10], [.41, .40], [.62, .32], [1.02, -.08], [1.40, .02]],
      tail: [[.28, -.09], [.56, -.37], [.83, -.20], [1.17, .14], [1.49, -.05]],
    },
  },
} as const satisfies Record<WhiteDragonPerformanceAction, Gesture>;

export const whiteDragonPerformanceActions: readonly {
  id: WhiteDragonPerformanceAction; label: string; detail: string; duration: number;
}[] = Object.entries(gestures).map(([id, { label, detail, duration }]) => ({
  id: id as WhiteDragonPerformanceAction, label, detail, duration,
}));

const channels = Object.keys(neutralWhiteDragonPerformancePose) as Channel[];
const startKey: Key = [0, 0];

function velocity(before: Key, key: Key, after: Key): number {
  const firstSpan = key[0] - before[0], lastSpan = after[0] - key[0];
  const first = (key[1] - before[1]) / firstSpan, last = (after[1] - key[1]) / lastSpan;
  if (first * last <= 0) return 0;
  const firstWeight = 2 * lastSpan + firstSpan, lastWeight = lastSpan + 2 * firstSpan;
  return (firstWeight + lastWeight) / (firstWeight / first + lastWeight / last);
}

// Monotone cubic interpolation carries velocity through a travelling beat and
// reaches rest at authored holds or direction changes without overshooting the pose.
function sampleTrack(track: readonly Key[], seconds: number, endKey: Key): number {
  const next = track.findIndex(key => key[0] > seconds);
  const right = next < 0 ? track.length : next;
  const from = track[right - 1] ?? startKey, to = track[right] ?? endKey;
  const span = to[0] - from[0], t = (seconds - from[0]) / span;
  const outgoing = right > 0 ? velocity(track[right - 2] ?? startKey, from, to) : 0;
  const incoming = right < track.length ? velocity(from, to, track[right + 1] ?? endKey) : 0;
  return from[1] + (to[1] - from[1]) * t * t * (3 - 2 * t)
    + t * (1 - t) * span * ((1 - t) * outgoing - t * incoming);
}

export function sampleWhiteDragonPerformance(id: WhiteDragonPerformanceAction, seconds: number): Readonly<WhiteDragonPerformancePose> {
  if (!Object.prototype.hasOwnProperty.call(gestures, id) || !Number.isFinite(seconds) || seconds <= 0) {
    return neutralWhiteDragonPerformancePose;
  }
  const { duration, tracks }: Gesture = gestures[id];
  if (seconds >= duration) return neutralWhiteDragonPerformancePose;
  const pose: WhiteDragonPerformancePose = { ...neutralWhiteDragonPerformancePose };
  const endKey: Key = [duration, 0];
  for (const channel of channels) {
    const track = tracks[channel];
    if (track) pose[channel] = sampleTrack(track, seconds, endKey);
  }
  const edits = whiteDragonLocalPerformancePoses[id];
  return edits ? applyPoseEdits(id, seconds, pose, edits) : pose;
}

// Add a local, non-overshooting pose correction without replacing the source
// tracks. Unedited neighboring marks keep their original poses and velocities.
export function sampleWhiteDragonPerformanceEdit(id: WhiteDragonPerformanceAction, seconds: number,
  edits: WhiteDragonPerformanceEdits): Readonly<WhiteDragonPerformancePose> {
  return applyPoseEdits(id, seconds, sampleWhiteDragonPerformance(id, seconds), edits);
}

function applyPoseEdits(id: WhiteDragonPerformanceAction, seconds: number, base: Readonly<WhiteDragonPerformancePose>,
  edits: WhiteDragonPerformanceEdits): Readonly<WhiteDragonPerformancePose> {
  if (edits.length === 0 || base === neutralWhiteDragonPerformancePose) return base;

  const beats = whiteDragonPerformanceBeats[id];
  const next = beats.findIndex(beat => beat.seconds >= seconds);
  const after = next < 0 ? beats.length : next;
  const from = beats[after - 1]?.seconds ?? 0;
  const to = beats[after]?.seconds ?? gestures[id].duration;
  const start = after === 0 ? undefined : edits.find(edit => edit.seconds === from)?.offsets;
  const end = after === beats.length ? undefined : edits.find(edit => edit.seconds === to)?.offsets;
  if (!start && !end) return base;

  const ratio = (seconds - from) / (to - from);
  const weight = ratio * ratio * (3 - 2 * ratio);
  const pose = { ...base };
  for (const { id: channel, min, max } of whiteDragonPerformanceChannels) {
    const first = start?.[channel] ?? 0;
    const last = end?.[channel] ?? 0;
    const offset = (Number.isFinite(first) ? first * (1 - weight) : 0)
      + (Number.isFinite(last) ? last * weight : 0);
    if (offset) pose[channel] = Math.max(min, Math.min(max, base[channel] + offset));
  }
  return pose;
}
