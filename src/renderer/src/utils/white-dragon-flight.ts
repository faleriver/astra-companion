import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';

export const whiteDragonFlightDuration = 4.44;
export const whiteDragonFlightPeakLift = .037;
export const whiteDragonFlightAction = Object.freeze({
  id: 'takeoff-landing',
  label: '展翼起降',
  detail: '屈膝蓄力、展翼离地，收腿减速后回到原来的落脚处',
  duration: whiteDragonFlightDuration,
} as const);

const phases = [
  [0, 'prepare'], [.24, 'loading'], [.74, 'push'], [.98, 'takeoff'],
  [1.58, 'airborne'], [2.16, 'descent'], [2.78, 'touchdown'],
  [2.90, 'cushion'], [3.28, 'settle'],
] as const;

type Phase = typeof phases[number][1] | 'rest';
type Key = readonly [seconds: number, value: number];
type Channel = keyof WhiteDragonPerformancePose;

export type WhiteDragonFlightFrame = Readonly<{
  phase: Phase;
  /** Displacement in character-height units. Positive lift goes up. */
  lift: number;
  x: number;
  wingStroke: number;
  farWingStroke: number;
  skirtDrift: number;
  pose: Readonly<Partial<WhiteDragonPerformancePose>>;
}>;

const rest: WhiteDragonFlightFrame = Object.freeze({ phase: 'rest', lift: 0, x: 0,
  wingStroke: 0, farWingStroke: 0, skirtDrift: 0, pose: Object.freeze({}) });
const zero: Key = [0, 0];
const end: Key = [whiteDragonFlightDuration, 0];

// B38 supplies the supported forward preparation and B39 the airborne
// extension. The drawings are different views and omit footwear, so the
// runtime uses the registered feet, costume and face from Figure 2 throughout.
const tracks: Readonly<Partial<Record<Channel, readonly Key[]>>> = {
  gazeX: [[.19, -.35], [.70, -.39], [1.40, -.31], [2.20, -.17], [2.84, -.16], [3.60, .11], [4.10, 0]],
  gazeY: [[.19, .32], [.50, .22], [.74, -.12], [1.22, .63], [1.91, .19], [2.57, -.48],
    [2.95, -.47], [3.49, .15], [3.95, .05]],
  headPitch: [[.24, -.05], [.70, .29], [1.17, -.48], [1.55, -.35], [2.09, -.12],
    [2.59, .31], [3.06, .54], [3.56, -.10], [3.93, .035]],
  headYaw: [[.22, -.04], [.60, -.26], [1.17, -.30], [1.63, -.23], [2.58, -.17], [3.26, -.08], [3.95, .04]],
  headRoll: [[.37, .08], [.81, .09], [1.46, -.33], [1.90, -.29], [2.46, .08], [3.02, .19], [3.75, -.07]],
  leftBlink: [[.50, 0], [.65, .48], [.89, .04], [2.70, 0], [2.88, .45], [3.13, .12], [3.36, 0]],
  rightBlink: [[.49, 0], [.67, .40], [.91, .05], [2.74, 0], [2.91, .39], [3.14, .08], [3.38, 0]],
  blush: [[.47, .05], [1.41, .17], [2.02, .21], [3.57, .08], [4.15, 0]],
  hipShift: [[.26, .05], [.68, .35], [.84, .25], [1.08, .04], [1.63, -.19], [2.10, -.14],
    [2.59, .10], [2.78, .15], [3.08, .32], [3.39, .19], [4.13, 0]],
  hipTurn: [[.38, .05], [.73, .14], [1.00, .11], [1.53, -.15], [1.93, -.18], [2.62, .09],
    [3.04, .14], [3.60, .02], [4.05, 0]],
  nearKnee: [[.32, .04], [.58, .30], [.74, .44], [.95, .055], [1.24, .12], [1.63, .26],
    [1.97, .24], [2.39, .17], [2.65, .075], [2.78, .10], [3.06, .48], [3.24, .32], [3.56, .09], [4.08, 0]],
  farKnee: [[.28, .03], [.57, .22], [.74, .32], [.98, .035], [1.28, .23], [1.70, .34],
    [2.05, .27], [2.57, .08], [2.78, .065], [3.02, .34], [3.22, .23], [3.51, .06], [4.04, 0]],
  nearAnkle: [[.39, .025], [.73, .20], [.94, -.11], [1.25, -.12], [1.66, -.17],
    [2.12, -.08], [2.63, .02], [2.78, .035], [3.06, .23], [3.45, .11], [4.14, 0]],
  farAnkle: [[.37, .02], [.71, .14], [.98, -.09], [1.29, -.08], [1.74, -.12],
    [2.19, -.05], [2.78, .026], [3.00, .16], [3.47, .06], [4.09, 0]],
  spineFlex: [[.29, .04], [.62, .41], [.75, .52], [.99, -.26], [1.47, -.41], [1.93, -.29],
    [2.57, .14], [2.78, .24], [3.06, .54], [3.38, .24], [3.70, -.05], [4.08, 0]],
  lean: [[.31, -.035], [.75, -.35], [1.10, -.23], [1.57, -.44], [2.02, -.41],
    [2.54, -.18], [2.78, -.06], [3.02, -.18], [3.52, .04], [4.08, 0]],
  turn: [[.36, -.04], [.78, -.18], [1.08, -.20], [1.64, -.24], [2.14, -.17], [2.63, -.045],
    [3.13, -.09], [3.70, .04], [4.05, 0]],
  shrug: [[.30, .04], [.74, .20], [1.11, .44], [1.58, -.18], [2.43, .17], [2.84, .27], [3.27, -.14], [3.98, 0]],
  breath: [[.25, .21], [.73, -.34], [1.24, .32], [1.79, .22], [2.49, -.04], [2.97, -.30], [3.57, .19], [4.19, 0]],
  // Keep the painted hand attached to its cuff. Broader independent arm
  // excursions need a different sleeve/arm drawing and hidden wing backing.
  upperArm: [[.36, .02], [.74, -.045], [1.04, -.060], [1.46, .045], [1.83, .055], [2.37, .07],
    [2.80, .04], [3.09, -.03], [3.58, .009], [4.01, 0]],
  forearm: [[.40, .01], [.82, -.06], [1.10, -.065], [1.51, .085], [1.88, .10], [2.29, .085],
    [2.80, .04], [3.16, -.026], [3.60, .012], [4.12, 0]],
  wrist: [[.48, .009], [.88, -.035], [1.20, -.044], [1.60, .038], [1.96, .045], [2.43, .03],
    [2.86, -.018], [3.23, -.035], [3.63, .009], [4.11, 0]],
  settle: [[.47, .09], [.77, .26], [1.16, -.41], [1.61, .24], [2.31, -.15], [2.89, .23],
    [3.15, .44], [3.52, -.21], [3.88, .08], [4.23, 0]],
  // The small shared shoulder response accompanies the independent wing tips.
  wing: [[.43, -.08], [.79, -.30], [1.18, .44], [1.50, .16], [1.75, -.21], [2.09, .28],
    [2.54, -.23], [2.87, -.27], [3.22, .25], [3.62, -.065], [4.10, 0]],
  tail: [[.41, .09], [.82, -.24], [1.20, -.45], [1.58, .56], [1.98, .32], [2.47, -.23],
    [2.89, -.44], [3.23, .42], [3.62, -.20], [3.96, .11], [4.21, 0]],
};

const lift: readonly Key[] = [[.98, 0], [1.10, .009], [1.30, .027], [1.58, whiteDragonFlightPeakLift], [1.78, .036],
  [2.02, whiteDragonFlightPeakLift], [2.16, .035], [2.42, .024], [2.66, .006], [2.78, 0]];
const glide: readonly Key[] = [[.98, 0], [1.28, -.008], [1.67, -.015], [1.92, -.015],
  [2.32, -.009], [2.65, -.001], [2.78, 0]];
const wingStroke: readonly Key[] = [[.36, -.05], [.78, -.83], [.97, -.64], [1.16, .94],
  [1.40, .46], [1.73, -.69], [1.97, .56], [2.17, .37], [2.54, -.51], [2.84, -.47],
  [3.15, .35], [3.49, -.14], [3.82, .044], [4.23, 0]];
const skirtDrift: readonly Key[] = [[.41, .025], [.81, -.18], [1.07, -.12], [1.33, .76], [1.64, .48],
  [1.97, .23], [2.19, .34], [2.51, .08], [2.78, -.22], [3.13, -.48], [3.48, .24], [3.84, -.065], [4.29, 0]];

function tangent(before: Key, center: Key, after: Key): number {
  const incomingSpan = center[0] - before[0], outgoingSpan = after[0] - center[0];
  const incoming = (center[1] - before[1]) / incomingSpan;
  const outgoing = (after[1] - center[1]) / outgoingSpan;
  if (incoming * outgoing <= 0) return 0;
  const leftWeight = 2 * outgoingSpan + incomingSpan, rightWeight = outgoingSpan + 2 * incomingSpan;
  return (leftWeight + rightWeight) / (leftWeight / incoming + rightWeight / outgoing);
}

function track(keys: readonly Key[], seconds: number): number {
  if (seconds <= 0 || seconds >= whiteDragonFlightDuration) return 0;
  const next = keys.findIndex(([time]) => time > seconds);
  const index = next < 0 ? keys.length : next;
  const from = keys[index - 1] ?? zero, to = keys[index] ?? end;
  const span = to[0] - from[0], t = (seconds - from[0]) / span;
  const outgoing = index ? tangent(keys[index - 2] ?? zero, from, to) : 0;
  const incoming = index < keys.length ? tangent(from, to, keys[index + 1] ?? end) : 0;
  return from[1] + (to[1] - from[1]) * t * t * (3 - 2 * t)
    + t * (1 - t) * span * ((1 - t) * outgoing - t * incoming);
}

const channels = Object.entries(tracks) as [Channel, readonly Key[]][];

export function sampleWhiteDragonFlight(seconds: number): WhiteDragonFlightFrame {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds >= whiteDragonFlightDuration) return rest;
  const nextPhase = phases.findIndex(([time]) => seconds < time);
  const phase = phases[nextPhase < 0 ? phases.length - 1 : nextPhase - 1][1];
  const pose: Partial<WhiteDragonPerformancePose> = {};
  for (const [channel, keys] of channels) pose[channel] = track(keys, seconds);
  return { phase, lift: track(lift, seconds), x: track(glide, seconds),
    wingStroke: track(wingStroke, seconds), farWingStroke: .83 * track(wingStroke, seconds - .065),
    skirtDrift: track(skirtDrift, seconds), pose };
}

const smooth = (from: number, to: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Forward displacement in the cropped original's pixels. The wings use
 * the existing matte bindings. Skirt influence fades out at the open slit,
 * contact area and both exposed tail arcs. */
export function sampleWhiteDragonFlightSurface(x: number, y: number, leftWing: number, rightWing: number,
  frame: Pick<WhiteDragonFlightFrame, 'wingStroke' | 'farWingStroke' | 'skirtDrift'>): Readonly<{ x: number; y: number }> {
  const left = frame.farWingStroke * leftWing * (1 - smooth(.045, .245, x));
  // At the outer tips, move the neighboring clear pixels with the wing.
  // A strong stroke through the narrow matte feather folds the silhouette.
  const rightSpan = smooth(.80, .925, x) * smooth(.295, .38, y) * (1 - smooth(.495, .605, y));
  const right = frame.wingStroke * (.94 * rightSpan + .06 * rightWing * smooth(.80, .925, x));
  const skirtLeft = smooth(.145, .205, x) * (1 - smooth(.275, .385, x));
  // Keep a full render-lattice cell between the rear heel and the moving
  // skirt. A zero weight at the heel alone still lets its neighbors pull it.
  const skirtRight = smooth(.590, .650, x) * (1 - smooth(.742, .895, x)) * smooth(.733, .87, y);
  const skirt = frame.skirtDrift * (smooth(.55, .73, y) * (1 - smooth(.91, .95, y)));
  const drape = skirt * (skirtLeft + skirtRight);
  return { x: 10 * (left - right) + 19 * drape,
    y: 40 * left + 45 * right - 10 * skirt * skirtLeft - 16 * skirt * skirtRight };
}
