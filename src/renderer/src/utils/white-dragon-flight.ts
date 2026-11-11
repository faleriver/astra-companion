import type { WhiteDragonPerformancePose } from './white-dragon-performance-motion';
import type { WhiteDragonShowFrame } from './white-dragon-show-types';

export const whiteDragonFlightDuration = 3.42;
export const whiteDragonFlightPeakLift = .037;
export const whiteDragonFlightAction = Object.freeze({
  id: 'takeoff-landing',
  label: '展翼起降',
  detail: '屈膝蓄力、展翼离地，收腿减速后回到原来的落脚处',
  duration: whiteDragonFlightDuration,
} as const);

const takeoffAt = .89, landAt = 2.13;
const phases = [
  [0, 'prepare'], [.20, 'loading'], [.65, 'push'], [takeoffAt, 'takeoff'],
  [1.37, 'airborne'], [1.67, 'descent'], [landAt, 'touchdown'],
  [2.25, 'cushion'], [2.52, 'settle'],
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
  airTuck: number;
  pose: Readonly<Partial<WhiteDragonPerformancePose>>;
}>;

const rest: WhiteDragonFlightFrame = Object.freeze({ phase: 'rest', lift: 0, x: 0,
  wingStroke: 0, farWingStroke: 0, skirtDrift: 0, airTuck: 0, pose: Object.freeze({}) });
const zero: Key = [0, 0];
const end: Key = [whiteDragonFlightDuration, 0];

// B38 supplies the supported forward preparation and B39 the airborne
// extension. The drawings are different views and omit footwear, so the
// runtime uses the registered feet, costume and face from Figure 2 throughout.
const tracks: Readonly<Partial<Record<Channel, readonly Key[]>>> = {
  gazeX: [[.16, -.32], [.57, -.29], [1.17, -.14], [1.65, .06], [2.11, .07], [2.68, .09]],
  gazeY: [[.14, .26], [.56, -.27], [1.07, .48], [1.37, .35], [1.78, -.35], [2.20, -.46], [2.81, .12]],
  headPitch: [[.18, -.04], [.60, .32], [1.06, -.35], [1.39, -.27], [1.81, .15], [2.18, .39],
    [2.36, .48], [2.81, -.08], [3.16, .018]],
  headYaw: [[.20, -.055], [.62, -.22], [1.07, -.23], [1.48, -.15], [2.07, -.04], [2.55, .04], [3.10, 0]],
  headRoll: [[.28, .07], [.64, .08], [1.31, -.25], [1.54, -.23], [1.98, .07], [2.32, .16], [2.81, -.05]],
  leftBlink: [[.40, 0], [.55, .44], [.73, 0], [2.10, 0], [2.25, .55], [2.46, .05], [2.61, 0]],
  rightBlink: [[.43, 0], [.57, .42], [.76, 0], [2.12, 0], [2.28, .51], [2.48, .04], [2.63, 0]],
  blush: [[.43, .04], [1.28, .15], [1.70, .17], [2.68, .07], [3.11, 0]],
  hipShift: [[.22, .035], [.57, .29], [.74, .17], [.92, .04], [1.42, -.14], [1.75, -.12],
    [2.13, .12], [2.34, .27], [2.60, .14], [3.08, 0]],
  hipTurn: [[.30, .035], [.61, .11], [.88, .08], [1.40, -.14], [1.67, -.12], [2.10, .06],
    [2.36, .12], [2.77, .024], [3.07, 0]],
  nearKnee: [[.23, .025], [.50, .29], [.62, .44], [.89, .065], [1.26, .18], [1.57, .22],
    [1.84, .11], [2.08, .05], [2.19, .21], [2.35, .48], [2.56, .26], [2.80, .075], [3.13, 0]],
  farKnee: [[.22, .02], [.51, .22], [.62, .32], [.89, .045], [1.23, .25], [1.50, .40],
    [1.86, .20], [2.08, .055], [2.17, .15], [2.34, .35], [2.54, .19], [2.79, .063], [3.11, 0]],
  nearAnkle: [[.33, .025], [.62, .19], [.87, -.12], [1.23, -.10], [1.52, -.11],
    [1.88, -.035], [2.11, .03], [2.35, .22], [2.69, .082], [3.11, 0]],
  farAnkle: [[.31, .020], [.61, .14], [.88, -.11], [1.25, -.14], [1.54, -.19],
    [1.89, -.057], [2.11, .024], [2.35, .17], [2.70, .052], [3.08, 0]],
  spineFlex: [[.24, .05], [.57, .45], [.65, .53], [.89, -.21], [1.16, -.36], [1.51, -.29],
    [1.84, .075], [2.13, .18], [2.34, .53], [2.58, .26], [2.86, -.037], [3.13, 0]],
  lean: [[.25, -.04], [.61, -.26], [.89, -.19], [1.31, -.33], [1.59, -.24], [1.95, -.075],
    [2.13, -.03], [2.34, -.13], [2.82, .022], [3.08, 0]],
  turn: [[.30, -.03], [.65, -.15], [1.16, -.22], [1.43, -.21], [1.89, -.055], [2.38, -.077], [2.89, .019]],
  shrug: [[.25, .03], [.63, .12], [1.01, .35], [1.30, -.15], [1.85, .08], [2.16, .22], [2.58, -.12], [3.11, 0]],
  breath: [[.22, .15], [.61, -.26], [1.10, .24], [1.52, .17], [2.08, -.05], [2.34, -.26], [2.82, .15], [3.16, 0]],
  // Keep the painted hand attached to its cuff. The rest of the amplitude
  // comes from the shoulder line and wingstroke.
  upperArm: [[.35, .013], [.66, -.041], [.99, -.035], [1.38, .062], [1.78, .065], [2.15, .035], [2.47, -.027], [3.10, 0]],
  forearm: [[.37, .012], [.67, -.043], [1.04, -.042], [1.37, .085], [1.76, .090], [2.13, .041], [2.52, -.025], [3.14, 0]],
  wrist: [[.40, .007], [.69, -.028], [1.06, -.034], [1.43, .042], [1.83, .038], [2.15, .013], [2.51, -.031], [3.08, 0]],
  settle: [[.39, .07], [.64, .22], [1.02, -.35], [1.38, .13], [1.82, -.09], [2.17, .22],
    [2.38, .39], [2.70, -.17], [2.95, .07], [3.25, 0]],
  wing: [[.36, -.06], [.66, -.22], [1.02, .36], [1.34, .12], [1.81, -.17], [2.10, -.23],
    [2.43, .19], [2.78, -.05], [3.17, 0]],
  tail: [[.35, .06], [.70, -.20], [1.04, -.29], [1.49, .39], [1.72, .31], [2.16, -.31],
    [2.43, .28], [2.77, -.135], [3.02, .06], [3.27, 0]],
};

// One strong downstroke lifts the body. The later negative stroke brakes
// the descent rather than producing a second lift.
const wingStroke: readonly Key[] = [[.30, -.06], [.68, -.77], [.86, -.65], [1.04, .86],
  [1.30, .31], [1.60, -.14], [1.90, -.55], [2.13, -.37], [2.39, .28], [2.72, -.09], [3.14, 0]];
const skirtDrift: readonly Key[] = [[.37, .022], [.69, -.13], [.90, -.12], [1.19, .64], [1.47, .52],
  [1.84, .21], [2.11, -.13], [2.39, -.43], [2.75, .19], [3.08, -.035], [3.25, 0]];
const airTuck: readonly Key[] = [[takeoffAt, 0], [1.13, .26], [1.48, 1], [1.65, .85], [1.93, .19], [2.06, 0]];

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
  const progress = (seconds - takeoffAt) / (landAt - takeoffAt);
  const airborne = progress > 0 && progress < 1;
  return { phase, lift: airborne ? whiteDragonFlightPeakLift * 4 * progress * (1 - progress) : 0,
    x: airborne ? -.012 * Math.sin(Math.PI * progress) ** 2 : 0,
    wingStroke: track(wingStroke, seconds), farWingStroke: .86 * track(wingStroke, seconds - .058),
    skirtDrift: track(skirtDrift, seconds), airTuck: track(airTuck, seconds), pose };
}

function showFrame(frame: WhiteDragonFlightFrame): WhiteDragonShowFrame {
  const { phase, pose, lift, x, wingStroke, farWingStroke, skirtDrift, airTuck } = frame;
  return { phase, pose, lift, x, flight: { wingStroke, farWingStroke, skirtDrift, airTuck } };
}

export function settleWhiteDragonFlight(seconds: number) {
  const from = sampleWhiteDragonFlight(seconds);
  if (from.phase === 'rest') return { duration: 0, sample: () => showFrame(rest) };
  const airborne = from.lift > 0;
  const landing = sampleWhiteDragonFlight(landAt);
  const approach = airborne ? .27 + .29 * from.lift / whiteDragonFlightPeakLift : 0;
  const settle = airborne ? .62 : .64;
  const duration = approach + settle;
  const previous = sampleWhiteDragonFlight(seconds - .002);
  const next = sampleWhiteDragonFlight(seconds + .002);
  const velocity = (next.lift - previous.lift) / .004;
  const horizontalVelocity = (next.x - previous.x) / .004;
  const poseFor = (to: WhiteDragonFlightFrame, t: number) => {
    const pose: Partial<WhiteDragonPerformancePose> = {};
    for (const [channel] of channels) pose[channel] = (1 - t) * (from.pose[channel] ?? 0) + t * (to.pose[channel] ?? 0);
    return pose;
  };
  return { duration, sample(elapsed: number): WhiteDragonShowFrame {
    if (elapsed <= 0) return showFrame(from);
    if (elapsed >= duration) return showFrame(rest);
    if (airborne && elapsed >= approach) {
      return showFrame(sampleWhiteDragonFlight(landAt + (elapsed - approach) / settle * (whiteDragonFlightDuration - landAt)));
    }
    const t = elapsed / (airborne ? approach : settle), weight = smooth(0, 1, t);
    const to = airborne ? landing : rest;
    const mix = (name: 'wingStroke' | 'farWingStroke' | 'skirtDrift') => (1 - weight) * from[name] + weight * to[name];
    const tangent = t * (1 - t) ** 2;
    const rise = Math.max(-2.5 * from.lift, Math.min(whiteDragonFlightPeakLift, velocity * approach));
    const lift = airborne ? Math.min(whiteDragonFlightPeakLift, (1 - weight) * from.lift + tangent * rise) : 0;
    const x = airborne ? (1 - weight) * from.x + tangent * horizontalVelocity * approach : 0;
    return showFrame({ phase: airborne ? 'descent' : 'settle', pose: poseFor(to, weight), lift, x,
      wingStroke: mix('wingStroke'), farWingStroke: mix('farWingStroke'), skirtDrift: mix('skirtDrift'),
      airTuck: (1 - smooth(0, .86, t)) * from.airTuck });
  } };
}

const smooth = (from: number, to: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Forward displacement in the cropped original's pixels. The wings use
 * the existing matte bindings. Skirt influence fades out at the open slit,
 * contact area and both exposed tail arcs. */
export function sampleWhiteDragonFlightSurface(x: number, y: number, leftWing: number, rightWing: number,
  frame: Pick<WhiteDragonFlightFrame, 'wingStroke' | 'farWingStroke' | 'skirtDrift' | 'airTuck'>): Readonly<{ x: number; y: number }> {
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
  // The far shin, ankle, cuff and high heel share one continuous field. It
  // eases in below the knee and becomes inactive before either foot plants.
  const rearLeg = frame.airTuck * smooth(.468, .491, x) * (1 - smooth(.561, .607, x))
    * smooth(.573, .827, y) * (1 - smooth(.931, .955, y));
  return { x: 10 * (left - right) + 19 * drape + 5 * rearLeg,
    y: 40 * left + 45 * right - 10 * skirt * skirtLeft - 16 * skirt * skirtRight - 12 * rearLeg };
}
