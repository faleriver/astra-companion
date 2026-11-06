/** Gait distances are CSS/device-independent pixels, matching Electron travel. */
export interface DragonWalkTravel {
  distance: number;
  speed: number;
  acceleration: number;
  /** Speed relative to the steady portion. Used to settle lifted feet on stopping. */
  activity: number;
  progress: number;
  done: boolean;
}

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const smooth = (u: number) => u * u * (3 - 2 * u);
const smoothIntegral = (u: number) => u * u * u - .5 * u * u * u * u;
const smoothDerivative = (u: number) => 6 * u * (1 - u);

/** Mirrors the native 700 ms acceleration/braking trajectory analytically.
 * The renderer samples distance, not an unrelated wall-clock step oscillator.
 * Seconds in, pixels/second out; native window rounding accounts for <= .5 px.
 */
export function sampleDragonWalkTravel(elapsed: number, duration: number, totalDistance: number): DragonWalkTravel {
  if (![elapsed, duration, totalDistance].every(Number.isFinite) || duration <= 0 || totalDistance <= 0) {
    return { distance: 0, speed: 0, acceleration: 0, activity: 0, progress: 0, done: true };
  }
  const time = clamp(elapsed, 0, duration);
  const ramp = Math.min(.7, duration / 3);
  const steadySpeed = totalDistance / (duration - ramp);
  let distance: number;
  let activity: number;
  let acceleration: number;
  if (time < ramp) {
    const phase = time / ramp;
    distance = steadySpeed * ramp * smoothIntegral(phase);
    activity = smooth(phase);
    acceleration = steadySpeed / ramp * smoothDerivative(phase);
  } else if (time > duration - ramp) {
    const phase = (duration - time) / ramp;
    distance = totalDistance - steadySpeed * ramp * smoothIntegral(phase);
    activity = smooth(phase);
    acceleration = -steadySpeed / ramp * smoothDerivative(phase);
  } else {
    distance = steadySpeed * (time - ramp / 2);
    activity = 1;
    acceleration = 0;
  }
  return { distance, speed: steadySpeed * activity, acceleration: acceleration || 0, activity,
    progress: clamp(distance / totalDistance), done: elapsed >= duration };
}

export interface DragonGroundedGait {
  /** Local ankle offset along travel. A left-facing renderer negates this x. */
  x: number;
  /** Negative is upward, so the shoe lifts above its calibrated ground baseline. */
  y: number;
  phase: number;
  /** Scheduled stance. World position must remain constant throughout this interval. */
  supporting: boolean;
}

export const dragonWalkSupportFraction = .62;

/** One complete same-foot cycle advances `strideLength` pixels.
 * Near/far phase offsets .31/.81 start both ankles centered. During support,
 * distance + x is constant exactly; pace automatically follows acceleration.
 * The recovery curve matches support velocity AND acceleration at its ends.
 * `liftScale = travel.activity` settles the raised foot over native braking.
 * Never scale the support x by activity: that would reintroduce foot sliding.
 */
export function sampleDragonGroundedGait(options: {
  distance: number;
  strideLength: number;
  phaseOffset?: number;
  liftHeight?: number;
  liftScale?: number;
}): DragonGroundedGait {
  const { distance, strideLength } = options;
  const offset = options.phaseOffset ?? dragonWalkSupportFraction / 2;
  const height = options.liftHeight ?? 12;
  const liftScale = options.liftScale ?? 1;
  if (![distance, strideLength, offset, height, liftScale].every(Number.isFinite) || strideLength <= 0) {
    return { x: 0, y: 0, phase: dragonWalkSupportFraction / 2, supporting: true };
  }
  const cycle = Math.max(0, distance) / strideLength + offset;
  const phase = ((cycle % 1) + 1) % 1;
  const support = dragonWalkSupportFraction;
  const halfSweep = strideLength * support / 2;
  if (phase <= support) return { x: halfSweep - phase * strideLength, y: 0, phase, supporting: true };
  const recovery = (phase - support) / (1 - support);
  const ease = recovery ** 3 * (10 + recovery * (-15 + 6 * recovery));
  return {
    x: -halfSweep + strideLength * (ease - (1 - support) * recovery),
    y: -Math.max(0, height) * clamp(liftScale) * Math.sin(recovery * Math.PI) ** 4,
    phase,
    supporting: false,
  };
}
